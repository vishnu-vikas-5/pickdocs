import { createRequire } from "node:module";
import type { QpdfInstance } from "@/core/qpdf";

const require = createRequire(import.meta.url);

let inst: Promise<QpdfInstance> | null = null;
export function nodeQpdf(): Promise<QpdfInstance> {
  if (!inst) {
    const createModule = require("@neslinesli93/qpdf-wasm");
    const wasm = require.resolve("@neslinesli93/qpdf-wasm/dist/qpdf.wasm");
    inst = createModule({ locateFile: () => wasm, noInitialRun: true });
  }
  return inst!;
}
