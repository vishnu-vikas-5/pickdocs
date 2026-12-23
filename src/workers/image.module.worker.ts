// Image processing worker (module worker). Decoding uses the browser's own
// decoders; encoding uses the open-source Squoosh codecs (mozjpeg, libwebp,
// oxipng) compiled to WebAssembly. Nothing leaves the device.
import encodeJpeg, { init as initJpeg } from "@jsquash/jpeg/encode";
import encodeWebp, { init as initWebp } from "@jsquash/webp/encode";
import encodePng, { init as initPng } from "@jsquash/png/encode";
import optimisePng, { init as initOxipng } from "@jsquash/oxipng/optimise";
import resizeImage, { initResize } from "@jsquash/resize";
import { expose, WorkerError } from "./expose";
import { applyAdjustments, cleanDocument, detectPage, warpQuad, type Adjustments, type Img, type Point } from "@/core/image/pixels";

const V = "/vendor/jsquash/";
const locateFile = (p: string) => V + p;
let ready: Promise<void> | null = null;
function codecs() {
  if (!ready)
    ready = Promise.all([
      initJpeg({ locateFile } as never),
      initWebp({ locateFile } as never),
      initPng(V + "squoosh_png_bg.wasm" as never),
      initOxipng(V + "squoosh_oxipng_bg.wasm" as never),
      initResize(V + "squoosh_resize_bg.wasm" as never),
    ]).then(() => undefined);
  return ready;
}

const MAX_PIXELS = 60_000_000;

async function decode(data: ArrayBuffer, type: string): Promise<Img> {
  const bmp = await createImageBitmap(new Blob([data], { type }));
  if (bmp.width * bmp.height > MAX_PIXELS) throw new WorkerError("This image is too large to process in the browser (over 60 megapixels).", "too-large");
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const id = g.getImageData(0, 0, c.width, c.height);
  return { data: id.data, width: id.width, height: id.height };
}

function toImageData(img: Img) {
  return new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
}

async function resize(img: Img, width: number, height: number): Promise<Img> {
  if (width === img.width && height === img.height) return img;
  await codecs();
  const out = await resizeImage(toImageData(img), { width, height, method: "lanczos3", fitMethod: "stretch", premultiply: true, linearRGB: true });
  return { data: out.data, width: out.width, height: out.height };
}

export type Format = "jpeg" | "png" | "webp";

/** JPEG has no transparency: put see-through pixels on white instead of black. */
function flattenOnWhite(img: Img): Img {
  const d = img.data;
  let any = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) { any = true; break; }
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

async function encode(img: Img, format: Format, quality: number, lossless = false): Promise<Uint8Array> {
  await codecs();
  const id = toImageData(format === "jpeg" ? flattenOnWhite(img) : img);
  if (format === "jpeg") return new Uint8Array(await encodeJpeg(id, { quality: Math.round(quality) }));
  if (format === "webp") return new Uint8Array(await encodeWebp(id, lossless ? { lossless: 1, quality: 100 } : { quality: Math.round(quality) }));
  const png = await encodePng(id);
  return new Uint8Array(await optimisePng(png, { level: 2, interlace: false }));
}

// Images opened in the Enhance tool, kept here so the page does not resend them.
const images = new Map<string, { full: Img; preview: Img }>();

interface DocOptions {
  quad?: Point[];
  mode?: "off" | "color" | "bw";
}

function pipeline(img: Img, adj: Adjustments, doc: DocOptions | undefined, scale: number): Img {
  let out = img;
  if (doc?.quad) out = warpQuad(out, doc.quad.map(([x, y]) => [x * scale, y * scale] as Point));
  out = applyAdjustments(out, adj);
  if (doc?.mode && doc.mode !== "off") out = cleanDocument(out, doc.mode);
  return out;
}

expose({
  async load(args: { id: string; data: ArrayBuffer; type: string }) {
    const full = await decode(args.data, args.type);
    const max = 1400;
    const s = Math.min(1, max / Math.max(full.width, full.height));
    const preview = s < 1 ? await resize(full, Math.round(full.width * s), Math.round(full.height * s)) : full;
    images.set(args.id, { full, preview });
    const pv = new Uint8ClampedArray(preview.data);
    return { value: { width: full.width, height: full.height, preview: { data: pv.buffer, width: preview.width, height: preview.height } }, transfer: [pv.buffer] };
  },

  async render(args: { id: string; adj: Adjustments; doc?: DocOptions }) {
    const im = images.get(args.id);
    if (!im) throw new WorkerError("Open the image again.", "state");
    const scale = im.preview.width / im.full.width;
    const out = pipeline(im.preview, args.adj, args.doc, scale);
    const buf = new Uint8ClampedArray(out.data).buffer;
    return { value: { data: buf, width: out.width, height: out.height }, transfer: [buf] };
  },

  async detect(args: { id: string }) {
    const im = images.get(args.id);
    if (!im) throw new WorkerError("Open the image again.", "state");
    const q = detectPage(im.preview);
    const s = im.full.width / im.preview.width;
    return { value: q ? q.map(([x, y]) => [x * s, y * s]) : null };
  },

  async exportEnhanced(args: { id: string; adj: Adjustments; doc?: DocOptions; upscale: boolean; format: Format; quality: number }, progress) {
    const im = images.get(args.id);
    if (!im) throw new WorkerError("Open the image again.", "state");
    progress(0.1, "Applying changes at full size");
    let out = pipeline(im.full, args.adj, args.doc, 1);
    if (args.upscale) {
      progress(0.5, "Upscaling 2×");
      if (out.width * out.height * 4 > MAX_PIXELS) throw new WorkerError("The image is too large to upscale in the browser.", "too-large");
      out = await resize(out, out.width * 2, out.height * 2);
    }
    progress(0.75, "Encoding");
    const bytes = await encode(out, args.format, args.quality);
    progress(1, "Done");
    return { value: { bytes: bytes.buffer, width: out.width, height: out.height }, transfer: [bytes.buffer] };
  },

  async compressImage(args: { data: ArrayBuffer; type: string; format: Format; quality: number; width?: number; height?: number; maxEdge?: number; targetBytes?: number; lossless?: boolean }, progress) {
    progress(0.05, "Reading the image");
    let img = await decode(args.data, args.type);
    const original = { width: img.width, height: img.height };
    if (args.maxEdge && Math.max(img.width, img.height) > args.maxEdge) {
      const s = args.maxEdge / Math.max(img.width, img.height);
      args.width = Math.max(1, Math.round(img.width * s));
      args.height = Math.max(1, Math.round(img.height * s));
    }
    if (args.width && args.height && (args.width !== img.width || args.height !== img.height)) {
      progress(0.2, "Resizing");
      img = await resize(img, args.width, args.height);
    }
    progress(0.4, "Compressing");
    let bytes: Uint8Array;
    let quality = args.quality;
    if (args.targetBytes && args.format !== "png") {
      // Binary search on quality for the best result under the target.
      let lo = 5, hi = 95;
      let best: Uint8Array | null = null;
      let bestQ = lo;
      for (let i = 0; i < 7; i++) {
        const q = Math.round((lo + hi) / 2);
        const b = await encode(img, args.format, q);
        progress(0.4 + (i / 7) * 0.55, "Finding the best quality for your target");
        if (b.length <= args.targetBytes) {
          best = b;
          bestQ = q;
          lo = q + 1;
        } else hi = q - 1;
        if (lo > hi) break;
      }
      bytes = best ?? (await encode(img, args.format, 5));
      quality = best ? bestQ : 5;
    } else bytes = await encode(img, args.format, quality, args.lossless);
    progress(1, "Done");
    return { value: { bytes: bytes.buffer, width: img.width, height: img.height, quality, original }, transfer: [bytes.buffer] };
  },

  async release(args: { id: string }) {
    images.delete(args.id);
    return { value: true };
  },
});
