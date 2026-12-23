// Text or logo watermarks for PDFs, written as an incremental update on top of
// (or underneath) each page's existing content, which is never rewritten.
import { degrees, PDFArray, PDFDocument, PDFName, PDFRef, rgb, type PDFImage, type PDFPage } from "pdf-lib";
import { snapshot, writeIncremental } from "./pdf/incremental";
import { FontSet, MissingCharacters, widthOf, type Family, type FontLoader, type Run } from "./fonts";
import { viewOf } from "./pdftools";

export type Spot = "top-left" | "top-center" | "top-right" | "middle-left" | "center" | "middle-right" | "bottom-left" | "bottom-center" | "bottom-right";

export interface WatermarkOptions {
  kind: "text" | "image";
  text?: string;
  family?: Family;
  bold?: boolean;
  color?: [number, number, number];
  fontSize?: number;
  image?: { bytes: Uint8Array; mime: "image/png" | "image/jpeg" };
  /** Logo width as a share of the page width, 0 to 1. */
  imageScale?: number;
  opacity: number;
  angle: number;
  position: Spot;
  tile: boolean;
  /** Extra space between tiles, in points. */
  gap?: number;
  /** Or: space between tiles as a share of the watermark's size (default 0.6). */
  spacing?: number;
  layer: "over" | "under";
  /** 0-based pages to mark; all when left out. */
  pages?: number[];
}

export class WatermarkError extends Error {}

const MARGIN = 36;

export async function watermarkPdf(bytes: Uint8Array, opts: WatermarkOptions, loadFont: FontLoader): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const before = snapshot(doc.context, bytes);
  const all = doc.getPages();
  const targets = opts.pages ? [...new Set(opts.pages)].filter((i) => i >= 0 && i < all.length) : all.map((_, i) => i);
  if (!targets.length) throw new WatermarkError("None of the chosen pages are in this PDF.");

  let runs: Run[] = [];
  let fontSet: FontSet | undefined;
  let image: PDFImage | undefined;
  let w: number; // block size before rotation, in points (for images, per page)
  const size = opts.fontSize ?? 48;
  if (opts.kind === "text") {
    const text = (opts.text ?? "").replace(/\s+/g, " ").trim();
    if (!text) throw new WatermarkError("Type the watermark text.");
    try {
      fontSet = new FontSet(doc, loadFont, opts.family ?? "sans", opts.bold ?? true);
      runs = await fontSet.runs(text);
    } catch (err) {
      if (err instanceof MissingCharacters) throw new WatermarkError(err.message);
      throw err;
    }
    w = widthOf(runs, size);
  } else {
    if (!opts.image) throw new WatermarkError("Choose a logo or picture.");
    try {
      image = opts.image.mime === "image/png" ? await doc.embedPng(opts.image.bytes) : await doc.embedJpg(opts.image.bytes);
    } catch {
      throw new WatermarkError("That picture couldn't be read. Use a PNG or JPEG.");
    }
    w = 0;
  }

  const a = (opts.angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);

  for (const i of targets) {
    const page = all[i];
    const { vw, vh, rot, map } = viewOf(page);
    let bw: number;
    let bh: number;
    if (image) {
      bw = Math.max(8, vw * Math.min(1, Math.max(0.02, opts.imageScale ?? 0.3)));
      bh = (bw * image.height) / image.width;
    } else {
      bw = w;
      bh = size * 0.7; // roughly the height of capitals, so the text looks centred
    }
    // Size of the turned block, for placing it inside the margins.
    const ow = Math.abs(bw * cos) + Math.abs(bh * sin);
    const oh = Math.abs(bw * sin) + Math.abs(bh * cos);

    const centres: [number, number][] = [];
    if (opts.tile) {
      const gap = opts.gap ?? Math.max(18, Math.max(ow, oh) * (opts.spacing ?? 0.6));
      const sx = ow + gap;
      const sy = oh + gap;
      let row = 0;
      for (let y = vh + sy; y > -sy; y -= sy, row++) {
        for (let x = -sx + (row % 2 ? sx / 2 : 0); x < vw + sx; x += sx) centres.push([x, y]);
      }
    } else {
      const [v, h] = spotParts(opts.position);
      const cx = h === "left" ? MARGIN + ow / 2 : h === "right" ? vw - MARGIN - ow / 2 : vw / 2;
      const cy = v === "top" ? vh - MARGIN - oh / 2 : v === "bottom" ? MARGIN + oh / 2 : vh / 2;
      centres.push([cx, cy]);
    }

    for (const [cx, cy] of centres) {
      // Origin of the turned block so that its middle lands on (cx, cy).
      const ox = cx - (cos * bw) / 2 + (sin * bh) / 2;
      const oy = cy - (sin * bw) / 2 - (cos * bh) / 2;
      if (image) {
        const [x, y] = map(ox, oy);
        page.drawImage(image, { x, y, width: bw, height: bh, rotate: degrees(opts.angle + rot), opacity: opts.opacity });
      } else {
        let along = 0;
        for (const r of runs) {
          const [x, y] = map(ox + cos * along, oy + sin * along);
          page.drawText(r.text, { x, y, size, font: r.font, color: rgb(...(opts.color ?? [0.5, 0.5, 0.5])), opacity: opts.opacity, rotate: degrees(opts.angle + rot) });
          along += r.font.widthOfTextAtSize(r.text, size);
        }
      }
    }
    placeLayer(doc, page, opts.layer);
  }
  await fontSet?.finish();
  await doc.flush(); // fonts and images are only written out on flush
  return writeIncremental(bytes, doc.context, before).bytes;
}

function spotParts(s: Spot): ["top" | "middle" | "bottom", "left" | "center" | "right"] {
  if (s === "center") return ["middle", "center"];
  return s.split("-") as ["top" | "middle" | "bottom", "left" | "center" | "right"];
}

/**
 * pdf-lib has already wrapped the original streams in q/Q and appended our
 * drawing last, which is "over". For "under", move our stream to the front.
 */
function placeLayer(doc: PDFDocument, page: PDFPage, layer: "over" | "under") {
  if (layer === "over") return;
  const contents = page.node.Contents();
  if (!(contents instanceof PDFArray) || contents.size() < 2) return;
  const refs = contents.asArray();
  const next = [refs[refs.length - 1], ...refs.slice(0, -1)].filter((r): r is PDFRef => r instanceof PDFRef);
  page.node.set(PDFName.of("Contents"), doc.context.obj(next));
}
