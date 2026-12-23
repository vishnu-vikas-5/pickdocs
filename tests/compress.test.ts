import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { compressPdf, compressToTarget, PRESETS } from "@/core/compress";
import { analyzePage } from "@/core/pdf/interpreter";
import { nodeCodec } from "./helpers/codec-node";
import { nodeQpdf } from "./helpers/qpdf-node";
import { textDocument } from "./helpers/fixtures";

function photo(w: number, h: number) {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  for (let y = 0; y < h; y += 8)
    for (let x = 0; x < w; x += 8) {
      g.fillStyle = `rgb(${(x * 7) % 255},${(y * 3) % 255},${((x + y) * 5) % 255})`;
      g.fillRect(x, y, 8, 8);
    }
  return new Uint8Array(c.toBuffer("image/png"));
}

async function photoDocument() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const img = await doc.embedPng(photo(2400, 1600));
  const page = doc.addPage([612, 792]);
  page.drawText("Holiday photos and notes", { x: 72, y: 720, size: 20, font, color: rgb(0.1, 0.2, 0.5) });
  page.drawImage(img, { x: 72, y: 380, width: 300, height: 200 });
  const page2 = doc.addPage([612, 792]);
  page2.drawImage(img, { x: 72, y: 380, width: 300, height: 200 }); // same image object reused
  page2.drawText("Second page text stays selectable", { x: 72, y: 720, size: 14, font });
  return doc.save();
}

const texts = async (bytes: Uint8Array) => {
  const d = await PDFDocument.load(bytes);
  return d.getPages().map((p) => analyzePage(d.context, p).runs.map((r) => `${r.text}|${r.state.font?.displayName}|${r.state.size}|${r.fill.join(",")}`));
};

describe("Compress PDF", () => {
  it("balanced shrinks photos and keeps every text run, font, size and colour", async () => {
    const q = await nodeQpdf();
    const input = await photoDocument();
    const { bytes, report } = await compressPdf(q, input, PRESETS.balanced, nodeCodec);
    expect(report.imagesRecompressed).toBeGreaterThan(0);
    expect(bytes.length).toBeLessThan(input.length * 0.5);
    expect(await texts(bytes)).toEqual(await texts(input));
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it("light never touches images and never grows the file", async () => {
    const q = await nodeQpdf();
    const input = await textDocument();
    const { bytes, report } = await compressPdf(q, input, PRESETS.light, nodeCodec);
    expect(report.imagesRecompressed).toBe(0);
    expect(bytes.length).toBeLessThanOrEqual(input.length);
    expect(await texts(bytes)).toEqual(await texts(input));
  });

  it("strong is smaller than balanced", async () => {
    const q = await nodeQpdf();
    const input = await photoDocument();
    const b = await compressPdf(q, input, PRESETS.balanced, nodeCodec);
    const s = await compressPdf(q, input, PRESETS.strong, nodeCodec);
    expect(s.bytes.length).toBeLessThan(b.bytes.length);
  });

  it("target size is best effort and never rasterises text", async () => {
    const q = await nodeQpdf();
    const input = await photoDocument();
    const r = await compressToTarget(q, input, 60_000, false, nodeCodec);
    expect(r.bytes.length).toBeLessThan(input.length);
    expect(await texts(r.bytes)).toEqual(await texts(input));
    const tiny = await compressToTarget(q, await textDocument(), 100, false, nodeCodec);
    expect(tiny.report.notes.join(" ")).toMatch(/never does/);
  });

  it("strip metadata removes document info", async () => {
    const q = await nodeQpdf();
    const doc = await PDFDocument.create();
    doc.setTitle("Secret title");
    doc.setAuthor("Someone");
    doc.addPage().drawText("Hi");
    const input = await doc.save();
    const { bytes } = await compressPdf(q, input, { ...PRESETS.light, stripMetadata: true }, nodeCodec);
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(out.getTitle()).toBeUndefined();
    expect(out.getAuthor()).toBeUndefined();
  });
});
