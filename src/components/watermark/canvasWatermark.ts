// Draws a text or logo watermark onto a canvas, for photos.
import type { WmState } from "./controls";

const FACES: [string, string, string][] = [
  ["PD Sans", "arimo-regular.ttf", "400"],
  ["PD Sans", "arimo-bold.ttf", "700"],
  ["PD Serif", "tinos-regular.ttf", "400"],
  ["PD Serif", "tinos-bold.ttf", "700"],
  ["PD Mono", "cousine-regular.ttf", "400"],
  ["PD Mono", "cousine-bold.ttf", "700"],
  ["PD Tamil", "noto-sans-tamil-regular.ttf", "400"],
  ["PD Tamil", "noto-sans-tamil-bold.ttf", "700"],
  ["PD Deva", "noto-sans-devanagari-regular.ttf", "400"],
  ["PD Deva", "noto-sans-devanagari-bold.ttf", "700"],
];
let loading: Promise<void> | null = null;

/** Loads the bundled fonts once, so photos look the same on every device. */
export function loadWatermarkFonts() {
  if (!loading) {
    loading = Promise.all(
      FACES.map(async ([family, file, weight]) => {
        const face = new FontFace(family, `url(/vendor/fonts/${file})`, { weight });
        await face.load();
        document.fonts.add(face);
      }),
    ).then(() => undefined);
  }
  return loading;
}

const FAMILY = { sans: "PD Sans", serif: "PD Serif", mono: "PD Mono" };

export function drawWatermark(ctx: CanvasRenderingContext2D, w: number, h: number, s: WmState, logo: ImageBitmap | null) {
  let bw: number;
  let bh: number;
  const fontPx = Math.max(6, (s.size / 100) * w);
  if (s.kind === "text") {
    ctx.font = `${s.bold ? 700 : 400} ${fontPx}px "${FAMILY[s.family]}", "PD Tamil", "PD Deva", sans-serif`;
    bw = ctx.measureText(s.text).width;
    bh = fontPx * 0.8;
  } else {
    if (!logo) return;
    bw = Math.max(4, (s.logoScale / 100) * w);
    bh = (bw * logo.height) / logo.width;
  }
  const a = (s.angle * Math.PI) / 180;
  // Canvas y grows downwards, so turn the other way to match the PDF tool.
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const ow = Math.abs(bw * cos) + Math.abs(bh * sin);
  const oh = Math.abs(bw * sin) + Math.abs(bh * cos);
  const margin = Math.round(Math.min(w, h) * 0.04);

  const centres: [number, number][] = [];
  if (s.tile) {
    const gap = Math.max(8, Math.max(ow, oh) * (s.gap / 100));
    const sx = ow + gap;
    const sy = oh + gap;
    let row = 0;
    for (let y = -sy; y < h + sy; y += sy, row++) for (let x = -sx + (row % 2 ? sx / 2 : 0); x < w + sx; x += sx) centres.push([x, y]);
  } else {
    const [v, hz] = s.position === "center" ? ["middle", "center"] : s.position.split("-");
    const cx = hz === "left" ? margin + ow / 2 : hz === "right" ? w - margin - ow / 2 : w / 2;
    const cy = v === "top" ? margin + oh / 2 : v === "bottom" ? h - margin - oh / 2 : h / 2;
    centres.push([cx, cy]);
  }

  ctx.save();
  ctx.globalAlpha = s.opacity / 100;
  ctx.fillStyle = s.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const [cx, cy] of centres) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-a);
    if (s.kind === "text") ctx.fillText(s.text, 0, 0);
    else if (logo) ctx.drawImage(logo, -bw / 2, -bh / 2, bw, bh);
    ctx.restore();
  }
  ctx.restore();
}
