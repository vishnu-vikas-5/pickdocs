import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, StandardFonts, PDFArray, PDFDict, PDFRef } from "pdf-lib";
import { buildMergeArgs, mergePdfs, MergeError } from "@/core/merge";
import { nodeQpdf } from "./helpers/qpdf-node";

async function sample(label: string, opts: { form?: boolean; link?: boolean; pages?: number } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const n = opts.pages ?? 2;
  const pages = Array.from({ length: n }, (_, i) => {
    const p = doc.addPage([612, 792]);
    p.drawText(`${label} page ${i + 1}`, { x: 72, y: 700, size: 18, font });
    return p;
  });
  if (opts.form) {
    const tf = doc.getForm().createTextField("name");
    tf.setText(`value ${label}`);
    tf.addToPage(pages[0], { x: 72, y: 600, width: 200, height: 24 });
  }
  if (opts.link && n > 1) {
    const link = doc.context.register(
      doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [72, 690, 300, 720], Border: [0, 0, 0], Dest: [pages[1].ref, PDFName.of("Fit")] }),
    );
    const annots = pages[0].node.Annots() ?? doc.context.obj([]);
    annots.push(link);
    pages[0].node.set(PDFName.of("Annots"), annots);
  }
  return doc.save();
}

describe("merge", () => {
  it("groups consecutive pages and adds rotation args", () => {
    const args = buildMergeArgs(
      [{ name: "a", data: new Uint8Array() }, { name: "b", data: new Uint8Array(), password: "pw" }],
      [
        { file: 0, page: 0, rotate: 0 },
        { file: 0, page: 2, rotate: 90 },
        { file: 1, page: 0, rotate: 0 },
        { file: 0, page: 1, rotate: 0 },
      ],
      "/out.pdf",
      (i) => `/in${i}.pdf`,
    );
    expect(args).toEqual([
      "--empty", "--progress", "--pages",
      "/in0.pdf", "1,3",
      "/in1.pdf", "--password=pw", "1",
      "/in0.pdf", "2",
      "--", "--rotate=+90:2", "/out.pdf",
    ]);
  });

  it("merges, reorders, rotates and deletes pages while keeping forms and links", async () => {
    const q = await nodeQpdf();
    const a = await sample("A", { form: true, link: true, pages: 3 });
    const b = await sample("B", { form: true, link: true, pages: 2 });
    const out = mergePdfs(
      q,
      [{ name: "a.pdf", data: a }, { name: "b.pdf", data: b }],
      [
        { file: 1, page: 0, rotate: 0 },
        { file: 1, page: 1, rotate: 0 },
        { file: 0, page: 0, rotate: 90 },
        { file: 0, page: 1, rotate: 0 },
        // page 3 of A deleted
      ],
    );
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 0, 90, 0]);
    const fields = doc.getForm().getFields().map((f) => f.getName());
    expect(fields).toHaveLength(2);
    // Both form values survive, with the clashing name made unique.
    const values = doc.getForm().getFields().map((f) => (f as unknown as { getText(): string }).getText());
    expect(values.sort()).toEqual(["value A", "value B"]);
    // Internal links still point at the right (new) pages.
    const pageRefs = doc.getPages().map((p) => p.ref);
    const linkTargets: [number, number][] = [];
    doc.getPages().forEach((p, i) => {
      const annots = p.node.Annots();
      if (!annots) return;
      for (let k = 0; k < annots.size(); k++) {
        const an = doc.context.lookup(annots.get(k)) as PDFDict;
        if (an.get(PDFName.of("Subtype"))?.toString() !== "/Link") continue;
        const dest = an.get(PDFName.of("Dest")) as PDFArray;
        const target = dest.get(0) as PDFRef;
        linkTargets.push([i, pageRefs.indexOf(target)]);
      }
    });
    expect(linkTargets).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it("keeps page content streams byte-for-byte (no re-rendering)", async () => {
    const q = await nodeQpdf();
    const a = await sample("A", { pages: 1 });
    const src = await PDFDocument.load(a);
    const out = await PDFDocument.load(mergePdfs(q, [{ name: "a.pdf", data: a }], [{ file: 0, page: 0, rotate: 0 }]));
    const contentOf = (d: PDFDocument) => {
      const c = d.getPages()[0].node.Contents();
      const stream = d.context.lookup(c instanceof PDFArray ? c.get(0) : (d.getPages()[0].node.get(PDFName.of("Contents")) as PDFRef));
      return Buffer.from((stream as unknown as { getContents(): Uint8Array }).getContents()).toString("hex");
    };
    expect(contentOf(out)).toBe(contentOf(src));
  });

  it("reports a password error for encrypted input without a password", async () => {
    const q = await nodeQpdf();
    const plain = await sample("Secret", { pages: 1 });
    q.FS.writeFile("/plain.pdf", plain);
    const { runQpdf } = await import("@/core/qpdf");
    runQpdf(q, ["--encrypt", "--user-password=open", "--owner-password=owner", "--bits=256", "--", "/plain.pdf", "/enc.pdf"]);
    const enc = q.FS.readFile("/enc.pdf").slice();
    expect(() => mergePdfs(q, [{ name: "enc.pdf", data: enc }], [{ file: 0, page: 0, rotate: 0 }])).toThrow(MergeError);
    const ok = mergePdfs(q, [{ name: "enc.pdf", data: enc, password: "open" }], [{ file: 0, page: 0, rotate: 0 }]);
    expect((await PDFDocument.load(ok, { ignoreEncryption: true })).getPageCount()).toBe(1);
  });
});
