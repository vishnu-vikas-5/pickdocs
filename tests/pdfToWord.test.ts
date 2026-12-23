import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { pdfToDocx, parseFontName, type ConvertHooks } from "@/core/convert/pdfToWord";

const require = createRequire(import.meta.url);
const pdfjsDir = dirname(require.resolve("pdfjs-dist/package.json"));
async function open(bytes: Uint8Array) {
  const lib = (await import(pathToFileURL(join(pdfjsDir, "legacy/build/pdf.mjs")).href)) as typeof import("pdfjs-dist");
  return lib.getDocument({ data: bytes.slice(), standardFontDataUrl: join(pdfjsDir, "standard_fonts") + "/", fontExtraProperties: true, verbosity: 0, isOffscreenCanvasSupported: false }).promise;
}

const hooks: ConvertHooks = {
  async encodeImage(rgba, w, h) {
    const c = createCanvas(w, h);
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(w, h);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);
    return { bytes: new Uint8Array(c.toBuffer("image/png")), ext: "png" };
  },
};

const LOREM = "Pick Docs turns this paragraph back into flowing text that wraps across several lines on the page, so it can be edited in Word as one paragraph instead of separate lines.";

async function sample() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  page.drawText("Annual summary", { x: 72, y: 720, size: 24, font: bold, color: rgb(0.05, 0.2, 0.6) });
  // Wrap the paragraph at 72..540.
  const words = LOREM.split(" ");
  let line = "";
  let y = 680;
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (helv.widthOfTextAtSize(next, 12) > 468) {
      page.drawText(line, { x: 72, y, size: 12, font: helv });
      y -= 15;
      line = w;
    } else line = next;
  }
  page.drawText(line, { x: 72, y, size: 12, font: helv });
  page.drawText("Second paragraph after a gap.", { x: 72, y: y - 40, size: 12, font: helv });
  const c = createCanvas(60, 40);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#e33";
  ctx.fillRect(0, 0, 60, 40);
  const png = await doc.embedPng(new Uint8Array(c.toBuffer("image/png")));
  page.drawImage(png, { x: 72, y: 400, width: 120, height: 80 });
  page.drawText("Below the picture.", { x: 72, y: 370, size: 12, font: helv });
  doc.addPage([842, 595]).drawText("Wide page", { x: 72, y: 500, size: 18, font: helv });
  return doc.save();
}

describe("PDF to Word", () => {
  it("reads font names", () => {
    expect(parseFontName("ABCDEF+Calibri-BoldItalic")).toEqual({ family: "Calibri", bold: true, italic: true });
    expect(parseFontName("TimesNewRomanPSMT")).toMatchObject({ family: "Times New Roman", bold: false });
    expect(parseFontName("OpenSans-Regular")).toMatchObject({ family: "Open Sans" });
  });

  it("rebuilds headings, wrapped paragraphs, pictures and page sizes", async () => {
    const pdf = await open(await sample());
    const res = await pdfToDocx(pdf, hooks, "editable", "Sample");
    const files = unzipSync(res.bytes);
    const xml = strFromU8(files["word/document.xml"]);
    const paras = [...xml.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((m) => [...m[1].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join(""));
    expect(paras).toContain("Annual summary");
    expect(paras).toContain(LOREM); // the wrapped lines became one paragraph
    expect(paras).toContain("Second paragraph after a gap.");
    expect(xml).toMatch(/<w:b\/>.*Annual summary/);
    expect(xml).toMatch(/w:sz w:val="48"/);
    expect(res.images).toBe(1);
    expect(Object.keys(files).some((f) => f.startsWith("word/media/"))).toBe(true);
    // The picture keeps its exact place on the page: 72 pt from the left, 312 pt from the top.
    expect(xml).toMatch(/<wp:positionH relativeFrom="page"><wp:posOffset>914400<\/wp:posOffset>/);
    expect(xml).toMatch(/<wp:positionV relativeFrom="page"><wp:posOffset>3962400<\/wp:posOffset>/);
    expect(xml).toMatch(/w:pgSz w:w="16840" w:h="11900" w:orient="landscape"/);
    expect(xml).toContain("Arial"); // Helvetica becomes Arial, which Word has
    await pdf.loadingTask.destroy();
  });

  it("makes a file that LibreOffice opens", async () => {
    const soffice = ["/usr/bin/soffice", "/usr/bin/libreoffice"].find(existsSync);
    if (!soffice) return;
    const pdf = await open(await sample());
    const res = await pdfToDocx(pdf, hooks);
    const dir = mkdtempSync(join(tmpdir(), "pd-docx-"));
    writeFileSync(join(dir, "out.docx"), res.bytes);
    execFileSync(soffice, ["--headless", "--convert-to", "txt:Text", "--outdir", dir, join(dir, "out.docx")], { timeout: 90000, stdio: "ignore" });
    const txt = readFileSync(join(dir, "out.txt"), "utf8");
    expect(txt).toContain("Annual summary");
    expect(txt.replace(/\s+/g, " ")).toContain(LOREM);
    expect(txt).toContain("Wide page");
    await pdf.loadingTask.destroy();
  }, 120000);
});
