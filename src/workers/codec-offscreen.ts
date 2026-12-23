import type { ImageCodec } from "@/core/compress";

/** JPEG encoding with OffscreenCanvas, available in workers in current browsers. */
export const offscreenCodec: ImageCodec = {
  async toJpeg(src, outW, outH, quality) {
    if (typeof OffscreenCanvas === "undefined") throw new Error("OffscreenCanvas is not available");
    let source: CanvasImageSource;
    if ("jpeg" in src) {
      source = await createImageBitmap(new Blob([src.jpeg as BlobPart], { type: "image/jpeg" }));
    } else {
      const rgba = new Uint8ClampedArray(src.width * src.height * 4);
      for (let i = 0, j = 0; i < src.width * src.height; i++, j += 3) {
        rgba[i * 4] = src.rgb[j];
        rgba[i * 4 + 1] = src.rgb[j + 1];
        rgba[i * 4 + 2] = src.rgb[j + 2];
        rgba[i * 4 + 3] = 255;
      }
      source = await createImageBitmap(new ImageData(rgba, src.width, src.height));
    }
    const canvas = new OffscreenCanvas(outW, outH);
    const g = canvas.getContext("2d")!;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(source, 0, 0, outW, outH);
    (source as ImageBitmap).close?.();
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return new Uint8Array(await blob.arrayBuffer());
  },
};
