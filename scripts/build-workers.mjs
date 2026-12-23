// Bundles every src/workers/*.worker.ts into public/workers/*.js with esbuild.
// Workers are built outside of Next's bundler so they stay plain, self-contained
// classic scripts that work the same in every browser and under every bundler.
import { build } from "esbuild";
import { readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "src", "workers");
const outDir = join(root, "public", "workers");
const watch = process.argv.includes("--watch");

// *.worker.ts → classic (IIFE) workers; *.module.worker.ts → module (ESM) workers.
const files = readdirSync(srcDir).filter((f) => f.endsWith(".worker.ts"));
const entryPoints = files.filter((f) => !f.endsWith(".module.worker.ts")).map((f) => join(srcDir, f));
const moduleEntryPoints = files.filter((f) => f.endsWith(".module.worker.ts")).map((f) => join(srcDir, f));

rmSync(outDir, { recursive: true, force: true });

const options = {
  entryPoints,
  outdir: outDir,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: !watch,
  sourcemap: false,
  // Emscripten glue references Node modules inside Node-only branches.
  external: ["fs", "path", "crypto", "module", "url", "worker_threads"],
  entryNames: "[name]",
  logLevel: "info",
  alias: { "@": join(root, "src") },
};

const moduleOptions = { ...options, entryPoints: moduleEntryPoints, format: "esm", target: ["es2022"] };

if (watch) {
  const { context } = await import("esbuild");
  await (await context(options)).watch();
  if (moduleEntryPoints.length) await (await context(moduleOptions)).watch();
} else {
  await build(options);
  if (moduleEntryPoints.length) await build(moduleOptions);
}
