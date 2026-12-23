// Encoding and resizing with the Squoosh codecs (jSquash, Apache-2.0):
// mozjpeg, libwebp, oxipng and a Lanczos resizer, all WebAssembly.
// The caller supplies how the WebAssembly is loaded (URLs in the browser,
// files in tests), so the same code runs in both places.
import encodeJpeg from "@jsquash/jpeg/encode";
import encodeWebp from "@jsquash/webp/encode";
import encodePng from "@jsquash/png/encode";
import optimisePng from "@jsquash/oxipng/optimise";
import resizeImage from "@jsquash/resize";
import type { Img } from "./pixels";

export type Format = "jpeg" | "png" | "webp";

let ready: Promise<void> | null = null;
let initFn: (() => Promise<void>) | null = null;

/** Registers how the codecs are initialised; called once by the worker or a test. */
export function setCodecInit(fn: () => Promise<void>) {
  initFn = fn;
  ready = null;
}
function codecs() {
  if (!ready) ready = initFn ? initFn() : Promise.resolve();
  return ready;
}

function toImageData(img: Img) {
  const data = new Uint8ClampedArray(img.data);
  if (typeof ImageData !== "undefined") return new ImageData(data, img.width, img.height);
  return { data, width: img.width, height: img.height, colorSpace: "srgb" } as unknown as ImageData;
}

/** JPEG has no transparency: put see-through pixels on white instead of black. */
export function flattenOnWhite(img: Img): Img {
  const d = img.data;
  let any = false;
  for (let i = 3; i < d.length; i += 4)
    if (d[i] < 255) {
      any = true;
      break;
    }
  if (!any) return img;
  const out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    out[i] = d[i] * a + 255 * (1 - a);
    out[i + 1] = d[i + 1] * a + 255 * (1 - a);
    out[i + 2] = d[i + 2] * a + 255 * (1 - a);
    out[i + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

export async function resize(img: Img, width: number, height: number): Promise<Img> {
  if (width === img.width && height === img.height) return img;
  await codecs();
  const out = await resizeImage(toImageData(img), { width, height, method: "lanczos3", fitMethod: "stretch", premultiply: true, linearRGB: true });
  return { data: out.data, width: out.width, height: out.height };
}

export async function encode(img: Img, format: Format, quality: number, lossless = false): Promise<Uint8Array> {
  await codecs();
  const id = toImageData(format === "jpeg" ? flattenOnWhite(img) : img);
  if (format === "jpeg") return new Uint8Array(await encodeJpeg(id, { quality: Math.round(quality) }));
  if (format === "webp") return new Uint8Array(await encodeWebp(id, lossless ? { lossless: 1, quality: 100 } : { quality: Math.round(quality) }));
  const png = await encodePng(id);
  return new Uint8Array(await optimisePng(png, { level: 2, interlace: false }));
}

export interface CompressPixelsOptions {
  format: Format;
  quality: number;
  width?: number;
  height?: number;
  maxEdge?: number;
  targetBytes?: number;
  lossless?: boolean;
}

export interface CompressPixelsResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  quality: number;
  original: { width: number; height: number };
}

/** Resizes (optionally) and encodes; with a target size, finds the highest quality that fits. */
export async function compressPixels(input: Img, opts: CompressPixelsOptions, progress: (f: number, label: string) => void = () => {}): Promise<CompressPixelsResult> {
  let img = input;
  const original = { width: img.width, height: img.height };
  let { width, height } = opts;
  if (opts.maxEdge && Math.max(img.width, img.height) > opts.maxEdge) {
    const s = opts.maxEdge / Math.max(img.width, img.height);
    width = Math.max(1, Math.round(img.width * s));
    height = Math.max(1, Math.round(img.height * s));
  }
  if (width && height && (width !== img.width || height !== img.height)) {
    progress(0.2, "Resizing");
    img = await resize(img, width, height);
  }
  progress(0.4, "Compressing");
  let bytes: Uint8Array;
  let quality = opts.quality;
  if (opts.targetBytes && opts.format !== "png") {
    let lo = 5,
      hi = 95;
    let best: Uint8Array | null = null;
    let bestQ = lo;
    for (let i = 0; i < 7 && lo <= hi; i++) {
      const q = Math.round((lo + hi) / 2);
      const b = await encode(img, opts.format, q);
      progress(0.4 + ((i + 1) / 7) * 0.55, "Finding the best quality for your target");
      if (b.length <= opts.targetBytes) {
        best = b;
        bestQ = q;
        lo = q + 1;
      } else hi = q - 1;
    }
    bytes = best ?? (await encode(img, opts.format, 5));
    quality = best ? bestQ : 5;
  } else bytes = await encode(img, opts.format, quality, opts.lossless);
  progress(1, "Done");
  return { bytes, width: img.width, height: img.height, quality, original };
}
