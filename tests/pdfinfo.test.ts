import { describe, expect, it } from "vitest";
import { clearPdfInfo, readPdfInfo, writePdfInfo } from "@/core/pdfinfo";
import { nodeQpdf } from "./helpers/qpdf-node";
import { textDocument } from "./helpers/fixtures";

describe("PDF document properties", () => {
  it("changes Info fields with an incremental update and keeps the original bytes as a prefix", async () => {
    const original = await textDocument();
    const out = await writePdfInfo(original, { fields: { Title: "Quarterly report", Author: "Jane Doe", Keywords: "budget, plan" } });
    expect(Array.from(out.subarray(0, original.length))).toEqual(Array.from(original));
    const info = await readPdfInfo(out);
    expect(info.fields.Title).toBe("Quarterly report");
    expect(info.fields.Author).toBe("Jane Doe");
    expect(info.fields.Keywords).toContain("budget");
  });

  it("removes every property when asked", async () => {
    const original = await textDocument();
    const withInfo = await writePdfInfo(original, { fields: { Title: "Secret", Author: "Someone" } });
    // pdf-lib stores text as UTF-16 hex strings.
    const secretHex = "FEFF005300650063007200650074";
    const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b).toUpperCase();
    expect(text(withInfo)).toContain(secretHex);
    const cleared = await clearPdfInfo(await nodeQpdf(), withInfo);
    const info = await readPdfInfo(cleared);
    expect(info.fields.Title).toBe("");
    expect(info.fields.Author).toBe("");
    // No earlier revision keeps the old values.
    expect(text(cleared)).not.toContain(secretHex);
    expect(info.pages).toBe((await readPdfInfo(original)).pages);
  });
});
