import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import { FontLibrary, FontSet } from "@/core/fonts";
import { renderPages } from "./helpers/render";

const load = (f: string) => readFile(join(process.cwd(), "public/vendor/fonts", f)).then((b) => new Uint8Array(b));

describe("bundled fonts", () => {
  it("every family and style draws Latin, ₹, Tamil and Hindi", async () => {
    for (const key of ["carlito", "caladea", "arimo", "tinos", "cousine", "gelasio"])
      for (const st of ["regular", "bold", "italic", "bolditalic"]) {
        const doc = await PDFDocument.create();
        const lib = new FontLibrary(doc, load);
        const set = new FontSet(doc, load, { file: `${key}-${st}.ttf` }, st.includes("bold"), lib);
        const page = doc.addPage([400, 100]);
        let x = 10;
        for (const r of await set.runs("Quarterly ₹ 12,400 தமிழ் हिन्दी")) {
          page.drawText(r.text, { x, y: 40, size: 18, font: r.font, color: rgb(0, 0, 0) });
          x += r.font.widthOfTextAtSize(r.text, 18);
        }
        await lib.finish();
        const bytes = await doc.save({ useObjectStreams: false });
        const [img] = await renderPages(bytes, 1);
        let ink = 0;
        for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 128) ink++;
        expect(ink, `${key} ${st}`).toBeGreaterThan(400);
      }
  }, 60000);
});
