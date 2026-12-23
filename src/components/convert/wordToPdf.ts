// Word to PDF in the browser. docx-preview lays the document out as HTML with
// Pick Docs' own open-source fonts (metric matches for Calibri, Cambria, Arial,
// Times New Roman, Courier New and Georgia); each word, line, picture and
// shading is then copied into a PDF with pdf-lib at the exact spot the browser
// put it. Text stays real, selectable text.
import { PDFDocument, rgb, type PDFImage, type PDFPage } from "pdf-lib";
import { browserFontLoader, FontLibrary, FontSet, MissingCharacters } from "@/core/fonts";

const PX = 0.75; // CSS px to PDF points

// Word font → bundled look-alike (same widths for the first five).
const MAP: [RegExp, string][] = [
  [/calibri|aptos|carlito|segoe|candara|corbel/i, "carlito"],
  [/cambria|caladea|constantia/i, "caladea"],
  [/arial|helvetica|arimo|liberation sans|verdana|tahoma|trebuchet|roboto|open sans|lato|inter|sans/i, "arimo"],
  [/times|tinos|liberation serif|book antiqua|palatino|garamond|serif/i, "tinos"],
  [/courier|cousine|consolas|mono|lucida console/i, "cousine"],
  [/georgia|gelasio/i, "gelasio"],
];
const KEYS = ["carlito", "caladea", "arimo", "tinos", "cousine", "gelasio"];
const STYLES = [
  ["regular", "normal", "400"],
  ["bold", "normal", "700"],
  ["italic", "italic", "400"],
  ["bolditalic", "italic", "700"],
] as const;

let facesLoaded: Promise<void> | null = null;
function loadFaces() {
  if (!facesLoaded) {
    const jobs: Promise<unknown>[] = [];
    for (const key of KEYS)
      for (const [file, style, weight] of STYLES) {
        const f = new FontFace(`PDX ${key}`, `url(/vendor/fonts/${key}-${file}.ttf)`, { style, weight });
        jobs.push(f.load().then(() => document.fonts.add(f)));
      }
    for (const [name, key] of [
      ["PDX tamil", "noto-sans-tamil"],
      ["PDX deva", "noto-sans-devanagari"],
    ])
      for (const [file, weight] of [
        ["regular", "400"],
        ["bold", "700"],
      ]) {
        const f = new FontFace(name, `url(/vendor/fonts/${key}-${file}.ttf)`, { weight });
        jobs.push(f.load().then(() => document.fonts.add(f)));
      }
    facesLoaded = Promise.all(jobs).then(() => undefined);
  }
  return facesLoaded;
}

const mapFamily = (css: string) => {
  const first = css.split(",")[0].replace(/["']/g, "").trim();
  if (first.startsWith("PDX ")) return first.slice(4);
  return (MAP.find(([re]) => re.test(css)) ?? [null, "carlito"])[1];
};

function parseColor(c: string): [number, number, number, number] | null {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return null;
  const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  const a = p.length > 3 ? p[3] : 1;
  if (a === 0) return null;
  return [p[0] / 255, p[1] / 255, p[2] / 255, a];
}

// ---- list numbers ---------------------------------------------------------------

const roman = (n: number) => {
  const t: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let s = "";
  for (const [v, r] of t)
    while (n >= v) {
      s += r;
      n -= v;
    }
  return s;
};
const alpha = (n: number) => {
  let s = "";
  while (n > 0) {
    n--;
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return s;
};
function fmt(n: number, style: string) {
  switch (style.trim()) {
    case "lower-alpha":
    case "lower-latin":
      return alpha(n);
    case "upper-alpha":
    case "upper-latin":
      return alpha(n).toUpperCase();
    case "lower-roman":
      return roman(n);
    case "upper-roman":
      return roman(n).toUpperCase();
    case "decimal-leading-zero":
      return String(n).padStart(2, "0");
    case "disc":
      return "•";
    case "none":
      return "";
    default:
      return String(n);
  }
}
const PUA: Record<string, string> = { "\uf0b7": "•", "\uf0a7": "▪", "\uf076": "❖", "\uf0d8": "➢", "\uf0fc": "✓", "\uf06f": "o", "\uf0a8": "□", "\uf0e0": "➔" };

function pairs(v: string, dflt: number): [string, number][] {
  if (!v || v === "none") return [];
  const out: [string, number][] = [];
  const t = v.trim().split(/\s+/);
  for (let i = 0; i < t.length; i++) {
    const n = Number(t[i + 1]);
    if (t[i + 1] !== undefined && !Number.isNaN(n)) {
      out.push([t[i], n]);
      i++;
    } else out.push([t[i], dflt]);
  }
  return out;
}

/** Replaces CSS-counter list numbers with real text, so they can be measured and copied. */
function materialiseMarkers(root: HTMLElement) {
  const values = new Map<string, number>();
  const all = [root, ...root.querySelectorAll<HTMLElement>("*")];
  for (const el of all) {
    const cs = getComputedStyle(el);
    for (const [k, v] of pairs(cs.counterReset, 0)) values.set(k, v);
    for (const [k, v] of pairs(cs.counterSet, 0)) values.set(k, v);
    for (const [k, v] of pairs(cs.counterIncrement, 1)) values.set(k, (values.get(k) ?? 0) + v);
    if (el.tagName !== "P") continue;
    const b = getComputedStyle(el, "::before");
    for (const [k, v] of pairs(b.counterIncrement, 1)) values.set(k, (values.get(k) ?? 0) + v);
    if (!b.content || b.content === "none" || b.content === "normal") continue;
    let text = "";
    const re = /"((?:[^"\\]|\\.)*)"|counter\(\s*([\w-]+)\s*(?:,\s*([\w-]+))?\s*\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b.content))) {
      if (m[1] !== undefined) text += m[1].replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, "$1");
      else text += fmt(values.get(m[2]) ?? 0, m[3] ?? "decimal");
    }
    text = [...text].map((c) => PUA[c] ?? c).join("");
    if (!text.trim()) continue;
    const span = document.createElement("span");
    span.textContent = text.replace(/\t/g, "\u00a0\u00a0\u00a0 ");
    span.setAttribute("data-pd-marker", "");
    for (const prop of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "color"] as const) span.style[prop] = b[prop];
    span.style.display = "inline-block";
    span.style.minWidth = b.width !== "auto" ? b.width : "";
    el.classList.add("pd-nomarker");
    el.insertBefore(span, el.firstChild);
  }
}

// ---- drawing ------------------------------------------------------------------

interface Win {
  top: number; // CSS px in page coordinates (relative to the section's top)
  bottom: number;
  shift: number; // add to y to get the y on the PDF page (CSS px)
}

interface Ctx {
  doc: PDFDocument;
  lib: FontLibrary;
  sets: Map<string, FontSet>;
  images: Map<string, Promise<PDFImage | null>>;
  missing: Set<string>;
}

function fontSetFor(ctx: Ctx, cs: CSSStyleDeclaration) {
  const key = mapFamily(cs.fontFamily);
  const bold = Number(cs.fontWeight) >= 600 || cs.fontWeight === "bold";
  const italic = cs.fontStyle === "italic" || cs.fontStyle === "oblique";
  const file = `${key}-${bold ? (italic ? "bolditalic" : "bold") : italic ? "italic" : "regular"}.ttf`;
  let s = ctx.sets.get(file);
  if (!s) {
    s = new FontSet(ctx.doc, browserFontLoader, { file }, bold, ctx.lib);
    ctx.sets.set(file, s);
  }
  return s;
}

async function imageFor(ctx: Ctx, img: HTMLImageElement): Promise<PDFImage | null> {
  const src = img.currentSrc || img.src;
  let p = ctx.images.get(src);
  if (!p) {
    p = (async () => {
      try {
        const blob = await (await fetch(src)).blob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (blob.type === "image/png" || (bytes[0] === 0x89 && bytes[1] === 0x50)) return await ctx.doc.embedPng(bytes);
        if (blob.type === "image/jpeg" || (bytes[0] === 0xff && bytes[1] === 0xd8)) return await ctx.doc.embedJpg(bytes);
        // Other formats: let the browser draw it, then keep it as PNG.
        if (!img.naturalWidth) return null;
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext("2d")!.drawImage(img, 0, 0);
        const png = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
        return png ? await ctx.doc.embedPng(new Uint8Array(await png.arrayBuffer())) : null;
      } catch {
        return null;
      }
    })();
    ctx.images.set(src, p);
  }
  return p;
}

interface Pieces {
  boxes: { el: HTMLElement; r: DOMRect; cs: CSSStyleDeclaration }[];
  texts: { parent: HTMLElement; words: { text: string; r: DOMRect }[] }[];
  imgs: { el: HTMLImageElement; r: DOMRect }[];
}

function collect(root: Element, skip: (el: Element) => boolean): Pieces {
  const out: Pieces = { boxes: [], texts: [], imgs: [] };
  const walk = (el: Element) => {
    if (skip(el)) return;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    if (el instanceof HTMLImageElement) {
      out.imgs.push({ el, r: el.getBoundingClientRect() });
      return;
    }
    if (el instanceof HTMLElement) out.boxes.push({ el, r: el.getBoundingClientRect(), cs });
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        // Measure now, in the same moment as the boxes, so everything lines up.
        if ((n.textContent ?? "").trim() && n.parentElement) out.texts.push({ parent: n.parentElement, words: words(n as Text) });
      } else if (n.nodeType === Node.ELEMENT_NODE) walk(n as Element);
    }
  };
  walk(root);
  return out;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Word rects of a text node: [text, rect] for each word, split where lines wrap. */
function words(t: Text): { text: string; r: DOMRect }[] {
  const s = t.data;
  const out: { text: string; r: DOMRect }[] = [];
  const range = document.createRange();
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    range.setStart(t, m.index);
    range.setEnd(t, m.index + m[0].length);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    // Shaped scripts (Hindi, Tamil) can give several boxes for one word on one
    // line; keep the word whole so its letters are still shaped together.
    const oneLine = rects.every((r) => Math.abs(r.top - rects[0].top) < rects[0].height * 0.5);
    if (oneLine) {
      const left = Math.min(...rects.map((r) => r.left));
      const right = Math.max(...rects.map((r) => r.right));
      const top = Math.min(...rects.map((r) => r.top));
      const bottom = Math.max(...rects.map((r) => r.bottom));
      out.push({ text: m[0], r: new DOMRect(left, top, right - left, bottom - top) });
    } else {
      // A word split over two lines (rare): place it by letter clusters.
      let i = 0;
      for (const { segment } of graphemes.segment(m[0])) {
        range.setStart(t, m.index + i);
        range.setEnd(t, m.index + i + segment.length);
        const cr = range.getClientRects()[0];
        if (cr) out.push({ text: segment, r: cr });
        i += segment.length;
      }
    }
  }
  range.detach();
  return out;
}

async function drawPieces(ctx: Ctx, page: PDFPage, p: Pieces, origin: { x: number; y: number }, win: Win, pageH: number) {
  const X = (x: number) => (x - origin.x) * PX;
  const Y = (y: number) => pageH - (y - origin.y + win.shift) * PX; // PDF y of a CSS y
  const inWin = (top: number, bottom: number) => bottom > origin.y + win.top + 0.5 && top < origin.y + win.bottom - 0.5;
  const clipV = (top: number, bottom: number) => [Math.max(top, origin.y + win.top), Math.min(bottom, origin.y + win.bottom)];

  // Shading and borders first, then pictures, then text on top.
  for (const { r, cs } of p.boxes) {
    if (!inWin(r.top, r.bottom) || r.width < 0.5) continue;
    const [t, b] = clipV(r.top, r.bottom);
    const bg = parseColor(cs.backgroundColor);
    if (bg && r.height > 0.5) page.drawRectangle({ x: X(r.left), y: Y(b), width: r.width * PX, height: (b - t) * PX, color: rgb(bg[0], bg[1], bg[2]), opacity: bg[3] });
    const sides = [
      ["Top", r.left, r.top, r.right, r.top],
      ["Bottom", r.left, r.bottom, r.right, r.bottom],
      ["Left", r.left, t, r.left, b],
      ["Right", r.right, t, r.right, b],
    ] as const;
    for (const [side, x0, y0, x1, y1] of sides) {
      const w = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
      const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
      const col = parseColor(cs.getPropertyValue(`border-${side.toLowerCase()}-color`));
      if (!w || style === "none" || style === "hidden" || !col) continue;
      if ((side === "Top" || side === "Bottom") && !inWin(y0 - w, y0 + w)) continue;
      const off = side === "Top" || side === "Left" ? w / 2 : -w / 2;
      const horiz = side === "Top" || side === "Bottom";
      page.drawLine({
        start: { x: X(horiz ? x0 : x0 + off), y: Y(horiz ? y0 + off : y0) },
        end: { x: X(horiz ? x1 : x1 + off), y: Y(horiz ? y1 + off : y1) },
        thickness: Math.max(0.25, w * PX),
        color: rgb(col[0], col[1], col[2]),
        dashArray: style === "dashed" ? [w * 3 * PX, w * 2 * PX] : style === "dotted" ? [w * PX, w * PX] : undefined,
      });
    }
  }

  for (const { el, r } of p.imgs) {
    if (!inWin(r.top, r.bottom) || r.width < 1 || r.height < 1) continue;
    const im = await imageFor(ctx, el);
    if (im) page.drawImage(im, { x: X(r.left), y: Y(r.bottom), width: r.width * PX, height: r.height * PX });
  }

  for (const t of p.texts) {
    const cs = getComputedStyle(t.parent);
    const col = parseColor(cs.color) ?? [0, 0, 0, 1];
    const sizePx = parseFloat(cs.fontSize);
    const set = fontSetFor(ctx, cs);
    const { descent } = await set.metrics();
    const decoration = cs.textDecorationLine;
    for (const w of t.words) {
      const mid = (w.r.top + w.r.bottom) / 2;
      if (mid < origin.y + win.top || mid >= origin.y + win.bottom) continue;
      const baseline = w.r.bottom - descent * sizePx;
      let runs;
      try {
        runs = await set.runs(w.text);
      } catch (err) {
        if (err instanceof MissingCharacters) {
          err.chars.forEach((c) => ctx.missing.add(c));
          const kept = [...w.text].filter((c) => !err.chars.includes(c)).join("");
          if (!kept) continue;
          runs = await set.runs(kept);
        } else throw err;
      }
      let x = X(w.r.left);
      const size = sizePx * PX;
      // Space mixed-script runs to fill the same width as on screen.
      const natural = runs.reduce((s, rr) => s + rr.font.widthOfTextAtSize(rr.text, size), 0);
      const scale = natural > 0 ? (w.r.width * PX) / natural : 1;
      for (const run of runs) {
        page.drawText(run.text, { x, y: Y(baseline), size, font: run.font, color: rgb(col[0], col[1], col[2]), opacity: col[3] < 1 ? col[3] : undefined });
        x += run.font.widthOfTextAtSize(run.text, size) * (Math.abs(scale - 1) < 0.25 ? scale : 1);
      }
      if (decoration.includes("underline") || decoration.includes("line-through")) {
        const yLine = decoration.includes("underline") ? baseline + sizePx * 0.12 : baseline - sizePx * 0.28;
        page.drawLine({ start: { x: X(w.r.left), y: Y(yLine) }, end: { x: X(w.r.right), y: Y(yLine) }, thickness: Math.max(0.4, size * 0.06), color: rgb(col[0], col[1], col[2]) });
      }
    }
  }
}

/** Vertical spans that a page break must not cut through (lines of text, pictures). */
function atoms(p: Pieces): [number, number][] {
  const out: [number, number][] = [];
  for (const t of p.texts) for (const w of t.words) out.push([w.r.top, w.r.bottom]);
  for (const { r } of p.imgs) out.push([r.top, r.bottom]);
  return out.sort((a, b) => a[0] - b[0]);
}

function cutAt(spans: [number, number][], from: number, limit: number) {
  let y = limit;
  for (let guard = 0; guard < 500; guard++) {
    const hit = spans.find(([t, b]) => t < y - 0.5 && b > y + 0.5);
    if (!hit) break;
    y = hit[0];
  }
  return y - from < (limit - from) * 0.2 ? limit : y;
}

export interface WordToPdfResult {
  bytes: Uint8Array;
  pages: number;
  missing: string[];
}

export async function wordToPdf(file: Blob, progress?: (v: number, label: string) => void, opts: { showLayout?: boolean } = {}): Promise<WordToPdfResult> {
  // Laid out in a box of its own on <body>, away from any animated parent, so
  // nothing moves while it is measured.
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = opts.showLayout ? "position:relative;background:#ddd;padding:16px" : "position:fixed;left:-30000px;top:0;pointer-events:none";
  document.body.appendChild(host);
  try {
    return await convert(file, host, progress);
  } finally {
    if (!opts.showLayout) host.remove();
  }
}

async function convert(file: Blob, host: HTMLElement, progress?: (v: number, label: string) => void): Promise<WordToPdfResult> {
  progress?.(0.05, "Loading fonts");
  await loadFaces();
  const { renderAsync } = await import("docx-preview");
  progress?.(0.15, "Laying out the document");
  host.innerHTML = "";
  const style = document.createElement("style");
  style.textContent = `.pd-nomarker::before{content:none!important}`;
  host.appendChild(style);
  const body = document.createElement("div");
  host.appendChild(body);
  await renderAsync(file, body, undefined, {
    inWrapper: false,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderComments: false,
    renderChanges: false,
    useBase64URL: true,
    experimental: true,
    className: "pdx",
  });
  // Use the bundled look-alike fonts for layout, so the PDF matches it exactly.
  for (const el of body.querySelectorAll<HTMLElement>("*")) {
    const fam = getComputedStyle(el).fontFamily;
    el.style.fontFamily = `"PDX ${mapFamily(fam)}", "PDX tamil", "PDX deva"`;
  }
  materialiseMarkers(body);
  host.dataset.markers = String(body.querySelectorAll("[data-pd-marker]").length);
  await document.fonts.ready;
  await Promise.all([...body.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((r) => ((i.onload = r), (i.onerror = r))))));

  const doc = await PDFDocument.create();
  doc.setProducer("Pick Docs");
  doc.setCreator("Pick Docs");
  const ctx: Ctx = { doc, lib: new FontLibrary(doc, browserFontLoader), sets: new Map(), images: new Map(), missing: new Set() };

  const sections = [...body.querySelectorAll<HTMLElement>("section.pdx")];
  if (!sections.length) throw new Error("This file has no pages to convert.");
  for (let si = 0; si < sections.length; si++) {
    progress?.(0.2 + (si / sections.length) * 0.7, `Page ${si + 1}`);
    const sec = sections[si];
    const r = sec.getBoundingClientRect();
    const cs = getComputedStyle(sec);
    const pageWpx = r.width;
    const pageHpx = parseFloat(cs.minHeight) || r.height;
    const padTop = parseFloat(cs.paddingTop) || 0;
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    const headers = [...sec.querySelectorAll(":scope > header")];
    const footers = [...sec.querySelectorAll(":scope > footer")];
    const isHF = (el: Element) => headers.includes(el) || footers.includes(el);
    const content = collect(sec, isHF);
    const hf = headers.map((h) => collect(h, () => false));
    const ff = footers.map((f) => ({ p: collect(f, () => false), fromBottom: r.bottom - f.getBoundingClientRect().top }));
    const origin = { x: r.left, y: r.top };
    const pageH = pageHpx * PX;
    const pageW = pageWpx * PX;

    // One PDF page, or several if the content runs past the page (no saved page breaks).
    const usable = pageHpx - padTop - padBottom;
    const windows: Win[] = [];
    if (r.height <= pageHpx * 1.01) windows.push({ top: 0, bottom: pageHpx, shift: 0 });
    else {
      const spans = atoms(content);
      let start = padTop;
      let first = true;
      while (start < r.height - padBottom - 1) {
        const end = cutAt(spans.map(([t, b]) => [t - r.top, b - r.top]), start, start + usable);
        windows.push({ top: first ? 0 : start, bottom: end, shift: padTop - start });
        if (end <= start + 1) break;
        start = end;
        first = false;
      }
      windows[0].shift = 0;
    }
    for (const win of windows) {
      const page = doc.addPage([pageW, pageH]);
      await drawPieces(ctx, page, content, origin, win, pageH);
      for (const h of hf) await drawPieces(ctx, page, h, origin, { top: 0, bottom: pageHpx, shift: 0 }, pageH);
      for (const f of ff) {
        // Keep the footer the same distance from the bottom of every page.
        const fr = { x: origin.x, y: r.bottom - pageHpx };
        await drawPieces(ctx, page, f.p, fr, { top: 0, bottom: pageHpx, shift: 0 }, pageH);
      }
    }
  }
  progress?.(0.92, "Writing the PDF");
  await ctx.lib.finish();
  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, pages: doc.getPageCount(), missing: [...ctx.missing] };
}
