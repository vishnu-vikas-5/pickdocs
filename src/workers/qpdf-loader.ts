import createModule from "@neslinesli93/qpdf-wasm";
import type { QpdfInstance } from "@/core/qpdf";

let instance: Promise<QpdfInstance> | null = null;

/** Loads the qpdf WebAssembly module once per worker. */
export function loadQpdf(): Promise<QpdfInstance> {
  if (!instance) {
    instance = (createModule as unknown as (o: object) => Promise<QpdfInstance>)({
      locateFile: () => "/vendor/qpdf/qpdf.wasm",
      noInitialRun: true,
    }).catch((err: unknown) => {
      instance = null;
      throw err;
    });
  }
  return instance;
}
