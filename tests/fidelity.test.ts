// Fidelity tests for Edit PDF: edit one word, then prove nothing else changed.
//  1. The output starts with the original file, byte for byte (incremental update).
//  2. Only the edited page's content stream (and, when needed, new objects) are written again.
//  3. Rendering the original and the edited file with the same renderer gives identical
//     pixels everywhere outside the edited text's bounding box, and identical other pages.
import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PDFDocument, PDFName } from "pdf-lib";
import { analyzePage, type TextRun } from "@/core/pdf/interpreter";
import { applyEdits, type Edit } from "@/core/edit/engine";
import { customFontDocument, fontPath, formDocument, imageDocument, textDocument } from "./helpers/fixtures";
import { diffOutside, quadToBox, renderPages } from "./helpers/render";
import { nodeQpdf } from "./helpers/qpdf-node";
import { runQpdf } from "@/core/qpdf";

const results: Record<string, unknown>[] = [];
const BUNDLED: Record<string, string> = {
  "arimo-regular.ttf": fontPath("arimo", "400Regular/Arimo_400Regular.ttf"),
  "carlito-regular.ttf": fontPath("carlito", "400Regular/Carlito_400Regular.ttf"),
  "tinos-regular.ttf": fontPath("tinos", "400Regular/Tinos_400Regular.ttf"),
};
const loadBundledFont = async (file: string) => new Uint8Array(readFileSync(BUNDLED[file]));

async function runsOf(bytes: Uint8Array, page: number) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return analyzePage(doc.context, doc.getPage(page)).runs;
}

const sig = (r: TextRun) => `${r.text}|${r.quad.map((v) => v.toFixed(2)).join(",")}|${r.state.font?.displayName}`;

async function check(name: string, original: Uint8Array, makeEdits: (runs: TextRun[][]) => Edit[], opts: { expectText?: string[] } = {}) {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const pageCount = doc.getPageCount();
  const before: TextRun[][] = [];
  for (let p = 0; p < pageCount; p++) before.push(await runsOf(original, p));
  const edits = makeEdits(before);
  const out = await applyEdits(original, edits, { loadBundledFont });
  expect(out.problems).toEqual([]);

  // 1. incremental: original bytes untouched
  const prefixIdentical = out.bytes.length > original.length && Buffer.compare(Buffer.from(out.bytes.subarray(0, original.length)), Buffer.from(original)) === 0;
  expect(prefixIdentical).toBe(true);

  // 2. only objects belonging to edited pages (or new objects) are written again
  const largest = doc.context.largestObjectNumber;
  const editedPages = new Set(edits.filter((e) => "page" in e).map((e) => (e as { page: number }).page));
  const allowed = new Set<number>();
  for (const p of editedPages) {
    const page = doc.getPage(p);
    allowed.add(page.ref.objectNumber);
    const c = page.node.get(PDFName.of("Contents"));
    const resolved = doc.context.lookup(c);
    const refs = [c, ...((resolved as { asArray?: () => unknown[] })?.asArray?.() ?? [])];
    for (const r of refs) if (r && typeof r === "object" && "objectNumber" in (r as object)) allowed.add((r as { objectNumber: number }).objectNumber);
  }
  const touchedExisting = out.changedObjects.filter((n) => n <= largest);
  const unexpected = touchedExisting.filter((n) => !allowed.has(n));
  expect(unexpected).toEqual([]);

  // 3. pixel comparison
  const a = await renderPages(original);
  const b = await renderPages(out.bytes);
  expect(b.length).toBe(a.length);
  const pageResults = [];
  const editedText: string[] = [];
  for (let p = 0; p < a.length; p++) {
    const after = await runsOf(out.bytes, p);
    const beforeSigs = new Set(before[p].map(sig));
    const afterSigs = new Set(after.map(sig));
    const changedRuns = [...before[p].filter((r) => !afterSigs.has(sig(r))), ...after.filter((r) => !beforeSigs.has(sig(r)))];
    const boxes = changedRuns.map((r) => quadToBox(r.quad, a[p].transform, 2));
    const d = diffOutside(a[p], b[p], boxes);
    pageResults.push({ page: p + 1, changedRuns: changedRuns.length, pixelsChangedInside: d.inside, pixelsChangedOutside: d.outside });
    expect(d.outside).toBe(0);
    if (!editedPages.has(p)) expect(d.inside).toBe(0);
    if (editedPages.has(p)) editedText.push(after.map((r) => r.text).join("\n"));
  }
  for (const t of opts.expectText ?? []) expect(editedText.join("\n")).toContain(t);

  // 4. the result is a valid PDF according to qpdf
  const q = await nodeQpdf();
  q.FS.writeFile("/check.pdf", out.bytes);
  const { code } = runQpdf(q, ["--check", "/check.pdf"]);
  expect([0, 3]).toContain(code);

  results.push({
    sample: name,
    originalBytes: original.length,
    outputBytes: out.bytes.length,
    originalBytesPreserved: prefixIdentical,
    existingObjectsRewritten: touchedExisting,
    newObjects: out.changedObjects.filter((n) => n > largest).length,
    pages: pageResults,
    qpdfCheck: code === 0 ? "ok" : "warnings",
  });
  return out;
}

const replaceIn = (runs: TextRun[][], page: number, find: string, from: string, to: string): Edit => {
  const run = runs[page].find((r) => r.text.includes(find));
  if (!run) throw new Error(`run with "${find}" not found`);
  return { kind: "text", id: `${page}-${find}`, page, runId: run.id, text: run.text.replace(from, to) };
};

describe("Edit PDF fidelity", () => {
  it("text document (standard font): one word", async () => {
    await check("Text document, standard font", await textDocument(), (r) => [replaceIn(r, 0, "fox", "brown", "red")], {
      expectText: ["The quick red fox jumps over the lazy dog."],
    });
  });

  it("text document: longer word inside a kerned TJ keeps following runs in place", async () => {
    await check("Kerned TJ followed by more runs on the same line", await textDocument(), (r) => [replaceIn(r, 0, "Kerned", "here", "right here")], {
      expectText: ["KernedTextright here", " and more", " end"],
    });
  });

  it("text document: delete a run", async () => {
    await check("Delete text", await textDocument(), (r) => [{ ...replaceIn(r, 0, "Total due", "Total due: 1,250 dollars", ""), text: "" }]);
  });

  it("text document: edits on two pages", async () => {
    await check("Edits on two pages", await textDocument(), (r) => [replaceIn(r, 0, "Quarterly", "report", "summary"), replaceIn(r, 1, "lazy", "lazy", "sleepy")], {
      expectText: ["summary"],
    });
  });

  it("custom embedded subset font: one word", async () => {
    await check("Custom font (embedded TrueType subset)", await customFontDocument(), (r) => [replaceIn(r, 0, "Hello", "world", "word")], {
      expectText: ["Hello Pick Docs word"],
    });
  });

  it("PDF with images: caption word", async () => {
    await check("PDF with images", await imageDocument(), (r) => [replaceIn(r, 0, "Caption", "picture", "photo")], {
      expectText: ["Caption under the photo"],
    });
  });

  it("form: label word, fields kept", async () => {
    const out = await check("Form (AcroForm)", await formDocument(), (r) => [replaceIn(r, 0, "Full name", "Full", "Your")], { expectText: ["Your name"] });
    const doc = await PDFDocument.load(out.bytes);
    const form = doc.getForm();
    expect(form.getTextField("fullName").getText()).toBe("Asha");
    expect(form.getFields().map((f) => f.getName()).sort()).toEqual(["agree", "fullName"]);
  });

  it("cross-reference stream file (object streams): one word", async () => {
    const q = await nodeQpdf();
    q.FS.writeFile("/plain.pdf", await textDocument());
    runQpdf(q, ["--object-streams=generate", "/plain.pdf", "/objstm.pdf"]);
    const objstm = q.FS.readFile("/objstm.pdf").slice();
    await check("Object streams + xref stream", objstm, (r) => [replaceIn(r, 0, "fox", "lazy", "sleepy")], { expectText: ["sleepy dog"] });
  });

  it("missing characters in a subset font give a warning, never a silent substitution", async () => {
    const original = await customFontDocument();
    const runs = await runsOf(original, 0);
    const run = runs.find((r) => r.text.includes("Hello"))!;
    const out = await applyEdits(original, [{ kind: "text", id: "m", page: 0, runId: run.id, text: "Hello Pick Docs wörld ₹" }], { loadBundledFont });
    expect(out.problems).toHaveLength(1);
    expect(out.problems[0].kind).toBe("missing-glyphs");
    expect(out.problems[0].missing).toEqual(["ö", "₹"]);
    expect(out.problems[0].suggestion?.key).toBe("carlito");
    // Nothing was written: the file is unchanged.
    expect(Buffer.compare(Buffer.from(out.bytes), Buffer.from(original))).toBe(0);
    results.push({ sample: "Missing glyphs (ö, ₹) in subset font", warning: out.problems[0].message, fileUnchanged: true });
  });

  it("after the user picks a matching open-source font, only the new characters use it", async () => {
    const original = await customFontDocument();
    const runs = await runsOf(original, 0);
    const run = runs.find((r) => r.text.includes("Hello"))!;
    const out = await check("Missing glyph filled with Carlito (user-approved)", original, () => [
      { kind: "text", id: "s", page: 0, runId: run.id, text: "Hello Pick Docs wörld", substitute: { kind: "bundled", key: "carlito", style: "regular" } },
    ]);
    const after = await runsOf(out.bytes, 0);
    const fonts = after.filter((r) => /Hello|ö|rld/.test(r.text)).map((r) => [r.text, r.state.font?.displayName]);
    // Prefix and suffix keep the original font; only "ö" is in the substitute font.
    expect(fonts.find(([t]) => t === "ö")).toBeTruthy();
    expect(fonts.find(([t]) => (t as string).startsWith("Hello Pick Docs w"))?.[1]).toBe(run.state.font?.displayName);
  });
});

afterAll(() => {
  mkdirSync("test-output", { recursive: true });
  writeFileSync("test-output/fidelity.json", JSON.stringify(results, null, 2));
});
