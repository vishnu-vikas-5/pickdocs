// Applies a list of edits to an original PDF and returns a new file made of the
// original bytes plus one incremental update. Text edits rewrite only the
// affected text operators in the page's content stream; everything else on the
// page and in the document is left as it was.
import fontkit from "@pdf-lib/fontkit";
import {
  PDFArray,
  PDFCheckBox,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFFont as LibFont,
  PDFName,
  PDFOptionList,
  PDFPage,
  PDFRadioGroup,
  PDFRef,
  PDFStream,
  PDFTextField,
  rgb,
  StandardFonts,
  beginText,
  endText,
  setFontAndSize,
  setTextMatrix,
  showText,
  setFillingRgbColor,
  pushGraphicsState,
  popGraphicsState,
  PDFHexString,
} from "pdf-lib";
import { fmtNum, hexOf, literalOf, type Operand } from "../pdf/lexer";
import { analyzePage, type PageAnalysis, type TextRun } from "../pdf/interpreter";
import { loadFont } from "../pdf/fonts";
import { concatBytes, N, resolve } from "../pdf/objects";
import { snapshot, writeIncremental } from "../pdf/incremental";
import { fontFileName, matchFont, type Style } from "./fontmatch";
import { embedFullFont, FontFileError, type EmbeddedFont } from "./embedfont";

export type RGB = [number, number, number];

export interface Substitute {
  /** "bundled" uses one of the open-source fonts; "custom" embeds a font file the user supplied. */
  kind: "bundled" | "custom";
  key?: string;
  style?: Style;
  bytes?: Uint8Array;
  name?: string;
}

export type Edit =
  | { kind: "text"; id: string; page: number; runId: string; text: string; substitute?: Substitute }
  | {
      kind: "addText";
      id: string;
      page: number;
      x: number;
      y: number;
      text: string;
      size: number;
      color: RGB;
      font: { kind: "standard"; name: keyof typeof StandardFonts } | { kind: "bundled"; key: string; style: Style };
      rotate?: number;
    }
  | { kind: "image"; id: string; page: number; x: number; y: number; width: number; height: number; bytes: Uint8Array; mime: "image/png" | "image/jpeg" }
  | {
      kind: "shape";
      id: string;
      page: number;
      shape: "rect" | "ellipse" | "line" | "highlight";
      x: number;
      y: number;
      width: number;
      height: number;
      stroke?: RGB;
      fill?: RGB;
      lineWidth?: number;
      opacity?: number;
    }
  | { kind: "form"; id: string; name: string; value: string | boolean | string[] };

export interface EditProblem {
  editId: string;
  kind: "missing-glyphs" | "not-editable" | "not-found" | "form" | "font";
  message: string;
  missing?: string[];
  fontName?: string;
  suggestion?: { key: string; style: Style; reason: string };
}

export interface ApplyOptions {
  /** Codes already used with each font, keyed by font object tag, from the document scan. */
  usedCodes?: Map<string, Set<number>>;
  loadBundledFont: (file: string) => Promise<Uint8Array>;
}

export interface ApplyResult {
  bytes: Uint8Array;
  problems: EditProblem[];
  changedObjects: number[];
}

const enc = new TextEncoder();

/** Opens a PDF with pdf-lib without touching its metadata. */
export async function loadForEdit(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  doc.registerFontkit(fontkit);
  return doc;
}

function seedUsedCodes(ctx: PDFContext, analysis: PageAnalysis, used?: Map<string, Set<number>>) {
  if (!used) return;
  for (const run of analysis.runs) {
    const f = run.state.font;
    const tag = f?.ref?.tag;
    if (f && tag && used.has(tag)) for (const c of used.get(tag)!) f.usedCodes.add(c);
  }
  void ctx;
}

/** Splits a run's original elements into glyph-level items so prefix/suffix can be preserved exactly. */
function glyphDiff(run: TextRun, newText: string) {
  const g = run.glyphs;
  let p = 0;
  let prefixLen = 0;
  while (p < g.length && newText.startsWith(g[p].unicode, prefixLen) && g[p].unicode !== "\ufffd") {
    prefixLen += g[p].unicode.length;
    p++;
  }
  let s = 0;
  let suffixLen = 0;
  while (
    s < g.length - p &&
    g[g.length - 1 - s].unicode !== "\ufffd" &&
    newText.length - suffixLen - g[g.length - 1 - s].unicode.length >= prefixLen &&
    newText.endsWith(g[g.length - 1 - s].unicode, newText.length - suffixLen)
  ) {
    suffixLen += g[g.length - 1 - s].unicode.length;
    s++;
  }
  return {
    prefix: g.slice(0, p),
    suffix: g.slice(g.length - s),
    middle: newText.slice(prefixLen, newText.length - suffixLen),
  };
}

type Piece = { t: "glyph"; bytes: Uint8Array; kern: number } | { t: "kern"; v: number };

function tjArray(pieces: Piece[], hex: boolean): string {
  const parts: string[] = [];
  let buf: Uint8Array[] = [];
  const flush = () => {
    if (!buf.length) return;
    const b = concatBytes(buf);
    parts.push(hex ? hexOf(b) : literalOf(b));
    buf = [];
  };
  for (const p of pieces) {
    if (p.t === "kern") {
      flush();
      parts.push(fmtNum(p.v));
    } else {
      if (p.kern) {
        flush();
        parts.push(fmtNum(p.kern));
      }
      buf.push(p.bytes);
    }
  }
  flush();
  return `[${parts.join(" ")}] TJ`;
}

/** Whether another text-showing operator follows in the same line before the line matrix is reset. */
function needsRestore(analysis: PageAnalysis, opIndex: number): boolean {
  for (let i = opIndex + 1; i < analysis.ops.length; i++) {
    const op = analysis.ops[i].op;
    if (op === "Tj" || op === "TJ") return true;
    if (op === "'" || op === '"' || op === "Td" || op === "TD" || op === "Tm" || op === "T*" || op === "ET" || op === "BT") return false;
  }
  return false;
}

function originalHex(analysis: PageAnalysis, run: TextRun): boolean {
  const op = analysis.ops[run.opIndex];
  const strs: Operand[] = op.op === "TJ" && op.args[0]?.t === "arr" ? op.args[0].v : op.args.filter((a) => a.t === "str");
  return strs.some((a) => a.t === "str" && a.hex) || !!run.state.font?.isType0;
}

interface Splice {
  start: number;
  end: number;
  bytes: Uint8Array;
}

/** Gives the page its own Resources (and Font/XObject/ExtGState) dicts so additions never touch shared objects. */
function ownResources(ctx: PDFContext, page: PDFPage) {
  let node: PDFDict | undefined = page.node;
  let res: PDFDict | undefined;
  for (let i = 0; node && i < 32 && !res; i++) {
    const r = resolve(ctx, node.get(N("Resources")));
    if (r instanceof PDFDict) res = r;
    else {
      const parent = resolve(ctx, node.get(N("Parent")));
      node = parent instanceof PDFDict ? parent : undefined;
    }
  }
  const copy = res ? (res.clone(ctx) as PDFDict) : (ctx.obj({}) as PDFDict);
  for (const key of ["Font", "XObject", "ExtGState"]) {
    const sub = resolve(ctx, copy.get(N(key)));
    if (sub instanceof PDFDict) copy.set(N(key), sub.clone(ctx));
  }
  page.node.set(N("Resources"), copy);
  return copy;
}

function uniqueName(dict: PDFDict, prefix: string) {
  let i = 1;
  while (dict.has(N(`${prefix}${i}`))) i++;
  return `${prefix}${i}`;
}

export async function applyEdits(original: Uint8Array, edits: Edit[], opts: ApplyOptions): Promise<ApplyResult> {
  const doc = await loadForEdit(original);
  const ctx = doc.context;
  const before = snapshot(ctx, original);
  const pages = doc.getPages();
  const problems: EditProblem[] = [];
  const ownedRes = new Map<number, PDFDict>();
  const resFor = (pageIndex: number) => {
    let r = ownedRes.get(pageIndex);
    if (!r) {
      r = ownResources(ctx, pages[pageIndex]);
      ownedRes.set(pageIndex, r);
    }
    return r;
  };
  const fontCache = new Map<string, EmbeddedFont>();
  const embedBundled = async (key: string, style: Style) => {
    const id = `b:${key}:${style}`;
    let f = fontCache.get(id);
    if (!f) {
      // Every table is kept as it was; only glyphs that are not used are emptied.
      f = embedFullFont(ctx, await opts.loadBundledFont(fontFileName(key, style)), `PickDocs-${key}-${style}`, { subset: true });
      fontCache.set(id, f);
    }
    return f;
  };

  // Count how many pages use each content stream, so shared streams are copied, not changed.
  const streamUse = new Map<string, number>();
  for (const p of pages) {
    const c = resolve(ctx, p.node.get(N("Contents")));
    const refs: PDFRef[] = [];
    const raw = p.node.get(N("Contents"));
    if (raw instanceof PDFRef) refs.push(raw);
    if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) {
      const r = c.get(i);
      if (r instanceof PDFRef) refs.push(r);
    }
    for (const r of refs) streamUse.set(r.tag, (streamUse.get(r.tag) ?? 0) + 1);
  }

  // ---- text edits, grouped per page ---------------------------------------
  const textEdits = edits.filter((e): e is Extract<Edit, { kind: "text" }> => e.kind === "text");
  const byPage = new Map<number, typeof textEdits>();
  for (const e of textEdits) {
    // Later edits of the same run replace earlier ones.
    const list = byPage.get(e.page) ?? [];
    const prev = list.findIndex((x) => x.runId === e.runId);
    if (prev >= 0) list.splice(prev, 1);
    list.push(e);
    byPage.set(e.page, list);
  }

  for (const [pageIndex, list] of byPage) {
    const page = pages[pageIndex];
    if (!page) continue;
    const analysis = analyzePage(ctx, page);
    seedUsedCodes(ctx, analysis, opts.usedCodes);
    const splices: Splice[] = [];
    for (const e of list) {
      const run = analysis.runs.find((r) => r.id === e.runId);
      if (!run) {
        problems.push({ editId: e.id, kind: "not-found", message: "The text to edit could not be found on the page." });
        continue;
      }
      if (!run.editable || !run.state.font) {
        problems.push({ editId: e.id, kind: "not-editable", message: run.reason ?? "This text cannot be edited in place." });
        continue;
      }
      const font = run.state.font;
      const { prefix, suffix, middle } = glyphDiff(run, e.text);
      const encoded = font.encode(middle);
      let subFont: EmbeddedFont | undefined;
      if (encoded.missing.length) {
        if (!e.substitute) {
          const m = matchFont({ name: font.displayName, bold: font.bold, italic: font.italic, serif: font.serif, monospace: font.monospace });
          problems.push({
            editId: e.id,
            kind: "missing-glyphs",
            message: `The embedded font ${font.displayName} does not contain: ${encoded.missing.join(" ")}`,
            missing: encoded.missing,
            fontName: font.displayName,
            suggestion: m,
          });
          continue;
        }
        if (!run.state.fontRes) {
          problems.push({ editId: e.id, kind: "font", message: "This text's font is set indirectly, so another font cannot be swapped in." });
          continue;
        }
        try {
          subFont =
            e.substitute.kind === "custom" && e.substitute.bytes
              ? embedFullFont(ctx, e.substitute.bytes, e.substitute.name ?? "UserFont")
              : await embedBundled(e.substitute.key ?? "arimo", e.substitute.style ?? "regular");
        } catch (err) {
          problems.push({ editId: e.id, kind: "font", message: err instanceof FontFileError ? err.message : "The replacement font could not be loaded." });
          continue;
        }
      }
      const hex = originalHex(analysis, run);
      const ts = run.state;
      const pre: Piece[] = prefix.map((g) => ({ t: "glyph", bytes: g.bytes, kern: g.kernBefore }));
      const post: Piece[] = suffix.map((g) => ({ t: "glyph", bytes: g.bytes, kern: g.kernBefore }));
      const parts: string[] = [];
      const op = analysis.ops[run.opIndex];
      if (op.op === "'") parts.push("T*");
      if (op.op === '"') parts.push(`${fmtNum(ts.Tw)} Tw ${fmtNum(ts.Tc)} Tc T*`);
      if (!subFont) {
        const mid: Piece[] = encoded.codes.map((b) => ({ t: "glyph", bytes: b, kern: 0 }));
        const all = [...pre, ...mid, ...post];
        if (all.length) parts.push(tjArray(all, hex));
      } else {
        if (pre.length) parts.push(tjArray(pre, hex));
        // Characters typed in the replacement font, then switch back.
        const res = resFor(pageIndex);
        const fontDict = resolve(ctx, res.get(N("Font"))) as PDFDict;
        const subName = uniqueName(fontDict, "PDSub");
        const enc2 = subFont.encode(middle);
        if (enc2.missing.length) {
          problems.push({ editId: e.id, kind: "missing-glyphs", message: `The replacement font also lacks: ${enc2.missing.join(" ")}`, missing: enc2.missing, fontName: subFont.name });
          continue;
        }
        fontDict.set(N(subName), subFont.ref);
        parts.push(`/${subName} ${fmtNum(ts.size)} Tf ${enc2.hex} Tj /${run.state.fontRes} ${fmtNum(ts.size)} Tf`);
        if (post.length) parts.push(tjArray(post, hex));
      }
      if (needsRestore(analysis, run.opIndex)) {
        const m = run.tlm;
        const offset = run.offsetFromLine + run.advance;
        const n = (-offset * 1000) / (ts.size * ts.Th);
        parts.push(`${m.map(fmtNum).join(" ")} Tm [${fmtNum(n)}] TJ`);
      }
      splices.push({ start: run.start, end: run.end, bytes: enc.encode(parts.join("\n")) });
    }
    if (!splices.length) continue;

    // Apply splices per content stream segment.
    splices.sort((a, b) => a.start - b.start);
    const contentsRaw = page.node.get(N("Contents"));
    const contentsArr = resolve(ctx, contentsRaw);
    for (let si = 0; si < analysis.segments.length; si++) {
      const seg = analysis.segments[si];
      const inSeg = splices.filter((s) => s.start >= seg.start && s.end <= seg.end);
      if (!inSeg.length) continue;
      const pieces: Uint8Array[] = [];
      let cur = seg.start;
      for (const s of inSeg) {
        pieces.push(analysis.content.subarray(cur, s.start), s.bytes);
        cur = s.end;
      }
      pieces.push(analysis.content.subarray(cur, seg.end));
      const newStream = ctx.flateStream(concatBytes(pieces));
      const shared = !seg.ref || (streamUse.get(seg.ref.tag) ?? 0) > 1;
      if (seg.ref && !shared) {
        ctx.assign(seg.ref, newStream);
      } else {
        const ref = ctx.register(newStream);
        if (contentsArr instanceof PDFArray) {
          const copy = contentsArr.clone(ctx) as PDFArray;
          copy.set(si, ref);
          page.node.set(N("Contents"), copy);
        } else page.node.set(N("Contents"), ref);
      }
    }
  }

  // ---- additions drawn on top of pages ------------------------------------
  for (const e of edits) {
    if (e.kind === "addText") {
      const page = pages[e.page];
      if (!page || !e.text) continue;
      resFor(e.page);
      let font: EmbeddedFont;
      try {
        font = e.font.kind === "bundled" ? await embedBundled(e.font.key, e.font.style) : await embedBundled("arimo", "regular");
      } catch {
        problems.push({ editId: e.id, kind: "font", message: "The chosen font could not be loaded." });
        continue;
      }
      const lines = e.text.split("\n");
      const encoded = lines.map((l) => font.encode(l));
      const missing = [...new Set(encoded.flatMap((x) => x.missing))];
      if (missing.length) {
        problems.push({ editId: e.id, kind: "missing-glyphs", message: `The chosen font cannot show: ${missing.join(" ")}. Pick another font.`, missing, fontName: font.name });
        continue;
      }
      const key = page.node.newFontDictionary("PDNew", font.ref).decodeText();
      const rad = ((e.rotate ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      page.pushOperators(pushGraphicsState(), beginText(), setFillingRgbColor(...e.color), setFontAndSize(key, e.size));
      encoded.forEach((enc, i) => {
        const dy = -i * e.size * 1.2;
        page.pushOperators(setTextMatrix(cos, sin, -sin, cos, e.x - dy * sin, e.y + dy * cos), showText(PDFHexString.of(enc.hex.slice(1, -1))));
      });
      page.pushOperators(endText(), popGraphicsState());
    } else if (e.kind === "image") {
      const page = pages[e.page];
      if (!page) continue;
      resFor(e.page);
      try {
        const img = e.mime === "image/png" ? await doc.embedPng(e.bytes) : await doc.embedJpg(e.bytes);
        page.drawImage(img, { x: e.x, y: e.y, width: e.width, height: e.height });
      } catch {
        problems.push({ editId: e.id, kind: "not-editable", message: "This image could not be read. Use a PNG or JPEG file." });
      }
    } else if (e.kind === "shape") {
      const page = pages[e.page];
      if (!page) continue;
      resFor(e.page);
      const stroke = e.stroke ? rgb(...e.stroke) : undefined;
      const fill = e.fill ? rgb(...e.fill) : undefined;
      const lw = e.lineWidth ?? 1.5;
      if (e.shape === "highlight") {
        // Plain transparency (no blend mode): blend modes make some renderers redraw the whole page differently.
        page.drawRectangle({ x: e.x, y: e.y, width: e.width, height: e.height, color: fill ?? rgb(1, 0.92, 0.23), opacity: e.opacity ?? 0.35 });
      } else if (e.shape === "rect") {
        page.drawRectangle({ x: e.x, y: e.y, width: e.width, height: e.height, borderColor: stroke, borderWidth: stroke ? lw : 0, color: fill, opacity: e.opacity, borderOpacity: e.opacity });
      } else if (e.shape === "ellipse") {
        page.drawEllipse({ x: e.x + e.width / 2, y: e.y + e.height / 2, xScale: Math.abs(e.width / 2), yScale: Math.abs(e.height / 2), borderColor: stroke, borderWidth: stroke ? lw : 0, color: fill, opacity: e.opacity, borderOpacity: e.opacity });
      } else if (e.shape === "line") {
        page.drawLine({ start: { x: e.x, y: e.y }, end: { x: e.x + e.width, y: e.y + e.height }, thickness: lw, color: stroke ?? rgb(0, 0, 0), opacity: e.opacity });
      }
    }
  }

  // ---- form fields ---------------------------------------------------------
  const formEdits = edits.filter((e): e is Extract<Edit, { kind: "form" }> => e.kind === "form");
  if (formEdits.length) {
    const form = doc.getForm();
    const latest = new Map<string, (typeof formEdits)[number]>();
    for (const e of formEdits) latest.set(e.name, e);
    const touched = [];
    for (const e of latest.values()) {
      try {
        const field = form.getField(e.name);
        if (field instanceof PDFTextField) field.setText(String(e.value ?? ""));
        else if (field instanceof PDFCheckBox) {
          if (e.value) field.check();
          else field.uncheck();
        }
        else if (field instanceof PDFRadioGroup) field.select(String(e.value));
        else if (field instanceof PDFDropdown) field.select(Array.isArray(e.value) ? e.value : String(e.value));
        else if (field instanceof PDFOptionList) field.select(Array.isArray(e.value) ? e.value : [String(e.value)]);
        else throw new Error("This kind of field cannot be filled here.");
        touched.push(field);
      } catch (err) {
        problems.push({ editId: e.id, kind: "form", message: `Field "${e.name}": ${(err as Error).message}` });
      }
    }
    // Regenerate appearances only for the fields that were filled.
    if (touched.length) {
      const font = await doc.embedFont(StandardFonts.Helvetica);
      for (const f of touched) {
        try {
          (f as unknown as { defaultUpdateAppearances(f: LibFont): void }).defaultUpdateAppearances(font);
        } catch {
          /* keep the value even if the appearance cannot be rebuilt */
        }
      }
    }
  }

  await doc.flush();
  const result = writeIncremental(original, ctx, before);
  return { bytes: result.bytes, problems, changedObjects: result.changed };
}

export { PDFName, PDFStream, loadFont, StandardFonts };
