// Compress PDF: recompresses and downsamples embedded photos, removes duplicate
// streams and unused objects, and packs objects into compressed object streams.
// Text, fonts and vector graphics are never rasterised or re-encoded, so text
// stays real and selectable and colours stay as they were.
import { createHash } from "./hash";
import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from "pdf-lib";
import { analyzePage } from "./pdf/interpreter";
import { cleanupFs, qpdfSucceeded, runQpdf, type QpdfInstance } from "./qpdf";

export interface CompressOptions {
  /** Downsample photos shown above this resolution (pixels per inch). 0 = never. */
  maxDpi: number;
  /** JPEG quality 0–1 for recompressed photos. 0 = leave photos alone. */
  quality: number;
  stripMetadata: boolean;
}

export const PRESETS: Record<"light" | "balanced" | "strong", CompressOptions> = {
  light: { maxDpi: 0, quality: 0, stripMetadata: false },
  balanced: { maxDpi: 150, quality: 0.72, stripMetadata: false },
  strong: { maxDpi: 96, quality: 0.5, stripMetadata: false },
};

/** Image codec supplied by the environment (OffscreenCanvas in browsers, @napi-rs/canvas in tests). */
export interface ImageCodec {
  /** Re-encode RGB pixels (or a JPEG) as a JPEG of the given size and quality. */
  toJpeg(src: { rgb: Uint8Array; width: number; height: number } | { jpeg: Uint8Array }, outW: number, outH: number, quality: number): Promise<Uint8Array>;
}

export interface CompressReport {
  before: number;
  after: number;
  imagesRecompressed: number;
  imagesSkipped: number;
  duplicatesRemoved: number;
  notes: string[];
}

const N = PDFName.of;

function lookup(ctx: PDFContext, o: PDFObject | undefined) {
  return o instanceof PDFRef ? ctx.lookup(o) : o;
}

/** Largest scale (points per image pixel) at which each image XObject is drawn. */
function imageScales(doc: PDFDocument): Map<string, number> {
  const scales = new Map<string, number>();
  for (const page of doc.getPages()) {
    let analysis;
    try {
      analysis = analyzePage(doc.context, page);
    } catch {
      continue;
    }
    const res = page.node.Resources();
    const xo = res ? (lookup(doc.context, res.get(N("XObject"))) as PDFDict | undefined) : undefined;
    for (const im of analysis.images) {
      if (im.inline || !xo) continue;
      const ref = xo.get(N(im.name));
      if (!(ref instanceof PDFRef)) continue;
      const w = Math.hypot(im.ctm[0], im.ctm[1]);
      const h = Math.hypot(im.ctm[2], im.ctm[3]);
      const s = Math.max(w, h);
      scales.set(ref.tag, Math.max(scales.get(ref.tag) ?? 0, s));
    }
  }
  return scales;
}

function filters(dict: PDFDict, ctx: PDFContext): string[] {
  const f = lookup(ctx, dict.get(N("Filter")));
  if (f instanceof PDFName) return [f.decodeText()];
  if (f instanceof PDFArray) return f.asArray().map((x) => (lookup(ctx, x) as PDFName).decodeText());
  return [];
}

async function recompressImages(doc: PDFDocument, opts: CompressOptions, codec: ImageCodec, report: CompressReport) {
  if (!opts.quality) return;
  const ctx = doc.context;
  const scales = imageScales(doc);
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if ((lookup(ctx, d.get(N("Subtype"))) as PDFName | undefined)?.decodeText() !== "Image") continue;
    const width = (lookup(ctx, d.get(N("Width"))) as PDFNumber | undefined)?.asNumber() ?? 0;
    const height = (lookup(ctx, d.get(N("Height"))) as PDFNumber | undefined)?.asNumber() ?? 0;
    const bpc = (lookup(ctx, d.get(N("BitsPerComponent"))) as PDFNumber | undefined)?.asNumber() ?? 8;
    const cs = lookup(ctx, d.get(N("ColorSpace")));
    const fl = filters(d, ctx);
    const isMask = d.has(N("ImageMask")) || d.has(N("Decode")) || d.has(N("SMaskInData"));
    let comps = 0;
    let gray = false;
    if (cs instanceof PDFName) {
      const n = cs.decodeText();
      comps = n === "DeviceRGB" ? 3 : n === "DeviceGray" ? 1 : 0;
      gray = n === "DeviceGray";
    } else if (cs instanceof PDFArray && (lookup(ctx, cs.get(0)) as PDFName)?.decodeText() === "ICCBased") {
      const icc = lookup(ctx, cs.get(1));
      const n = icc instanceof PDFStream ? (lookup(ctx, icc.dict.get(N("N"))) as PDFNumber | undefined)?.asNumber() : 0;
      comps = n === 3 ? 3 : 0; // ICC grey and CMYK stay as they are, so colours are not changed
    }
    // Only plain 8-bit RGB/grey photos are touched; masks, CMYK, indexed and 1-bit images are left alone.
    if (!comps || bpc !== 8 || isMask || width < 32 || height < 32 || width * height < 4096) {
      report.imagesSkipped++;
      continue;
    }
    const isJpeg = fl.length === 1 && fl[0] === "DCTDecode";
    const isFlate = fl.length === 1 && fl[0] === "FlateDecode";
    if (!isJpeg && !isFlate && fl.length !== 0) {
      report.imagesSkipped++;
      continue;
    }
    // Decide the output size from how large the image is shown.
    const scale = scales.get(ref.tag);
    let outW = width, outH = height;
    if (opts.maxDpi && scale) {
      const shownInches = scale / 72;
      const dpi = Math.max(width, height) / shownInches;
      if (dpi > opts.maxDpi * 1.1) {
        const f = (opts.maxDpi * shownInches) / Math.max(width, height);
        outW = Math.max(1, Math.round(width * f));
        outH = Math.max(1, Math.round(height * f));
      }
    }
    let src: { rgb: Uint8Array; width: number; height: number } | { jpeg: Uint8Array };
    try {
      if (isJpeg) src = { jpeg: obj.contents };
      else {
        const raw = fl.length ? decodePDFRawStream(obj).decode() : obj.contents;
        if (raw.length < width * height * comps) {
          report.imagesSkipped++;
          continue;
        }
        let rgb = raw;
        if (gray) {
          rgb = new Uint8Array(width * height * 3);
          for (let i = 0; i < width * height; i++) rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = raw[i];
        }
        src = { rgb, width, height };
      }
      // A JPEG kept at full size is only re-encoded when it is not already compressed hard.
      const jpeg = await codec.toJpeg(src, outW, outH, opts.quality);
      if (jpeg.length >= obj.contents.length * 0.9) {
        report.imagesSkipped++;
        continue;
      }
      const dict = d.clone(ctx);
      dict.set(N("Width"), PDFNumber.of(outW));
      dict.set(N("Height"), PDFNumber.of(outH));
      dict.set(N("Filter"), N("DCTDecode"));
      dict.delete(N("DecodeParms"));
      dict.set(N("Length"), PDFNumber.of(jpeg.length));
      if (gray) dict.set(N("ColorSpace"), N("DeviceRGB"));
      // A soft mask must match the image size or viewers stretch it; keep masked images full size.
      if (dict.has(N("SMask")) && (outW !== width || outH !== height)) {
        report.imagesSkipped++;
        continue;
      }
      ctx.assign(ref, PDFRawStream.of(dict, jpeg));
      report.imagesRecompressed++;
    } catch {
      report.imagesSkipped++;
    }
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Points every reference to a byte-identical stream (fonts, images) at one copy. */
function dedupeStreams(doc: PDFDocument, report: CompressReport) {
  const ctx = doc.context;
  const seen = new Map<string, PDFRef>();
  const replace = new Map<string, PDFRef>();
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.contents.length < 256) continue;
    const key = createHash(obj.contents) + "|" + obj.dict.toString();
    const first = seen.get(key);
    const firstObj = first ? (ctx.lookup(first) as PDFRawStream) : undefined;
    if (first && firstObj && sameBytes(firstObj.contents, obj.contents)) replace.set(ref.tag, first);
    else if (!first) seen.set(key, ref);
  }
  if (!replace.size) return;
  const swap = (o: PDFObject): PDFObject => (o instanceof PDFRef && replace.has(o.tag) ? replace.get(o.tag)! : o);
  const visit = (o: PDFObject | undefined) => {
    if (o instanceof PDFDict) for (const [k, v] of o.entries()) {
      const s = swap(v);
      if (s !== v) o.set(k, s);
      else visit(v);
    }
    else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) {
      const v = o.get(i);
      const s = swap(v);
      if (s !== v) o.set(i, s);
      else visit(v);
    } else if (o instanceof PDFStream) visit(o.dict);
  };
  for (const [, obj] of ctx.enumerateIndirectObjects()) visit(obj);
  visit(ctx.trailerInfo.Root);
  for (const tag of replace.keys()) {
    const [num, gen] = tag.split(" ").map(Number);
    ctx.delete(PDFRef.of(num, gen));
  }
  report.duplicatesRemoved = replace.size;
}

export async function compressPdf(
  q: QpdfInstance,
  input: Uint8Array,
  opts: CompressOptions,
  codec: ImageCodec,
  onProgress?: (f: number, label: string) => void,
): Promise<{ bytes: Uint8Array; report: CompressReport }> {
  const report: CompressReport = { before: input.length, after: input.length, imagesRecompressed: 0, imagesSkipped: 0, duplicatesRemoved: 0, notes: [] };
  let stage = input;
  onProgress?.(0.05, "Reading the document");
  let doc: PDFDocument | null = null;
  try {
    doc = await PDFDocument.load(input, { updateMetadata: false });
  } catch {
    report.notes.push("Images could not be processed in this file, so only the structure was optimised.");
  }
  if (doc) {
    onProgress?.(0.15, "Recompressing photos");
    await recompressImages(doc, opts, codec, report);
    onProgress?.(0.6, "Removing duplicates");
    dedupeStreams(doc, report);
    if (report.imagesRecompressed || report.duplicatesRemoved) stage = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  }
  onProgress?.(0.7, "Packing objects");
  const inPath = "/compress-in.pdf", outPath = "/compress-out.pdf";
  try {
    q.FS.writeFile(inPath, stage);
    const args = [
      "--object-streams=generate",
      "--compress-streams=y",
      "--recompress-flate",
      "--compression-level=9",
      "--remove-unreferenced-resources=yes",
    ];
    if (opts.stripMetadata) args.push("--remove-metadata", "--remove-info");
    args.push(inPath, outPath);
    const { code } = runQpdf(q, args);
    if (qpdfSucceeded(code)) {
      const out = q.FS.readFile(outPath).slice();
      if (out.length < stage.length || opts.stripMetadata) stage = out;
    } else report.notes.push("The structure could not be optimised further.");
  } finally {
    cleanupFs(q, [inPath, outPath]);
  }
  // Never hand back a bigger file.
  if (stage.length >= input.length && !opts.stripMetadata) {
    stage = input;
    report.notes.push("This file is already well optimised, so it was kept as it was.");
  }
  report.after = stage.length;
  onProgress?.(1, "Done");
  return { bytes: stage, report };
}

/** Best-effort target size: tries stronger settings until the file fits or nothing more can be gained. */
export async function compressToTarget(q: QpdfInstance, input: Uint8Array, targetBytes: number, stripMetadata: boolean, codec: ImageCodec, onProgress?: (f: number, label: string) => void) {
  const ladder: CompressOptions[] = [
    { maxDpi: 0, quality: 0, stripMetadata },
    { maxDpi: 200, quality: 0.8, stripMetadata },
    { maxDpi: 150, quality: 0.7, stripMetadata },
    { maxDpi: 120, quality: 0.6, stripMetadata },
    { maxDpi: 96, quality: 0.5, stripMetadata },
    { maxDpi: 72, quality: 0.4, stripMetadata },
    { maxDpi: 50, quality: 0.3, stripMetadata },
  ];
  let best: { bytes: Uint8Array; report: CompressReport } | null = null;
  for (let i = 0; i < ladder.length; i++) {
    const r = await compressPdf(q, input, ladder[i], codec, (f, l) => onProgress?.((i + f) / ladder.length, l));
    if (!best || r.bytes.length < best.bytes.length) best = r;
    if (r.bytes.length <= targetBytes) break;
  }
  if (best!.bytes.length > targetBytes) best!.report.notes.push("The target size could not be reached without turning text into images, which Pick Docs never does. This is the smallest version.");
  return best!;
}
