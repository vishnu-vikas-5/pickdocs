// Builds the sample PDFs used by the fidelity tests.
import { embedFullFont } from "@/core/edit/embedfont";
import { createCanvas } from "@napi-rs/canvas";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PDFArray, PDFDocument, PDFName, rgb, StandardFonts } from "pdf-lib";

const require = createRequire(import.meta.url);
export const fontPath = (pkg: string, file: string) => require.resolve(`@expo-google-fonts/${pkg}/${file}`);

/** A plain text document with a standard (non-embedded) font, kerned TJ arrays and several runs per line. */
export async function textDocument() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Quarterly report page ${p + 1}`, { x: 72, y: 720, size: 22, font: bold, color: rgb(0.05, 0.2, 0.45) });
    page.drawText("The quick brown fox jumps over the lazy dog.", { x: 72, y: 680, size: 12, font: helv });
    page.drawRectangle({ x: 72, y: 560, width: 200, height: 80, color: rgb(0.9, 0.95, 1), borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 2 });
    page.drawText("Total due: 1,250 dollars", { x: 300, y: 600, size: 14, font: helv, color: rgb(0.7, 0.1, 0.1) });
  }
  // A hand-written stream with a kerned TJ and two runs on one line (like many PDF producers emit).
  const page = doc.getPage(0);
  const fontName = page.node.normalizedEntries().Font.keys()[0].decodeText();
  const raw = `BT /${fontName} 12 Tf 72 500 Td [(Kerned) -250 (Te) 30 (xt) -500 (here)] TJ ( and more) Tj ( end) Tj ET`;
  const stream = doc.context.register(doc.context.flateStream(raw));
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) contents.push(stream);
  return doc.save({ useObjectStreams: false });
}

/**
 * A document whose text uses an embedded subset TrueType font (Type0 / Identity-H)
 * with an ABCDEF+ name, where unused glyphs are empty, as most PDF producers do.
 */
export async function customFontDocument() {
  const doc = await PDFDocument.create();
  const font = embedFullFont(doc.context, new Uint8Array(readFileSync(fontPath("arimo", "400Regular/Arimo_400Regular.ttf"))), "Arimo", { subset: true });
  const lines: [string, number, number, string][] = [
    ["Hello Pick Docs world", 24, 700, "0.1 0.5 0.3 rg"],
    ["Second line keeps its place", 16, 660, "0 0 0 rg"],
  ];
  const page = doc.addPage([612, 792]);
  const ops = lines.map(([t, size, y, color]) => `BT ${color} /F1 ${size} Tf 72 ${y} Td ${font.encode(t).hex} Tj ET`).join("\n");
  page.node.set(PDFName.of("Resources"), doc.context.obj({ Font: { F1: font.ref } }));
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(ops)));
  const page2 = doc.addPage([612, 792]);
  page2.node.set(PDFName.of("Resources"), doc.context.obj({ Font: { F1: font.ref } }));
  page2.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(`BT /F1 18 Tf 72 700 Td ${font.encode("Untouched second page").hex} Tj ET`)));
  return doc.save({ useObjectStreams: false });
}

function makePng(): Uint8Array {
  const c = createCanvas(120, 80);
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 120, 80);
  grad.addColorStop(0, "#e63946");
  grad.addColorStop(1, "#457b9d");
  g.fillStyle = grad;
  g.fillRect(0, 0, 120, 80);
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(60, 40, 22, 0, Math.PI * 2);
  g.fill();
  return new Uint8Array(c.toBuffer("image/png"));
}

/** A document with images next to and around text. */
export async function imageDocument() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.TimesRoman);
  const img = await doc.embedPng(makePng());
  const page = doc.addPage([612, 792]);
  page.drawImage(img, { x: 72, y: 560, width: 240, height: 160 });
  page.drawText("Caption under the picture", { x: 72, y: 540, size: 13, font: helv });
  page.drawImage(img, { x: 330, y: 600, width: 120, height: 80 });
  page.drawText("Photo credit: Pick Docs", { x: 330, y: 585, size: 9, font: helv, color: rgb(0.4, 0.4, 0.4) });
  return doc.save({ useObjectStreams: false });
}

/** A document with an AcroForm. */
export async function formDocument() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText("Application form", { x: 72, y: 720, size: 20, font: helv });
  page.drawText("Full name", { x: 72, y: 670, size: 11, font: helv });
  const form = doc.getForm();
  const name = form.createTextField("fullName");
  name.setText("Asha");
  name.addToPage(page, { x: 72, y: 640, width: 250, height: 22 });
  const agree = form.createCheckBox("agree");
  agree.addToPage(page, { x: 72, y: 600, width: 16, height: 16 });
  page.drawText("I agree to the terms", { x: 96, y: 603, size: 11, font: helv });
  return doc.save({ useObjectStreams: false });
}

export { PDFName };
