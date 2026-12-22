// Prepares a PDF for the editor: decrypts it when needed (with the password the
// user typed), maps every page's text runs and images, finds scanned pages and
// lists form fields. All of this stays inside the worker that runs it.
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
} from "pdf-lib";
import { analyzePage, type TextRun } from "../pdf/interpreter";
import { apply, mul } from "../pdf/matrix";
import { cleanupFs, runQpdf, type QpdfInstance } from "../qpdf";
import { loadForEdit } from "./engine";

export interface RunInfo {
  id: string;
  text: string;
  quad: number[];
  /** Text space → user space at the start of the run (Tm × CTM). */
  matrix: number[];
  size: number;
  hScale: number;
  charSpacing: number;
  wordSpacing: number;
  rise: number;
  advance: number;
  ascent: number;
  descent: number;
  fontTag?: string;
  fontName: string;
  fontEmbedded: boolean;
  fontSubset: boolean;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
  color: string;
  editable: boolean;
  reason?: string;
}

export interface ImageInfo {
  quad: number[];
}

export interface PageInfo {
  index: number;
  runs: RunInfo[];
  images: ImageInfo[];
  scanned: boolean;
  tfSequence: (string | null)[];
}

export interface FieldInfo {
  name: string;
  type: "text" | "checkbox" | "radio" | "dropdown" | "list" | "other";
  value: string | boolean | string[];
  options?: string[];
  multiline?: boolean;
  readOnly: boolean;
  widgets: { page: number; rect: [number, number, number, number] }[];
}

export interface OpenedDocument {
  pages: PageInfo[];
  fields: FieldInfo[];
  decrypted: boolean;
  usedCodes: Map<string, Set<number>>;
  base: Uint8Array;
}

export class PasswordNeeded extends Error {
  constructor(public incorrect: boolean) {
    super(incorrect ? "That password is not correct." : "This PDF is password-protected.");
  }
}

const hex = (c: number[]) =>
  "#" + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");

function runInfo(r: TextRun): RunInfo {
  const f = r.state.font;
  const m = mul(r.tm, r.ctm);
  return {
    id: r.id,
    text: r.text,
    quad: r.quad,
    matrix: m,
    size: r.state.size,
    hScale: r.state.Th,
    charSpacing: r.state.Tc,
    wordSpacing: r.state.Tw,
    rise: r.state.Ts,
    advance: r.advance,
    ascent: f?.ascent ?? 0.8,
    descent: f?.descent ?? -0.2,
    fontTag: f?.ref?.tag,
    fontName: f?.displayName ?? "Unknown font",
    fontEmbedded: !!f?.embed,
    fontSubset: !!f?.isSubset,
    bold: !!f?.bold,
    italic: !!f?.italic,
    serif: !!f?.serif,
    mono: !!f?.monospace,
    color: hex(r.fill),
    editable: r.editable,
    reason: r.reason,
  };
}

/** Decrypts with qpdf when the file is encrypted. Returns the bytes to edit. */
export function decryptIfNeeded(q: QpdfInstance, data: Uint8Array, password?: string): { bytes: Uint8Array; decrypted: boolean } {
  const inPath = "/edit-in.pdf";
  const outPath = "/edit-dec.pdf";
  try {
    q.FS.writeFile(inPath, data);
    const enc = runQpdf(q, ["--is-encrypted", inPath]);
    if (enc.code !== 0) return { bytes: data, decrypted: false };
    const args = ["--decrypt"];
    if (password) args.push(`--password=${password}`);
    args.push(inPath, outPath);
    const res = runQpdf(q, args);
    if (res.code !== 0 && res.code !== 3) {
      if (res.output.some((l) => /password/i.test(l))) throw new PasswordNeeded(!!password);
      throw new Error("This encrypted PDF could not be opened.");
    }
    return { bytes: q.FS.readFile(outPath).slice(), decrypted: true };
  } finally {
    cleanupFs(q, [inPath, outPath]);
  }
}

export async function openForEdit(bytes: Uint8Array, decrypted: boolean): Promise<OpenedDocument> {
  const doc = await loadForEdit(bytes);
  const ctx = doc.context;
  const pages: PageInfo[] = [];
  const usedCodes = new Map<string, Set<number>>();
  doc.getPages().forEach((page, index) => {
    let analysis;
    try {
      analysis = analyzePage(ctx, page);
    } catch {
      pages.push({ index, runs: [], images: [], scanned: false, tfSequence: [] });
      return;
    }
    for (const r of analysis.runs) {
      const f = r.state.font;
      if (f?.ref) {
        const set = usedCodes.get(f.ref.tag) ?? new Set<number>();
        for (const c of f.usedCodes) set.add(c);
        usedCodes.set(f.ref.tag, set);
      }
    }
    const visibleText = analysis.runs.filter((r) => r.state.Tr !== 3 && r.state.Tr !== 7 && r.text.trim());
    const { width, height } = page.getSize();
    const pageArea = width * height;
    const imageArea = analysis.images.reduce((sum, im) => {
      const xs = [im.quad[0], im.quad[2], im.quad[4], im.quad[6]];
      const ys = [im.quad[1], im.quad[3], im.quad[5], im.quad[7]];
      return Math.max(sum, (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)));
    }, 0);
    const scanned = visibleText.length === 0 && imageArea > pageArea * 0.5;
    pages.push({
      index,
      runs: analysis.runs.filter((r) => r.glyphs.length > 0).map(runInfo),
      images: analysis.images.filter((i) => !i.inForm).map((i) => ({ quad: i.quad })),
      scanned,
      tfSequence: analysis.tfSequence.map((f) => f?.ref?.tag ?? null),
    });
  });

  const fields: FieldInfo[] = [];
  try {
    const form = doc.getForm();
    const pageRefs = doc.getPages().map((p) => p.ref);
    for (const field of form.getFields()) {
      let type: FieldInfo["type"] = "other";
      let value: FieldInfo["value"] = "";
      let options: string[] | undefined;
      let multiline: boolean | undefined;
      if (field instanceof PDFTextField) {
        type = "text";
        value = field.getText() ?? "";
        multiline = field.isMultiline();
      } else if (field instanceof PDFCheckBox) {
        type = "checkbox";
        value = field.isChecked();
      } else if (field instanceof PDFRadioGroup) {
        type = "radio";
        value = field.getSelected() ?? "";
        options = field.getOptions();
      } else if (field instanceof PDFDropdown) {
        type = "dropdown";
        value = field.getSelected()[0] ?? "";
        options = field.getOptions();
      } else if (field instanceof PDFOptionList) {
        type = "list";
        value = field.getSelected();
        options = field.getOptions();
      }
      const widgets = field.acroField.getWidgets().map((w) => {
        const r = w.getRectangle();
        const pRef = w.P();
        let page = pRef ? pageRefs.indexOf(pRef) : -1;
        if (page < 0) {
          const ref = ctx.getObjectRef(w.dict);
          const found = ref ? doc.getPages().findIndex((p) => p.node.Annots()?.asArray().some((a) => a === ref)) : -1;
          page = found;
        }
        return { page, rect: [r.x, r.y, r.width, r.height] as [number, number, number, number] };
      });
      fields.push({ name: field.getName(), type, value, options, multiline, readOnly: field.isReadOnly(), widgets });
    }
  } catch {
    /* no usable form */
  }
  void apply;
  return { pages, fields, decrypted, usedCodes, base: bytes };
}

export async function isPdfLibReadable(bytes: Uint8Array) {
  try {
    await PDFDocument.load(bytes, { updateMetadata: false });
    return true;
  } catch {
    return false;
  }
}
