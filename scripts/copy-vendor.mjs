// Copies browser runtime assets (pdf.js worker, fonts, cmaps, WASM binaries)
// from node_modules into public/vendor so they are served as static files.
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const out = join(root, "public", "vendor");

const copies = [
  ["pdfjs-dist/build/pdf.worker.min.mjs", "pdfjs/pdf.worker.min.mjs"],
  ["pdfjs-dist/cmaps", "pdfjs/cmaps"],
  ["pdfjs-dist/standard_fonts", "pdfjs/standard_fonts"],
  ["pdfjs-dist/wasm", "pdfjs/wasm"],
  ["pdfjs-dist/iccs", "pdfjs/iccs"],
  ["@neslinesli93/qpdf-wasm/dist/qpdf.wasm", "qpdf/qpdf.wasm"],
  // jSquash (Squoosh) codecs, Apache-2.0
  ["@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm", "jsquash/mozjpeg_enc.wasm"],
  ["@jsquash/webp/codec/enc/webp_enc.wasm", "jsquash/webp_enc.wasm"],
  ["@jsquash/webp/codec/enc/webp_enc_simd.wasm", "jsquash/webp_enc_simd.wasm"],
  ["@jsquash/png/codec/pkg/squoosh_png_bg.wasm", "jsquash/squoosh_png_bg.wasm"],
  ["@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm", "jsquash/squoosh_oxipng_bg.wasm"],
  ["@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm", "jsquash/squoosh_resize_bg.wasm"],
];

// Open-source fonts (SIL OFL 1.1) offered as close matches and for new text.
const fontStyles = { regular: "400Regular", bold: "700Bold", italic: "400Regular_Italic", bolditalic: "700Bold_Italic" };
const fontFamilies = { arimo: "Arimo", tinos: "Tinos", cousine: "Cousine", carlito: "Carlito", caladea: "Caladea", gelasio: "Gelasio" };
for (const [key, family] of Object.entries(fontFamilies)) {
  for (const [style, dir] of Object.entries(fontStyles)) {
    copies.push([`@expo-google-fonts/${key}/${dir}/${family}_${dir}.ttf`, `fonts/${key}-${style}.ttf`]);
  }
  copies.push([`@expo-google-fonts/${key}/LICENSE_FONT`, `fonts/${key}-LICENSE.txt`]);
}

// Fonts for Indian scripts, used by watermarks and Word to PDF.
const scriptFamilies = { "noto-sans-tamil": "NotoSansTamil", "noto-sans-devanagari": "NotoSansDevanagari" };
for (const [key, family] of Object.entries(scriptFamilies)) {
  for (const [style, dir] of [["regular", "400Regular"], ["bold", "700Bold"]]) {
    copies.push([`@expo-google-fonts/${key}/${dir}/${family}_${dir}.ttf`, `fonts/${key}-${style}.ttf`]);
  }
  copies.push([`@expo-google-fonts/${key}/LICENSE_FONT`, `fonts/${key}-LICENSE.txt`]);
}

rmSync(out, { recursive: true, force: true });
for (const [from, to] of copies) {
  const src = join(nm, from);
  if (!existsSync(src)) {
    console.warn(`[copy-vendor] missing ${from}, skipped`);
    continue;
  }
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
}
console.log("[copy-vendor] done");
