// The PDF processing worker. Everything runs locally in this worker: files are
// passed in as ArrayBuffers and the result is passed back the same way.
import { expose, WorkerError } from "./expose";
import { loadQpdf } from "./qpdf-loader";
import { MergeError, mergePdfs, type MergePage } from "@/core/merge";
import { applyEdits, type Edit } from "@/core/edit/engine";
import { decryptIfNeeded, openForEdit, PasswordNeeded, type OpenedDocument } from "@/core/edit/document";
import { compressPdf, compressToTarget, PRESETS, type CompressOptions } from "@/core/compress";
import { offscreenCodec } from "./codec-offscreen";
import { watermarkPdf, WatermarkError, type WatermarkOptions } from "@/core/watermark";
import { browserFontLoader } from "@/core/fonts";
import { imagesToPdf, stampPdf, StampError, type ImageInput, type PageSize, type StampOptions } from "@/core/pdftools";
import { clearPdfInfo, readPdfInfo, writePdfInfo, type PdfInfoEdits } from "@/core/pdfinfo";

let editing: OpenedDocument | null = null;
const fontCache = new Map<string, Promise<Uint8Array>>();

function loadBundledFont(file: string): Promise<Uint8Array> {
  let p = fontCache.get(file);
  if (!p) {
    p = fetch(`/vendor/fonts/${file}`).then(async (r) => {
      if (!r.ok) throw new Error(`Font ${file} is not available`);
      return new Uint8Array(await r.arrayBuffer());
    });
    p.catch(() => fontCache.delete(file));
    fontCache.set(file, p);
  }
  return p;
}

expose({
  async ping() {
    const q = await loadQpdf();
    return { value: { ready: !!q } };
  },

  async merge(args: { files: { name: string; data: ArrayBuffer; password?: string }[]; pages: MergePage[] }, progress) {
    progress(0.02, "Loading the PDF engine");
    const q = await loadQpdf();
    progress(0.1, "Merging pages");
    try {
      const out = mergePdfs(
        q,
        args.files.map((f) => ({ name: f.name, data: new Uint8Array(f.data), password: f.password })),
        args.pages,
        (f) => progress(0.1 + f * 0.85, "Writing the merged PDF"),
      );
      progress(1, "Done");
      return { value: out.buffer, transfer: [out.buffer] };
    } catch (err) {
      if (err instanceof MergeError) throw new WorkerError(err.message, err.code);
      throw err;
    }
  },

  async editOpen(args: { data: ArrayBuffer; password?: string }, progress) {
    progress(0.05, "Loading the PDF engine");
    const q = await loadQpdf();
    progress(0.2, "Reading the document");
    let prepared;
    try {
      prepared = decryptIfNeeded(q, new Uint8Array(args.data), args.password);
    } catch (err) {
      if (err instanceof PasswordNeeded) throw new WorkerError(err.message, err.incorrect ? "password-wrong" : "password");
      throw err;
    }
    progress(0.4, "Finding text, fonts and images");
    try {
      editing = await openForEdit(prepared.bytes, prepared.decrypted);
    } catch (err) {
      throw new WorkerError(
        `This PDF could not be prepared for editing. ${(err as Error).message ?? ""}`.trim(),
        "unreadable",
      );
    }
    progress(1, "Ready");
    const base = prepared.decrypted ? prepared.bytes.slice().buffer : null;
    return {
      value: { pages: editing.pages, fields: editing.fields, decrypted: prepared.decrypted, base },
      transfer: base ? [base] : [],
    };
  },

  async editApply(args: { edits: Edit[] }, progress) {
    if (!editing) throw new WorkerError("Open a PDF first.", "state");
    progress(0.1, "Applying your edits");
    const result = await applyEdits(editing.base, args.edits, { usedCodes: editing.usedCodes, loadBundledFont });
    progress(1, "Done");
    const buf = result.bytes.slice().buffer;
    return { value: { bytes: buf, problems: result.problems }, transfer: [buf] };
  },

  async split(args: { data: ArrayBuffer; password?: string; groups: number[][] }, progress) {
    progress(0.02, "Loading the PDF engine");
    const q = await loadQpdf();
    const input = { name: "in.pdf", data: new Uint8Array(args.data), password: args.password };
    const outs: ArrayBuffer[] = [];
    try {
      args.groups.forEach((g, i) => {
        progress(0.05 + (i / args.groups.length) * 0.9, `Writing file ${i + 1} of ${args.groups.length}`);
        const bytes = mergePdfs(q, [input], g.map((page) => ({ file: 0, page, rotate: 0 as const })));
        outs.push(bytes.slice().buffer);
      });
    } catch (err) {
      if (err instanceof MergeError) throw new WorkerError(err.message, err.code);
      throw err;
    }
    progress(1, "Done");
    return { value: outs, transfer: outs };
  },

  async watermark(args: { data: ArrayBuffer; password?: string; options: WatermarkOptions }, progress) {
    progress(0.05, "Loading the PDF engine");
    const q = await loadQpdf();
    let prepared;
    try {
      prepared = decryptIfNeeded(q, new Uint8Array(args.data), args.password);
    } catch (err) {
      if (err instanceof PasswordNeeded) throw new WorkerError(err.message, err.incorrect ? "password-wrong" : "password");
      throw err;
    }
    progress(0.35, "Adding the watermark");
    try {
      const out = await watermarkPdf(prepared.bytes, args.options, browserFontLoader);
      const buf = out.slice().buffer;
      progress(1, "Done");
      return { value: { bytes: buf, decrypted: prepared.decrypted }, transfer: [buf] };
    } catch (err) {
      if (err instanceof WatermarkError) throw new WorkerError(err.message, "watermark");
      throw err;
    }
  },

  async stamp(args: { data: ArrayBuffer; password?: string; options: StampOptions }, progress) {
    progress(0.05, "Loading the PDF engine");
    const q = await loadQpdf();
    let prepared;
    try {
      prepared = decryptIfNeeded(q, new Uint8Array(args.data), args.password);
    } catch (err) {
      if (err instanceof PasswordNeeded) throw new WorkerError(err.message, err.incorrect ? "password-wrong" : "password");
      throw err;
    }
    progress(0.4, "Adding to each page");
    try {
      const out = await stampPdf(prepared.bytes, args.options);
      const buf = out.slice().buffer;
      progress(1, "Done");
      return { value: { bytes: buf, decrypted: prepared.decrypted }, transfer: [buf] };
    } catch (err) {
      if (err instanceof StampError) throw new WorkerError(err.message, "stamp");
      throw err;
    }
  },

  async imagesToPdf(args: { images: { bytes: ArrayBuffer; mime: ImageInput["mime"] }[]; pageSize: PageSize; margin: number; landscapeAuto: boolean }, progress) {
    progress(0.2, "Placing the pictures");
    const out = await imagesToPdf(
      args.images.map((i) => ({ bytes: new Uint8Array(i.bytes), mime: i.mime })),
      { pageSize: args.pageSize, margin: args.margin, landscapeAuto: args.landscapeAuto },
    );
    const buf = out.slice().buffer;
    progress(1, "Done");
    return { value: buf, transfer: [buf] };
  },

  async pdfInfo(args: { data: ArrayBuffer; password?: string }) {
    const q = await loadQpdf();
    let prepared;
    try {
      prepared = decryptIfNeeded(q, new Uint8Array(args.data), args.password);
    } catch (err) {
      if (err instanceof PasswordNeeded) throw new WorkerError(err.message, err.incorrect ? "password-wrong" : "password");
      throw err;
    }
    const info = await readPdfInfo(prepared.bytes);
    return { value: { ...info, decrypted: prepared.decrypted } };
  },

  async pdfSetInfo(args: { data: ArrayBuffer; password?: string; edits: PdfInfoEdits }) {
    const q = await loadQpdf();
    const prepared = decryptIfNeeded(q, new Uint8Array(args.data), args.password);
    const out = args.edits.clearAll ? await clearPdfInfo(q, prepared.bytes) : await writePdfInfo(prepared.bytes, args.edits);
    const buf = out.slice().buffer;
    return { value: { bytes: buf }, transfer: [buf] };
  },

  async compress(
    args: { data: ArrayBuffer; password?: string; preset?: keyof typeof PRESETS; custom?: CompressOptions; targetBytes?: number; stripMetadata: boolean },
    progress,
  ) {
    progress(0.02, "Loading the PDF engine");
    const q = await loadQpdf();
    let prepared;
    try {
      prepared = decryptIfNeeded(q, new Uint8Array(args.data), args.password);
    } catch (err) {
      if (err instanceof PasswordNeeded) throw new WorkerError(err.message, err.incorrect ? "password-wrong" : "password");
      throw err;
    }
    const opts = args.custom ?? { ...PRESETS[args.preset ?? "balanced"], stripMetadata: args.stripMetadata };
    const result = args.targetBytes
      ? await compressToTarget(q, prepared.bytes, args.targetBytes, args.stripMetadata, offscreenCodec, progress)
      : await compressPdf(q, prepared.bytes, opts, offscreenCodec, progress);
    if (prepared.decrypted) result.report.notes.push("The file was password-protected; the compressed copy has no password.");
    result.report.before = args.data.byteLength;
    const buf = result.bytes.slice().buffer;
    return { value: { bytes: buf, report: result.report }, transfer: [buf] };
  },

  async editClose() {
    editing = null;
    return { value: true };
  },
});
