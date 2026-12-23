// Split PDF, Images to PDF, and Page numbers & watermark.
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { snapshot, writeIncremental } from "@/core/pdf/incremental";

// ---- Split -------------------------------------------------------------------

export class RangeError_ extends Error {}

/** Parses "1-3, 5, 8-" into 0-based page groups. Each comma-separated part is one file. */
export function parseRanges(text: string, pageCount: number): number[][] {
  const groups: number[][] = [];
  for (const raw of text.split(/[,;]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(\d+)?\s*(?:-|–|to)\s*(\d+)?$/i) ?? part.match(/^(\d+)$/);
    if (!m) throw new RangeError_(`"${part}" isn't a page or a range like 2-5.`);
    let a: number, b: number;
    if (m.length === 2) a = b = Number(m[1]);
    else {
      a = m[1] ? Number(m[1]) : 1;
      b = m[2] ? Number(m[2]) : pageCount;
    }
    if (a < 1 || b < 1 || a > pageCount || b > pageCount) throw new RangeError_(`"${part}" is outside this PDF, which has ${pageCount} page${pageCount === 1 ? "" : "s"}.`);
    const g: number[] = [];
    if (a <= b) for (let i = a; i <= b; i++) g.push(i - 1);
    else for (let i = a; i >= b; i--) g.push(i - 1);
    groups.push(g);
  }
  if (!groups.length) throw new RangeError_("Type at least one page or range.");
  return groups;
}

/** Groups of `size` pages: [0..size-1], [size..], … */
export function everyN(pageCount: number, size: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < pageCount; i += size) out.push(Array.from({ length: Math.min(size, pageCount - i) }, (_, k) => i + k));
  return out;
}

export function groupLabel(g: number[]) {
  if (g.length === 1) return `page-${g[0] + 1}`;
  const sorted = g.every((p, i) => i === 0 || p === g[i - 1] + 1);
  return sorted ? `pages-${g[0] + 1}-${g[g.length - 1] + 1}` : `pages-${g.map((p) => p + 1).join("_")}`.slice(0, 60);
}

// ---- Images to PDF -------------------------------------------------------------

export interface ImageInput {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png";
}

export type PageSize = "fit" | "a4" | "letter";
const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;

export async function imagesToPdf(images: ImageInput[], opts: { pageSize: PageSize; margin: number; landscapeAuto: boolean; title?: string }): Promise<Uint8Array> {
  if (!images.length) throw new Error("Add at least one picture.");
  const doc = await PDFDocument.create();
  doc.setProducer("Pick Docs");
  doc.setCreator("Pick Docs");
  if (opts.title) doc.setTitle(opts.title);
  for (const im of images) {
    const img = im.mime === "image/png" ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes);
    if (opts.pageSize === "fit") {
      // One image pixel = one point at 96 ppi, so pages have a sensible size.
      const w = (img.width * 72) / 96 + opts.margin * 2;
      const h = (img.height * 72) / 96 + opts.margin * 2;
      const page = doc.addPage([w, h]);
      page.drawImage(img, { x: opts.margin, y: opts.margin, width: w - opts.margin * 2, height: h - opts.margin * 2 });
      continue;
    }
    let [pw, ph]: number[] = [...SIZES[opts.pageSize]];
    if (opts.landscapeAuto && img.width > img.height) [pw, ph] = [ph, pw];
    const page = doc.addPage([pw, ph]);
    const bw = pw - opts.margin * 2;
    const bh = ph - opts.margin * 2;
    const s = Math.min(bw / img.width, bh / img.height);
    const w = img.width * s;
    const h = img.height * s;
    page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return doc.save({ useObjectStreams: true });
}

// ---- Page numbers & watermark ---------------------------------------------------

export type NumberPosition = "bottom-center" | "bottom-right" | "bottom-left" | "top-center" | "top-right" | "top-left";

export interface StampOptions {
  pageNumbers?: {
    position: NumberPosition;
    format: "n" | "n-of-total" | "page-n";
    start: number;
    fontSize: number;
    skipFirst: boolean;
  };
  watermark?: {
    text: string;
    fontSize: number;
    opacity: number;
    angle: number;
    color: [number, number, number];
  };
}

export class StampError extends Error {}

function checkEncodable(font: PDFFont, text: string, what: string) {
  try {
    font.encodeText(text);
  } catch {
    throw new StampError(`The ${what} has characters the built-in Helvetica font can't show. Use Latin letters, numbers and common symbols.`);
  }
}

/** The page's visible box and a mapper from "as you see it" coordinates to PDF space, honouring /Rotate. */
export function viewOf(page: PDFPage) {
  const box = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const vw = rot === 90 || rot === 270 ? box.height : box.width;
  const vh = rot === 90 || rot === 270 ? box.width : box.height;
  const map = (x: number, y: number): [number, number] => {
    switch (rot) {
      // The viewer turns the page clockwise by /Rotate; undo that here.
      case 90:
        return [box.x + box.width - y, box.y + x];
      case 180:
        return [box.x + box.width - x, box.y + box.height - y];
      case 270:
        return [box.x + y, box.y + box.height - x];
      default:
        return [box.x + x, box.y + y];
    }
  };
  return { vw, vh, rot, map };
}

/**
 * Adds page numbers and/or a watermark on top of each page. Written as an
 * incremental update: the original file stays byte-for-byte at the start and
 * the existing page content is not rewritten, only drawn over.
 */
export async function stampPdf(bytes: Uint8Array, opts: StampOptions): Promise<Uint8Array> {
  if (!opts.pageNumbers && !opts.watermark?.text) throw new StampError("Choose page numbers, a watermark, or both.");
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const before = snapshot(doc.context, bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = opts.watermark ? await doc.embedFont(StandardFonts.HelveticaBold) : undefined;
  if (opts.watermark?.text) checkEncodable(bold!, opts.watermark.text, "watermark");
  const pages = doc.getPages();
  const total = pages.length;

  pages.forEach((page, i) => {
    const { vw, vh, rot, map } = viewOf(page);
    if (opts.watermark?.text && bold) {
      const w = opts.watermark;
      const tw = bold.widthOfTextAtSize(w.text, w.fontSize);
      const a = (w.angle * Math.PI) / 180;
      // Centre the rotated text on the page.
      const cx = vw / 2 - (Math.cos(a) * tw) / 2 + (Math.sin(a) * w.fontSize * 0.35);
      const cy = vh / 2 - (Math.sin(a) * tw) / 2 - (Math.cos(a) * w.fontSize * 0.35);
      const [x, y] = map(cx, cy);
      page.drawText(w.text, { x, y, size: w.fontSize, font: bold, color: rgb(...w.color), opacity: w.opacity, rotate: degrees(w.angle + rot) });
    }
    if (opts.pageNumbers && !(opts.pageNumbers.skipFirst && i === 0)) {
      const p = opts.pageNumbers;
      const n = p.start + i - (p.skipFirst ? 1 : 0);
      const label = p.format === "n" ? `${n}` : p.format === "page-n" ? `Page ${n}` : `${n} of ${total - (p.skipFirst ? 1 : 0) + p.start - 1}`;
      const tw = font.widthOfTextAtSize(label, p.fontSize);
      const margin = 28;
      const [vert, horiz] = p.position.split("-") as ["top" | "bottom", "left" | "center" | "right"];
      const vx = horiz === "left" ? margin : horiz === "right" ? vw - margin - tw : (vw - tw) / 2;
      const vy = vert === "bottom" ? margin : vh - margin - p.fontSize;
      const [x, y] = map(vx, vy);
      page.drawText(label, { x, y, size: p.fontSize, font, color: rgb(0.2, 0.2, 0.2), rotate: degrees(rot) });
    }
  });
  return writeIncremental(bytes, doc.context, before).bytes;
}
