// Image processing worker (module worker). Decoding uses the browser's own
// decoders; encoding uses the open-source Squoosh codecs (mozjpeg, libwebp,
// oxipng) compiled to WebAssembly. Nothing leaves the device.
import { init as initJpeg } from "@jsquash/jpeg/encode";
import { init as initWebp } from "@jsquash/webp/encode";
import { init as initPng } from "@jsquash/png/encode";
import { init as initOxipng } from "@jsquash/oxipng/optimise";
import { initResize } from "@jsquash/resize";
import { expose, WorkerError } from "./expose";
import { applyAdjustments, cleanDocument, detectPage, warpQuad, type Adjustments, type Img, type Point } from "@/core/image/pixels";
import { compressPixels, encode, resize, setCodecInit, type Format } from "@/core/image/codecs";
import { capacityBytes, hideText, inspect, revealText, StegoError } from "@/core/image/stego";

const V = "/vendor/jsquash/";
const locateFile = (p: string) => V + p;
setCodecInit(async () => {
  await Promise.all([
    initJpeg({ locateFile } as never),
    initWebp({ locateFile } as never),
    initPng((V + "squoosh_png_bg.wasm") as never),
    initOxipng((V + "squoosh_oxipng_bg.wasm") as never),
    initResize((V + "squoosh_resize_bg.wasm") as never),
  ]);
});

const MAX_PIXELS = 60_000_000;

async function decode(data: ArrayBuffer, type: string, exact = false): Promise<Img> {
  const blob = new Blob([data], { type });
  // For hidden messages every value must come through untouched.
  const bmp = exact ? await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" }) : await createImageBitmap(blob);
  if (bmp.width * bmp.height > MAX_PIXELS) throw new WorkerError("This image is too large to process in the browser (over 60 megapixels).", "too-large");
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const id = g.getImageData(0, 0, c.width, c.height);
  return { data: id.data, width: id.width, height: id.height };
}

// Pictures opened in the hide-a-message tool.
const stego = new Map<string, Img>();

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
    const bytes = (await encode(out, args.format, args.quality)).slice();
    progress(1, "Done");
    return { value: { bytes: bytes.buffer, width: out.width, height: out.height }, transfer: [bytes.buffer] };
  },

  async compressImage(args: { data: ArrayBuffer; type: string; format: Format; quality: number; width?: number; height?: number; maxEdge?: number; targetBytes?: number; lossless?: boolean }, progress) {
    progress(0.05, "Reading the image");
    const img = await decode(args.data, args.type);
    const res = await compressPixels(img, args, progress);
    const buf = res.bytes.slice().buffer;
    return { value: { bytes: buf, width: res.width, height: res.height, quality: res.quality, original: res.original }, transfer: [buf] };
  },

  async stegoOpen(args: { id: string; data: ArrayBuffer; type: string }) {
    const img = await decode(args.data, args.type, true);
    stego.set(args.id, img);
    return { value: { width: img.width, height: img.height, capacity: capacityBytes(img), hidden: inspect(img) } };
  },

  async stegoHide(args: { id: string; text: string; password?: string }, progress) {
    const img = stego.get(args.id);
    if (!img) throw new WorkerError("Open the picture again.", "state");
    progress(0.2, args.password ? "Locking the message with your password" : "Hiding the message");
    let data;
    try {
      data = await hideText(img, args.text, args.password);
    } catch (err) {
      if (err instanceof StegoError) throw new WorkerError(err.message, err.code);
      throw err;
    }
    progress(0.6, "Saving as PNG");
    const bytes = (await encode({ data, width: img.width, height: img.height }, "png", 100)).slice();
    progress(1, "Done");
    return { value: { bytes: bytes.buffer }, transfer: [bytes.buffer] };
  },

  async stegoReveal(args: { id: string; password?: string }) {
    const img = stego.get(args.id);
    if (!img) throw new WorkerError("Open the picture again.", "state");
    try {
      return { value: { text: await revealText(img, args.password) } };
    } catch (err) {
      if (err instanceof StegoError) throw new WorkerError(err.message, err.code);
      throw err;
    }
  },

  async release(args: { id: string }) {
    stego.delete(args.id);
    images.delete(args.id);
    return { value: true };
  },
});
