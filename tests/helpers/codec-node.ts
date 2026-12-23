import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { ImageCodec } from "@/core/compress";

export const nodeCodec: ImageCodec = {
  async toJpeg(src, outW, outH, quality) {
    let source: Parameters<ReturnType<ReturnType<typeof createCanvas>["getContext"]>["drawImage"]>[0];
    if ("jpeg" in src) source = await loadImage(Buffer.from(src.jpeg));
    else {
      const c = createCanvas(src.width, src.height);
      const g = c.getContext("2d");
      const img = g.createImageData(src.width, src.height);
      for (let i = 0; i < src.width * src.height; i++) {
        img.data[i * 4] = src.rgb[i * 3];
        img.data[i * 4 + 1] = src.rgb[i * 3 + 1];
        img.data[i * 4 + 2] = src.rgb[i * 3 + 2];
        img.data[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      source = c;
    }
    const out = createCanvas(outW, outH);
    const g = out.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(source, 0, 0, outW, outH);
    return new Uint8Array(out.toBuffer("image/jpeg", Math.round(quality * 100)));
  },
};
