// Renders PDF pages with pdf.js in Node (via @napi-rs/canvas) for pixel comparison.
import { createCanvas } from "@napi-rs/canvas";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const pdfjsDir = dirname(require.resolve("pdfjs-dist/package.json"));

type PdfJs = typeof import("pdfjs-dist");
let pdfjs: Promise<PdfJs> | null = null;
function load(): Promise<PdfJs> {
  if (!pdfjs) pdfjs = import(pathToFileURL(join(pdfjsDir, "legacy/build/pdf.mjs")).href) as Promise<PdfJs>;
  return pdfjs;
}

export interface Rendered {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  /** Maps PDF user space to device pixels. */
  transform: number[];
}

export async function renderPages(bytes: Uint8Array, scale = 2): Promise<Rendered[]> {
  const lib = await load();
  const doc = await lib.getDocument({
    data: bytes.slice(),
    standardFontDataUrl: join(pdfjsDir, "standard_fonts") + "/",
    cMapUrl: join(pdfjsDir, "cmaps") + "/",
    cMapPacked: true,
    wasmUrl: join(pdfjsDir, "wasm") + "/",
    verbosity: 0,
  }).promise;
  const out: Rendered[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    out.push({ width: canvas.width, height: canvas.height, data: img.data, transform: viewport.transform });
  }
  await doc.loadingTask.destroy();
  return out;
}

export function quadToBox(quad: number[], t: number[], margin: number) {
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < quad.length; i += 2) {
    const x = quad[i], y = quad[i + 1];
    xs.push(t[0] * x + t[2] * y + t[4]);
    ys.push(t[1] * x + t[3] * y + t[5]);
  }
  return { x0: Math.floor(Math.min(...xs)) - margin, y0: Math.floor(Math.min(...ys)) - margin, x1: Math.ceil(Math.max(...xs)) + margin, y1: Math.ceil(Math.max(...ys)) + margin };
}

/** Counts differing pixels outside the given device-space boxes. */
export function diffOutside(a: Rendered, b: Rendered, boxes: { x0: number; y0: number; x1: number; y1: number }[]) {
  if (a.width !== b.width || a.height !== b.height) return { outside: Infinity, inside: 0 };
  let outside = 0, inside = 0;
  const where = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2] && a.data[i + 3] === b.data[i + 3]) continue;
      const inBox = boxes.some((bx) => x >= bx.x0 && x <= bx.x1 && y >= bx.y0 && y <= bx.y1);
      if (inBox) inside++;
      else {
        outside++;
        where.x0 = Math.min(where.x0, x);
        where.y0 = Math.min(where.y0, y);
        where.x1 = Math.max(where.x1, x);
        where.y1 = Math.max(where.y1, y);
      }
    }
  }
  return { outside, inside, where };
}
