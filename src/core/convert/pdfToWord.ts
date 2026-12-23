// PDF to Word: rebuilds paragraphs from the positions, fonts and sizes of the
// text on each page, and places pictures where they sit between paragraphs.
// The result is an editable document, not a copy of the page's exact look.
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { buildDocx, type DocxParagraph, type DocxRun, type DocxSection } from "./docx";

export interface ConvertHooks {
  /** Encodes RGBA pixels; photos may go to JPEG. */
  encodeImage(rgba: Uint8ClampedArray, width: number, height: number): Promise<{ bytes: Uint8Array; ext: "png" | "jpeg" }>;
  /** Optional: the colour of the ink inside each box (viewport coordinates, scale 1). */
  sampleColors?(page: PDFPageProxy, boxes: Box[]): Promise<(string | null)[]>;
  /** Exact-look mode: renders a page to an image of the given scale. */
  renderPage?(page: PDFPageProxy, scale: number): Promise<{ bytes: Uint8Array; ext: "png" | "jpeg" }>;
  progress?(done: number, total: number): void;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ConvertResult {
  bytes: Uint8Array;
  pages: number;
  /** Pages that look scanned (a picture with no text). */
  scanned: number[];
  images: number;
}

interface Item {
  text: string;
  x: number; // left, viewport points
  base: number; // baseline, from the top
  w: number;
  size: number;
  font: string;
  bold: boolean;
  italic: boolean;
  color?: string;
}

interface Line {
  items: Item[];
  x0: number;
  x1: number;
  base: number;
  size: number;
}

const KNOWN: [RegExp, string][] = [
  [/^TimesNewRoman|^Times-|^Times$/i, "Times New Roman"],
  [/^Arial/i, "Arial"],
  [/^Helvetica/i, "Arial"],
  [/^CourierNew|^Courier/i, "Courier New"],
  [/^Calibri/i, "Calibri"],
  [/^Cambria/i, "Cambria"],
  [/^Georgia/i, "Georgia"],
  [/^Verdana/i, "Verdana"],
  [/^Tahoma/i, "Tahoma"],
  [/^Garamond/i, "Garamond"],
  [/^SegoeUI/i, "Segoe UI"],
  [/^Symbol/i, "Symbol"],
];

/** "ABCDEF+Calibri-BoldItalic" → { family: "Calibri", bold, italic }. */
export function parseFontName(raw: string, flags: { bold?: boolean; italic?: boolean } = {}) {
  const name = raw.replace(/^[A-Z]{6}\+/, "");
  const [fam, style = ""] = name.split(/[-,]/);
  const all = name.toLowerCase();
  const bold = !!flags.bold || /bold|black|heavy|semibold|demi/.test(all);
  const italic = !!flags.italic || /italic|oblique/.test(all);
  let family = fam.replace(/(MT|PS|PSMT|Std|Pro)$/g, "");
  const known = KNOWN.find(([re]) => re.test(fam));
  if (known) family = known[1];
  else family = family.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  void style;
  return { family: family || "Calibri", bold, italic };
}

const OPS = {
  save: 10,
  restore: 11,
  transform: 12,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
} as const;

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

interface PageImage {
  box: Box;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

async function imageObj(page: PDFPageProxy, id: string): Promise<{ width: number; height: number; data?: Uint8ClampedArray | Uint8Array; kind?: number; bitmap?: ImageBitmap } | null> {
  const store = id.startsWith("g_") ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    try {
      store.get(id, (o: unknown) => resolve(o as never));
    } catch {
      resolve(null);
    }
  });
}

function toRgba(o: { width: number; height: number; data?: Uint8ClampedArray | Uint8Array; kind?: number; bitmap?: ImageBitmap }): Uint8ClampedArray | null {
  if (o.bitmap && typeof OffscreenCanvas !== "undefined") {
    const c = new OffscreenCanvas(o.bitmap.width, o.bitmap.height);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(o.bitmap, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height).data;
  }
  if (!o.data) return null;
  const n = o.width * o.height;
  const out = new Uint8ClampedArray(n * 4);
  if (o.kind === 3) out.set(o.data.subarray(0, n * 4));
  else if (o.kind === 2) {
    for (let i = 0; i < n; i++) {
      out[i * 4] = o.data[i * 3];
      out[i * 4 + 1] = o.data[i * 3 + 1];
      out[i * 4 + 2] = o.data[i * 3 + 2];
      out[i * 4 + 3] = 255;
    }
  } else if (o.kind === 1) {
    const rowBytes = (o.width + 7) >> 3;
    for (let y = 0; y < o.height; y++)
      for (let x = 0; x < o.width; x++) {
        const v = (o.data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
        const i = (y * o.width + x) * 4;
        out[i] = out[i + 1] = out[i + 2] = v;
        out[i + 3] = 255;
      }
  } else return null;
  return out;
}

async function pageImages(page: PDFPageProxy, vt: M): Promise<PageImage[]> {
  const list = await page.getOperatorList();
  const out: PageImage[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, args as M);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = args[0] as M | null;
      if (m && m.length === 6) ctm = mul(ctm, m);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const obj = fn === OPS.paintImageXObject ? await imageObj(page, args[0] as string) : (args[0] as never);
      if (!obj) continue;
      // The image fills the unit square under the current transform.
      const full = mul(vt, ctm);
      const pts = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([u, v]) => [full[0] * u + full[2] * v + full[4], full[1] * u + full[3] * v + full[5]]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      if (box.w < 4 || box.h < 4) continue;
      const rgba = toRgba(obj);
      if (rgba) out.push({ box, rgba, width: obj.width, height: obj.height });
    }
  }
  return out;
}

async function pageItems(page: PDFPageProxy, vt: M): Promise<Item[]> {
  const tc = await page.getTextContent();
  const items: Item[] = [];
  for (const it of tc.items) {
    if (!("str" in it) || !it.str) continue;
    const [a, b, c, d, e, f] = mul(vt, it.transform as M);
    // Skip turned text (stamps, margin notes); it can't sit in a line.
    if (Math.abs(b) > Math.abs(a) * 0.2 || Math.abs(c) > Math.abs(d) * 0.2) continue;
    const size = Math.abs(d) || Math.hypot(c, d);
    if (size < 1) continue;
    let fontName = it.fontName;
    let flags: { bold?: boolean; italic?: boolean } = {};
    try {
      if (page.commonObjs.has(it.fontName)) {
        const fo = page.commonObjs.get(it.fontName) as { name?: string; bold?: boolean; italic?: boolean; black?: boolean };
        if (fo?.name) fontName = fo.name;
        flags = { bold: fo?.bold || fo?.black, italic: fo?.italic };
      }
    } catch {}
    const { family, bold, italic } = parseFontName(fontName, flags);
    const scaleX = Math.abs(a) / (Math.abs(it.transform[0]) || 1);
    items.push({ text: it.str, x: e, base: f, w: it.width * scaleX, size, font: family, bold, italic });
  }
  return items;
}

function groupLines(items: Item[]): Line[] {
  const sorted = [...items].sort((p, q) => p.base - q.base || p.x - q.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l.base - it.base) < Math.min(l.size, it.size) * 0.4 && !(it.x > l.x1 + it.size * 12));
    if (line) {
      line.items.push(it);
      line.x0 = Math.min(line.x0, it.x);
      line.x1 = Math.max(line.x1, it.x + it.w);
      line.size = Math.max(line.size, it.size);
    } else lines.push({ items: [it], x0: it.x, x1: it.x + it.w, base: it.base, size: it.size });
  }
  for (const l of lines) l.items.sort((p, q) => p.x - q.x);
  return lines.sort((p, q) => p.base - q.base || p.x0 - q.x0);
}

/** Text of a line as runs, with spaces and tabs put back from the gaps. */
function lineRuns(l: Line): DocxRun[] {
  const runs: DocxRun[] = [];
  let prevEnd = -Infinity;
  for (const it of l.items) {
    let text = it.text;
    const gap = it.x - prevEnd;
    if (prevEnd > -Infinity) {
      const prevText = runs[runs.length - 1]?.text ?? "";
      if (gap > it.size * 2.5) text = "\t" + text.trimStart();
      else if (gap > it.size * 0.18 && !/\s$/.test(prevText) && !/^\s/.test(text)) text = " " + text;
    }
    prevEnd = Math.max(prevEnd, it.x + it.w);
    const style = { font: it.font, size: round1(it.size), bold: it.bold || undefined, italic: it.italic || undefined, color: it.color };
    const last = runs[runs.length - 1];
    if (last && last.font === style.font && last.size === style.size && last.bold === style.bold && last.italic === style.italic && last.color === style.color) last.text += text;
    else runs.push({ text, ...style });
  }
  return runs;
}

const round1 = (n: number) => Math.round(n * 2) / 2;
const isBold = (l: Line) => l.items.every((i) => i.bold);

function joinRuns(into: DocxRun[], add: DocxRun[]) {
  const last = into[into.length - 1];
  const first = add[0];
  if (last && first) {
    if (/[a-z]-$/.test(last.text) && /^[a-z]/.test(first.text)) last.text = last.text.slice(0, -1);
    else if (!/\s$/.test(last.text)) first.text = " " + first.text;
  }
  for (const r of add) {
    const l = into[into.length - 1];
    if (l && l.font === r.font && l.size === r.size && l.bold === r.bold && l.italic === r.italic && l.color === r.color) l.text += r.text;
    else into.push({ ...r });
  }
}

function buildParagraphs(lines: Line[], left: number, right: number): (DocxParagraph & { top: number; bottom: number; lines: Line[] })[] {
  const width = Math.max(1, right - left);
  const paras: (DocxParagraph & { top: number; bottom: number; lines: Line[] })[] = [];
  let prev: Line | null = null;
  for (const l of lines) {
    const cur = paras[paras.length - 1];
    let join = false;
    if (prev && cur) {
      const gap = l.base - prev.base;
      const sameSize = Math.abs(l.size - prev.size) < prev.size * 0.12;
      const normalGap = gap > 0 && gap < prev.size * 1.75;
      const prevFull = prev.x1 > right - width * 0.15;
      const sameLeft = Math.abs(l.x0 - cur.lines[cur.lines.length > 1 ? 1 : 0].x0) < prev.size * 1.2 || (cur.lines.length === 1 && l.x0 < prev.x0 && prev.x0 - l.x0 < prev.size * 4);
      const noTabs = !prev.items.some((i, k) => k > 0 && i.x - (prev!.items[k - 1].x + prev!.items[k - 1].w) > i.size * 2.5);
      join = sameSize && normalGap && prevFull && sameLeft && isBold(l) === isBold(prev) && noTabs;
    }
    if (join && cur) {
      joinRuns(cur.runs, lineRuns(l));
      cur.lines.push(l);
      cur.bottom = l.base;
    } else {
      const spaceBefore = prev ? Math.max(0, l.base - prev.base - l.size * 1.2) : 0;
      paras.push({ kind: "p", runs: lineRuns(l), lines: [l], top: l.base - l.size, bottom: l.base, spaceBefore: Math.min(spaceBefore, 72) });
    }
    prev = l;
  }
  for (const p of paras) {
    const minX = Math.min(...p.lines.map((l) => l.x0));
    const maxX = Math.max(...p.lines.map((l) => l.x1));
    p.indentLeft = Math.max(0, minX - left);
    if (p.lines.length > 1) {
      p.indentFirst = p.lines[0].x0 - minX;
      const gaps = p.lines.slice(1).map((l, i) => l.base - p.lines[i].base);
      p.lineAtLeast = Math.max(...gaps) * 0.92;
      const allFull = p.lines.slice(0, -1).every((l) => l.x1 > right - width * 0.04);
      if (allFull && p.lines.length > 2) p.align = "both";
    } else {
      const mid = (minX + maxX) / 2;
      const centre = (left + right) / 2;
      if (minX - left > width * 0.08 && Math.abs(mid - centre) < width * 0.04) {
        p.align = "center";
        p.indentLeft = 0;
      } else if (minX - left > width * 0.3 && right - maxX < width * 0.03) {
        p.align = "right";
        p.indentLeft = 0;
      }
    }
  }
  return paras;
}

/** Converts a PDF opened with pdf.js into a .docx. */
export async function pdfToDocx(doc: PDFDocumentProxy, hooks: ConvertHooks, mode: "editable" | "exact" = "editable", title?: string): Promise<ConvertResult> {
  const sections: DocxSection[] = [];
  const scanned: number[] = [];
  let images = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    hooks.progress?.(p - 1, doc.numPages);
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const vt = vp.transform as M;
    if (mode === "exact") {
      if (!hooks.renderPage) throw new Error("Exact look needs a page renderer.");
      const img = await hooks.renderPage(page, 2);
      sections.push({ width: vp.width, height: vp.height, margins: { top: 0, right: 0, bottom: 0, left: 0 }, blocks: [{ kind: "img", bytes: img.bytes, ext: img.ext, width: vp.width - 1, height: vp.height - 1 }] });
      images++;
      page.cleanup();
      continue;
    }
    // The operator list loads the fonts, so read it before the text to learn their names.
    const pics = await pageImages(page, vt);
    const items = await pageItems(page, vt);
    if (hooks.sampleColors && items.length) {
      const colors = await hooks.sampleColors(
        page,
        items.map((i) => ({ x: i.x, y: i.base - i.size * 0.75, w: Math.max(1, i.w), h: i.size * 0.8 })),
      );
      colors.forEach((c, k) => {
        if (c) items[k].color = c;
      });
    }
    const textChars = items.reduce((n, i) => n + i.text.trim().length, 0);
    if (textChars < 20 && pics.some((im) => im.box.w * im.box.h > vp.width * vp.height * 0.6)) scanned.push(p);

    const lines = groupLines(items);
    const xs = [...lines.map((l) => l.x0), ...pics.map((i) => i.box.x)];
    const xe = [...lines.map((l) => l.x1), ...pics.map((i) => i.box.x + i.box.w)];
    const ys = [...lines.map((l) => l.base - l.size), ...pics.map((i) => i.box.y)];
    const ye = [...lines.map((l) => l.base + l.size * 0.3), ...pics.map((i) => i.box.y + i.box.h)];
    const clamp = (v: number, max: number) => Math.max(18, Math.min(max, v));
    const left = clamp(xs.length ? Math.min(...xs) : 72, vp.width / 3);
    const right = Math.max(left + 36, xe.length ? Math.max(...xe) : vp.width - 72);
    const margins = {
      left,
      right: clamp(vp.width - right, vp.width / 3),
      top: clamp(ys.length ? Math.min(...ys) : 72, vp.height / 3),
      bottom: clamp(vp.height - (ye.length ? Math.max(...ye) : vp.height - 72) - 4, vp.height / 3),
    };
    const paras = buildParagraphs(lines, left, right);
    // Text flows from the top margin, spaced as on the page.
    let lastBottom = margins.top;
    for (const p of paras) {
      p.spaceBefore = p === paras[0] ? Math.max(0, p.top - margins.top) : Math.min(144, Math.max(0, p.top - lastBottom - p.runs.reduce((m, r) => Math.max(m, r.size ?? 11), 0) * 0.25));
      lastBottom = p.bottom + 0.25 * (p.runs[0]?.size ?? 11);
    }
    const clean: DocxParagraph[] = paras.map(({ kind, runs, align, indentLeft, indentFirst, spaceBefore, lineAtLeast }) => ({ kind, runs, align, indentLeft, indentFirst, spaceBefore, lineAtLeast }));
    if (!clean.length && pics.length) clean.push({ kind: "p", runs: [] });
    // Pictures keep their exact place on the page; text wraps around them.
    for (const im of pics) {
      const enc = await hooks.encodeImage(im.rgba, im.width, im.height);
      let host = paras.findIndex((p) => p.bottom >= im.box.y);
      if (host < 0) host = clean.length - 1;
      (clean[host].anchors ??= []).push({ bytes: enc.bytes, ext: enc.ext, x: im.box.x, y: im.box.y, width: im.box.w, height: im.box.h });
      images++;
    }
    sections.push({ width: vp.width, height: vp.height, margins, blocks: clean });
    page.cleanup();
  }
  hooks.progress?.(doc.numPages, doc.numPages);
  return { bytes: buildDocx(sections, { title }), pages: doc.numPages, scanned, images };
}
