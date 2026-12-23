// PDF document properties (the Info dictionary), read and changed with an
// incremental update so every page object stays byte-identical.
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { snapshot, writeIncremental } from "@/core/pdf/incremental";

export const INFO_FIELDS = ["Title", "Author", "Subject", "Keywords", "Creator", "Producer"] as const;
export type InfoField = (typeof INFO_FIELDS)[number];

export interface PdfInfo {
  fields: Record<InfoField, string>;
  created?: string; // ISO
  modified?: string; // ISO
  pages: number;
  hasXmp: boolean;
  version: string;
}

function infoDict(doc: PDFDocument): PDFDict | undefined {
  const ref = doc.context.trailerInfo.Info;
  if (!ref) return undefined;
  const d = doc.context.lookup(ref);
  return d instanceof PDFDict ? d : undefined;
}

function str(d: PDFDict | undefined, key: string): string {
  const v = d?.lookup(PDFName.of(key));
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  return "";
}

function date(d: PDFDict | undefined, key: string): string | undefined {
  const v = d?.lookup(PDFName.of(key));
  if (v instanceof PDFString || v instanceof PDFHexString) {
    try {
      const dt = v instanceof PDFString ? v.decodeDate() : undefined;
      if (dt && !Number.isNaN(dt.getTime())) return dt.toISOString();
    } catch {
      /* not a valid date */
    }
  }
  return undefined;
}

function headerVersion(bytes: Uint8Array) {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 16));
  return head.match(/%PDF-(\d\.\d)/)?.[1] ?? "";
}

export async function readPdfInfo(bytes: Uint8Array): Promise<PdfInfo> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const d = infoDict(doc);
  const fields = Object.fromEntries(INFO_FIELDS.map((k) => [k, str(d, k)])) as Record<InfoField, string>;
  return {
    fields,
    created: date(d, "CreationDate"),
    modified: date(d, "ModDate"),
    pages: doc.getPageCount(),
    hasXmp: !!doc.catalog.get(PDFName.of("Metadata")),
    version: headerVersion(bytes),
  };
}

export interface PdfInfoEdits {
  fields?: Partial<Record<InfoField, string>>;
  created?: string | null; // ISO, null removes
  clearAll?: boolean; // remove every Info entry (and the XMP link)
}

export async function writePdfInfo(bytes: Uint8Array, edits: PdfInfoEdits): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const ctx = doc.context;
  const before = snapshot(ctx, bytes);
  if (edits.clearAll) {
    const d = infoDict(doc);
    if (d) for (const k of d.keys()) d.delete(k);
    doc.catalog.delete(PDFName.of("Metadata"));
  } else {
    for (const [k, v] of Object.entries(edits.fields ?? {})) {
      if (v === undefined) continue;
      const d = infoDict(doc);
      const cur = str(d, k);
      if (cur === v) continue;
      if (v === "") {
        d?.delete(PDFName.of(k));
        continue;
      }
      if (k === "Title") doc.setTitle(v);
      else if (k === "Author") doc.setAuthor(v);
      else if (k === "Subject") doc.setSubject(v);
      else if (k === "Keywords") doc.setKeywords(v.split(/\s*[,;]\s*/).filter(Boolean));
      else if (k === "Creator") doc.setCreator(v);
      else if (k === "Producer") doc.setProducer(v);
    }
    if (edits.created === null) infoDict(doc)?.delete(PDFName.of("CreationDate"));
    else if (edits.created) doc.setCreationDate(new Date(edits.created));
  }
  return writeIncremental(bytes, ctx, before).bytes;
}

/**
 * Removes all document properties and XMP metadata with a full rewrite, so no
 * earlier revision of the file keeps the old values. Page content is not
 * changed, but objects are renumbered, so the file is no longer byte-identical.
 */
export async function clearPdfInfo(q: import("@/core/qpdf").QpdfInstance, bytes: Uint8Array): Promise<Uint8Array> {
  const { runQpdf, qpdfSucceeded, cleanupFs } = await import("@/core/qpdf");
  const inPath = "/info-in.pdf";
  const outPath = "/info-out.pdf";
  try {
    q.FS.writeFile(inPath, bytes);
    const res = runQpdf(q, ["--remove-info", "--remove-metadata", inPath, outPath]);
    if (!qpdfSucceeded(res.code)) throw new Error(`The properties couldn't be removed. ${res.output.slice(-1)[0] ?? ""}`.trim());
    return q.FS.readFile(outPath);
  } finally {
    cleanupFs(q, [inPath, outPath]);
  }
}
