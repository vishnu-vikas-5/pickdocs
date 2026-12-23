import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { degrees, PDFDocument, StandardFonts } from "pdf-lib";
import { everyN, groupLabel, imagesToPdf, parseRanges, stampPdf, StampError } from "@/core/pdftools";
import { mergePdfs } from "@/core/merge";
import { nodeQpdf } from "./helpers/qpdf-node";
import { renderPages, type Rendered } from "./helpers/render";
import { textDocument } from "./helpers/fixtures";

function inkIn(r: Rendered, x0: number, y0: number, x1: number, y1: number) {
  let n = 0;
  for (let y = Math.floor(y0 * r.height); y < Math.floor(y1 * r.height); y++)
    for (let x = Math.floor(x0 * r.width); x < Math.floor(x1 * r.width); x++) {
      const i = (y * r.width + x) * 4;
      if (r.data[i] < 160) n++;
    }
  return n;
}

async function blankPages(rotations: number[]) {
  const doc = await PDFDocument.create();
  for (const r of rotations) {
    const p = doc.addPage([400, 600]);
    p.setRotation(degrees(r));
  }
  return doc.save();
}

describe("split ranges", () => {
  it("parses pages and ranges into groups", () => {
    expect(parseRanges("1-3, 5, 8-", 9)).toEqual([[0, 1, 2], [4], [7, 8]]);
    expect(parseRanges("-2; 4 to 3", 5)).toEqual([[0, 1], [3, 2]]);
    expect(() => parseRanges("2-12", 5)).toThrow(/outside/);
    expect(() => parseRanges("abc", 5)).toThrow(/isn't a page/);
    expect(everyN(5, 2)).toEqual([[0, 1], [2, 3], [4]]);
    expect(groupLabel([2, 3, 4])).toBe("pages-3-5");
  });

  it("splits a PDF into separate files with the right pages", async () => {
    const input = await textDocument();
    const q = await nodeQpdf();
    const parts = [[0], [1]].map((g) => mergePdfs(q, [{ name: "a.pdf", data: input }], g.map((page) => ({ file: 0, page, rotate: 0 as const }))));
    for (const [i, bytes] of parts.entries()) {
      const d = await PDFDocument.load(bytes);
      expect(d.getPageCount()).toBe(1);
      const orig = await PDFDocument.load(input);
      expect(d.getPage(0).getSize()).toEqual(orig.getPage(i).getSize());
    }
  });
});

describe("images to PDF", () => {
  it("puts each picture on its own page, fitted and centred", async () => {
    const c = createCanvas(300, 150);
    const g = c.getContext("2d");
    g.fillStyle = "#123456";
    g.fillRect(0, 0, 300, 150);
    const png = new Uint8Array(c.toBuffer("image/png"));
    const jpg = new Uint8Array(c.toBuffer("image/jpeg", 90));
    const out = await imagesToPdf(
      [
        { bytes: png, mime: "image/png" },
        { bytes: jpg, mime: "image/jpeg" },
      ],
      { pageSize: "a4", margin: 36, landscapeAuto: true },
    );
    const d = await PDFDocument.load(out);
    expect(d.getPageCount()).toBe(2);
    const { width, height } = d.getPage(0).getSize();
    expect(width).toBeGreaterThan(height); // wide picture → landscape A4
    const [r] = await renderPages(out, 0.5);
    expect(inkIn(r, 0.45, 0.45, 0.55, 0.55)).toBeGreaterThan(0);
    expect(inkIn(r, 0, 0, 0.04, 0.04)).toBe(0);
  });
});

describe("page numbers and watermark", () => {
  it("keeps the original bytes and numbers each page where you see it, on rotated pages too", async () => {
    const input = await blankPages([0, 90, 180, 270]);
    const out = await stampPdf(input, { pageNumbers: { position: "bottom-center", format: "n-of-total", start: 1, fontSize: 28, skipFirst: false } });
    expect(Array.from(out.subarray(0, input.length))).toEqual(Array.from(input));
    const pages = await renderPages(out, 1);
    for (const r of pages) {
      expect(inkIn(r, 0.3, 0.85, 0.7, 1)).toBeGreaterThan(20);
      expect(inkIn(r, 0, 0, 1, 0.7)).toBe(0);
    }
  });

  it("draws a centred watermark and refuses characters the font can't show", async () => {
    const input = await blankPages([0, 90]);
    const out = await stampPdf(input, { watermark: { text: "CONFIDENTIAL", fontSize: 48, opacity: 0.3, angle: 45, color: [0.8, 0.1, 0.1] } });
    const pages = await renderPages(out, 1);
    for (const r of pages) {
      let tinted = 0;
      for (let y = Math.floor(r.height * 0.4); y < r.height * 0.6; y++)
        for (let x = Math.floor(r.width * 0.4); x < r.width * 0.6; x++) {
          const i = (y * r.width + x) * 4;
          if (r.data[i + 1] < 235) tinted++;
        }
      expect(tinted).toBeGreaterThan(20);
    }
    await expect(stampPdf(input, { watermark: { text: "गोपनीय", fontSize: 48, opacity: 0.3, angle: 45, color: [0, 0, 0] } })).rejects.toBeInstanceOf(StampError);
  });

  it("leaves existing text untouched", async () => {
    const input = await textDocument();
    const doc = await PDFDocument.load(input);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    void font;
    const out = await stampPdf(input, { pageNumbers: { position: "bottom-right", format: "page-n", start: 1, fontSize: 10, skipFirst: true } });
    const a = await renderPages(input, 1);
    const b = await renderPages(out, 1);
    // Above the footer, every pixel is the same.
    for (let p = 0; p < a.length; p++) {
      const h = Math.floor(a[p].height * 0.85);
      expect(Buffer.from(b[p].data.subarray(0, h * b[p].width * 4)).equals(Buffer.from(a[p].data.subarray(0, h * a[p].width * 4)))).toBe(true);
    }
    // First page skipped.
    expect(Buffer.from(b[0].data).equals(Buffer.from(a[0].data))).toBe(true);
  });
});
