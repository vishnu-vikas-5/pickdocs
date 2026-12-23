// Writes out/sw.js after `next build`, with the list of files to keep offline.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "out");

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const url = (p) => "/" + relative(out, p).split("\\").join("/");

const pages = ["/", "/edit-pdf", "/merge-pdf", "/compress-pdf", "/enhance-image", "/compress-image", "/image-details"];
const files = [
  ...walk(join(out, "_next", "static")),
  ...walk(join(out, "workers")),
  ...walk(join(out, "vendor", "qpdf")),
  ...walk(join(out, "vendor", "jsquash")),
  ...walk(join(out, "vendor", "pdfjs", "standard_fonts")),
  join(out, "vendor", "pdfjs", "pdf.worker.min.mjs"),
  ...walk(join(out, "icons")),
].map(url);
const precache = [...pages, "/manifest.webmanifest", ...files.filter((f) => !f.endsWith(".map"))];

let version;
try {
  version = execSync("git rev-parse --short HEAD", { cwd: root }).toString().trim();
} catch {
  version = String(Date.now());
}
version += "-" + Date.now().toString(36);

const tpl = readFileSync(join(root, "scripts", "sw-template.js"), "utf8");
writeFileSync(join(out, "sw.js"), tpl.replace("__VERSION__", version).replace("__PRECACHE__", JSON.stringify(precache)));
console.log(`sw.js: ${precache.length} files to keep offline (version ${version})`);
