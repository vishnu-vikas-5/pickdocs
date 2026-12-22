import { it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { customFontDocument, formDocument, imageDocument, textDocument } from "./helpers/fixtures";

// Writes the sample PDFs to test-output/samples for manual checks in a browser.
it("writes sample PDFs", async () => {
  mkdirSync("test-output/samples", { recursive: true });
  writeFileSync("test-output/samples/text.pdf", await textDocument());
  writeFileSync("test-output/samples/custom-font.pdf", await customFontDocument());
  writeFileSync("test-output/samples/images.pdf", await imageDocument());
  writeFileSync("test-output/samples/form.pdf", await formDocument());
});
