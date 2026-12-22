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

const entryPoints = readdirSync(srcDir)
  .filter((f) => f.endsWith(".worker.ts"))
  .map((f) => join(srcDir, f));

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

if (watch) {
  const { context } = await import("esbuild");
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
