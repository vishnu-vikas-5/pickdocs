// Browser pieces for PDF to Word: picture encoding, ink colours and page images.
import type { PDFPageProxy } from "pdfjs-dist";
import type { Box, ConvertHooks } from "@/core/convert/pdfToWord";

async function canvasBytes(c: HTMLCanvasElement | OffscreenCanvas, type: string, quality?: number) {
  const blob = "convertToBlob" in c ? await c.convertToBlob({ type, quality }) : await new Promise<Blob | null>((r) => (c as HTMLCanvasElement).toBlob(r, type, quality));
  if (!blob) throw new Error("A picture couldn't be saved.");
  return new Uint8Array(await blob.arrayBuffer());
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export const browserHooks: ConvertHooks = {
  async encodeImage(rgba, w, h) {
    const c = makeCanvas(w, h);
    const ctx = c.getContext("2d")!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
    let opaque = true;
    for (let i = 3; i < rgba.length; i += 4 * 7)
      if (rgba[i] < 250) {
        opaque = false;
        break;
      }
    // Photos go to JPEG to keep the Word file small; drawings and transparent pictures stay PNG.
    const photo = opaque && w * h > 40000;
    const bytes = await canvasBytes(c, photo ? "image/jpeg" : "image/png", 0.88);
    c.width = c.height = 0;
    return { bytes, ext: photo ? "jpeg" : "png" };
  },

  async sampleColors(page: PDFPageProxy, boxes: Box[]) {
    const scale = 2;
    const vp = page.getViewport({ scale });
    const c = makeCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, viewport: vp }).promise;
    const out = boxes.map((b) => {
      const x0 = Math.max(0, Math.floor(b.x * scale));
      const y0 = Math.max(0, Math.floor(b.y * scale));
      const w = Math.min(c.width - x0, Math.ceil(b.w * scale));
      const h = Math.min(c.height - y0, Math.ceil(b.h * scale));
      if (w < 1 || h < 1) return null;
      const d = ctx.getImageData(x0, y0, w, h).data;
      // The most common colour is the background; ink is what differs most from it.
      const counts = new Map<number, number>();
      for (let i = 0; i < d.length; i += 4) {
        const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      let bgKey = 0;
      let best = -1;
      for (const [k, n] of counts) if (n > best) [best, bgKey] = [n, k];
      const bg = [((bgKey >> 8) & 15) * 17, ((bgKey >> 4) & 15) * 17, (bgKey & 15) * 17];
      const ink: [number, number, number, number][] = [];
      for (let i = 0; i < d.length; i += 4) {
        const dist = Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);
        if (dist > 90) ink.push([dist, d[i], d[i + 1], d[i + 2]]);
      }
      if (ink.length < 3) return null;
      ink.sort((a, b) => b[0] - a[0]);
      const top = ink.slice(0, Math.max(3, Math.ceil(ink.length * 0.3)));
      const avg = [1, 2, 3].map((j) => Math.round(top.reduce((s, p) => s + p[j], 0) / top.length));
      if (avg.every((v) => v < 60)) return null; // black: leave Word's default
      return avg.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    });
    c.width = c.height = 0;
    return out;
  },

  async renderPage(page: PDFPageProxy, scale: number) {
    const vp = page.getViewport({ scale });
    const c = makeCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, viewport: vp }).promise;
    const bytes = await canvasBytes(c, "image/jpeg", 0.9);
    c.width = c.height = 0;
    return { bytes, ext: "jpeg" as const };
  },
};
