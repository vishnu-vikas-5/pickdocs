import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { degrees, PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { watermarkPdf, WatermarkError, type WatermarkOptions } from "@/core/watermark";
import { renderPages, type Rendered } from "./helpers/render";

const fonts = (f: string) => readFile(join(process.cwd(), "public/vendor/fonts", f)).then((b) => new Uint8Array(b));
const base: WatermarkOptions = { kind: "text", text: "DRAFT", opacity: 0.5, angle: 0, position: "center", tile: false, layer: "over", color: [0, 0, 0], fontSize: 48 };

function ink(r: Rendered, x0 = 0, y0 = 0, x1 = 1, y1 = 1) {
  let n = 0;
  for (let y = Math.floor(y0 * r.height); y < Math.floor(y1 * r.height); y++)
    for (let x = Math.floor(x0 * r.width); x < Math.floor(x1 * r.width); x++) if (r.data[(y * r.width + x) * 4] < 200) n++;
  return n;
}

async function pages(n = 2, rotations: number[] = []) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) {
    const p = doc.addPage([400, 600]);
    if (rotations[i]) p.setRotation(degrees(rotations[i]));
    p.drawText(`Body text ${i + 1}`, { x: 30, y: 560, size: 12, font });
  }
  return doc.save();
}

describe("watermark PDF", () => {
  it("keeps the original bytes and centres the text", async () => {
    const input = await pages(1);
    const out = await watermarkPdf(input, base, fonts);
    expect(Buffer.from(out.subarray(0, input.length)).equals(Buffer.from(input))).toBe(true);
    const [r] = await renderPages(out, 1);
    expect(ink(r, 0.3, 0.4, 0.7, 0.6)).toBeGreaterThan(200);
    expect(ink(r, 0, 0.7, 1, 0.9)).toBe(0);
  });

  it("writes rupee signs, Tamil and Hindi with bundled fonts", async () => {
    const out = await watermarkPdf(await pages(1), { ...base, text: "₹ 500 தமிழ் हिन्दी", fontSize: 30 }, fonts);
    const s = Buffer.from(out).toString("latin1");
    expect(s).toMatch(/NotoSansTamil/);
    expect(s).toMatch(/NotoSansDevanagari/);
    expect(s).toMatch(/Arimo/);
    const [r] = await renderPages(out, 1);
    expect(ink(r, 0.05, 0.4, 0.95, 0.6)).toBeGreaterThan(300);
  });

  it("refuses characters no bundled font has, instead of dropping them", async () => {
    await expect(watermarkPdf(await pages(1), { ...base, text: "日本" }, fonts)).rejects.toThrow(WatermarkError);
  });

  it("tiles across the whole page, on turned pages too", async () => {
    const out = await watermarkPdf(await pages(2, [0, 90]), { ...base, text: "COPY", fontSize: 24, angle: 30, tile: true }, fonts);
    for (const r of await renderPages(out, 1)) {
      for (const [x0, y0] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]) expect(ink(r, x0, y0, x0 + 0.5, y0 + 0.5)).toBeGreaterThan(300);
    }
  });

  it("only marks the chosen pages and puts a logo in a corner", async () => {
    const canvas = createCanvas(40, 20);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 40, 20);
    const png = new Uint8Array(canvas.toBuffer("image/png"));
    const out = await watermarkPdf(await pages(3), { ...base, kind: "image", image: { bytes: png, mime: "image/png" }, imageScale: 0.25, position: "bottom-right", opacity: 1, pages: [1] }, fonts);
    const [a, b, c] = await renderPages(out, 1);
    expect(ink(b, 0.6, 0.8, 1, 1)).toBeGreaterThan(500);
    expect(ink(b, 0.1, 0.2, 0.9, 0.7)).toBe(0); // nothing but the logo
    expect(ink(a, 0.6, 0.8, 1, 1)).toBe(0);
    expect(ink(c, 0.6, 0.8, 1, 1)).toBe(0);
  });

  it("can go underneath the page content", async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([400, 600]);
    p.drawRectangle({ x: 0, y: 0, width: 400, height: 600, color: rgb(1, 1, 1) }); // an opaque white page
    const input = await doc.save();
    const under = await watermarkPdf(input, base, fonts);
    expect(ink((await renderPages(under, 1))[0])).toBeGreaterThan(100);
    const hidden = await watermarkPdf(input, { ...base, layer: "under" }, fonts);
    expect(ink((await renderPages(hidden, 1))[0])).toBe(0);
  });
});

describe("watermark size", () => {
  it("adds only the glyphs it uses, not whole fonts", async () => {
    const input = await pages(1);
    const out = await watermarkPdf(input, { ...base, text: "CONFIDENTIAL ₹ தமிழ்" }, fonts);
    expect(out.length - input.length).toBeLessThan(120_000);
  });
});
