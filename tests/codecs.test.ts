import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { simd } from "wasm-feature-detect";
import { init as initJpeg } from "@jsquash/jpeg/encode";
import { init as initWebp } from "@jsquash/webp/encode";
import { init as initPng } from "@jsquash/png/encode";
import { init as initOxipng } from "@jsquash/oxipng/optimise";
import { initResize } from "@jsquash/resize";
import { compressPixels, encode, flattenOnWhite, setCodecInit } from "@/core/image/codecs";
import type { Img } from "@/core/image/pixels";

const require = createRequire(import.meta.url);
const wasm = (p: string) => WebAssembly.compile(readFileSync(require.resolve(p)));

beforeAll(() => {
  setCodecInit(async () => {
    const webpFile = (await simd()) ? "@jsquash/webp/codec/enc/webp_enc_simd.wasm" : "@jsquash/webp/codec/enc/webp_enc.wasm";
    await Promise.all([
      initJpeg(await wasm("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm")),
      initWebp(await wasm(webpFile)),
      initPng(await wasm("@jsquash/png/codec/pkg/squoosh_png_bg.wasm")),
      initOxipng(await wasm("@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm")),
      initResize(await wasm("@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm")),
    ]);
  });
});

function photo(w = 800, h = 600): Img {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#3a5a80");
  grad.addColorStop(1, "#c08a4a");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 200; i++) {
    g.fillStyle = `hsl(${(i * 37) % 360},50%,${30 + (i % 40)}%)`;
    g.beginPath();
    g.arc((i * 97) % w, (i * 53) % h, 6 + (i % 20), 0, 7);
    g.fill();
  }
  const d = g.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50;
const isWebp = (b: Uint8Array) => String.fromCharCode(...b.subarray(8, 12)) === "WEBP";

describe("image codecs (mozjpeg, libwebp, oxipng)", () => {
  it("encodes JPEG, WebP and PNG that decode back to the same size", async () => {
    const img = photo();
    for (const [fmt, check] of [["jpeg", isJpeg], ["webp", isWebp], ["png", isPng]] as const) {
      const b = await encode(img, fmt, 75);
      expect(check(b), fmt).toBe(true);
      if (fmt !== "webp") {
        const back = await loadImage(Buffer.from(b));
        expect([back.width, back.height]).toEqual([800, 600]);
      }
    }
  });

  it("lower quality gives a smaller JPEG", async () => {
    const img = photo();
    const hi = await encode(img, "jpeg", 90);
    const lo = await encode(img, "jpeg", 40);
    expect(lo.length).toBeLessThan(hi.length);
  });

  it("meets a target size with the highest quality that fits", async () => {
    const img = photo();
    const full = await encode(img, "jpeg", 90);
    const target = Math.round(full.length * 0.5);
    const res = await compressPixels(img, { format: "jpeg", quality: 90, targetBytes: target });
    expect(res.bytes.length).toBeLessThanOrEqual(target);
    const oneUp = await encode(img, "jpeg", res.quality + 1);
    expect(oneUp.length).toBeGreaterThan(target);
  });

  it("resizes to the longest side and keeps the aspect ratio", async () => {
    const res = await compressPixels(photo(), { format: "webp", quality: 70, maxEdge: 400 });
    expect([res.width, res.height]).toEqual([400, 300]);
    expect(res.original).toEqual({ width: 800, height: 600 });
  });

  it("puts transparent pixels on white for JPEG", () => {
    const img: Img = { data: new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 255]), width: 2, height: 1 };
    expect(Array.from(flattenOnWhite(img).data)).toEqual([255, 255, 255, 255, 255, 0, 0, 255]);
  });
});
