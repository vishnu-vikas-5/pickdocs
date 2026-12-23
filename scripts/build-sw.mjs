// Writes public/sw.js before `next build`, with the app files to keep offline.
// The hashed /_next/static chunks aren't known yet at this point, so the
// service worker finds them in each page's HTML when it installs.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(root, "public");

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const url = (p) => "/" + relative(pub, p).split("\\").join("/");

const pages = ["/", "/edit-pdf", "/merge-pdf", "/compress-pdf", "/split-pdf", "/pdf-to-images", "/images-to-pdf", "/stamp-pdf", "/watermark-pdf", "/pdf-to-word", "/word-to-pdf", "/enhance-image", "/compress-image", "/image-details", "/hide-text", "/watermark-image"];
const files = [
  ...walk(join(pub, "workers")),
  ...walk(join(pub, "vendor", "qpdf")),
  ...walk(join(pub, "vendor", "jsquash")),
  ...walk(join(pub, "vendor", "pdfjs", "standard_fonts")),
  join(pub, "vendor", "pdfjs", "pdf.worker.min.mjs"),
  ...walk(join(pub, "icons")),
].map(url);

let version;
try {
  version = execSync("git rev-parse --short HEAD", { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
} catch {
  version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev";
}
version += "-" + Date.now().toString(36);

const tpl = readFileSync(join(root, "scripts", "sw-template.js"), "utf8");
writeFileSync(
  join(pub, "sw.js"),
  tpl.replace("__VERSION__", version).replace("__PAGES__", JSON.stringify(pages)).replace("__PRECACHE__", JSON.stringify(["/manifest.webmanifest", ...files])),
);
console.log(`sw.js: ${pages.length} pages and ${files.length + 1} files to keep offline (version ${version})`);
