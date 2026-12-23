// Pixel operations for Enhance image. They work on RGBA buffers and run in a
// worker; nothing here talks to the network.

export interface Img {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Adjustments {
  auto: boolean;
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  sharpness: number; // 0..100
  denoise: number; // 0..100
  warmth: number; // -100..100 (manual white balance)
}

export const NO_ADJUSTMENTS: Adjustments = { auto: false, brightness: 0, contrast: 0, saturation: 0, sharpness: 0, denoise: 0, warmth: 0 };

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function cloneImg(img: Img): Img {
  return { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height };
}

/** Per-channel levels stretch (0.5% clip) plus grey-world white balance. */
export function autoEnhance(img: Img): Img {
  const { data } = img;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const n = data.length / 4;
  let sr = 0, sg = 0, sb = 0;
  for (let i = 0; i < data.length; i += 4) {
    hist[0][data[i]]++;
    hist[1][data[i + 1]]++;
    hist[2][data[i + 2]]++;
    sr += data[i];
    sg += data[i + 1];
    sb += data[i + 2];
  }
  const clip = n * 0.005;
  const bounds = hist.map((h) => {
    let lo = 0, hi = 255, acc = 0;
    while (lo < 255 && (acc += h[lo]) <= clip) lo++;
    acc = 0;
    while (hi > 0 && (acc += h[hi]) <= clip) hi--;
    if (hi - lo < 32) return [0, 255];
    return [lo, hi];
  });
  // Grey-world gains, limited so strongly coloured scenes are not ruined.
  const avg = (sr + sg + sb) / 3 / n || 1;
  const gains = [sr, sg, sb].map((s) => Math.min(1.25, Math.max(0.8, avg / (s / n || 1))));
  const luts = bounds.map(([lo, hi], c) => {
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = clamp(((v - lo) / (hi - lo)) * 255 * gains[c]);
    return lut;
  });
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = luts[0][data[i]];
    out[i + 1] = luts[1][data[i + 1]];
    out[i + 2] = luts[2][data[i + 2]];
    out[i + 3] = data[i + 3];
  }
  return { data: out, width: img.width, height: img.height };
}

function boxBlur(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const tmp = new Float32Array(src.length);
  const out = new Uint8ClampedArray(src.length);
  const k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[(y * w + Math.min(w - 1, Math.max(0, x))) * 4 + c];
      for (let x = 0; x < w; x++) {
        tmp[(y * w + x) * 4 + c] = acc / k;
        const add = Math.min(w - 1, x + r + 1), sub = Math.max(0, x - r);
        acc += src[(y * w + add) * 4 + c] - src[(y * w + sub) * 4 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[(Math.min(h - 1, Math.max(0, y)) * w + x) * 4 + c];
      for (let y = 0; y < h; y++) {
        out[(y * w + x) * 4 + c] = acc / k;
        const add = Math.min(h - 1, y + r + 1), sub = Math.max(0, y - r);
        acc += tmp[(add * w + x) * 4 + c] - tmp[(sub * w + x) * 4 + c];
      }
    }
  }
  for (let i = 3; i < src.length; i += 4) out[i] = src[i];
  return out;
}

/** Applies all adjustments in a fixed order: auto, white balance, brightness/contrast, saturation, denoise, sharpen. */
export function applyAdjustments(input: Img, a: Adjustments): Img {
  let img = a.auto ? autoEnhance(input) : cloneImg(input);
  const d = img.data;
  const b = (a.brightness / 100) * 64;
  const c = a.contrast >= 0 ? 1 + a.contrast / 50 : 1 + a.contrast / 100;
  const s = 1 + a.saturation / 100;
  const warmR = 1 + a.warmth / 400, warmB = 1 - a.warmth / 400;
  if (a.brightness || a.contrast || a.saturation || a.warmth) {
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] * warmR, g = d[i + 1], bl = d[i + 2] * warmB;
      r = (r - 128) * c + 128 + b;
      g = (g - 128) * c + 128 + b;
      bl = (bl - 128) * c + 128 + b;
      if (s !== 1) {
        const l = 0.299 * r + 0.587 * g + 0.114 * bl;
        r = l + (r - l) * s;
        g = l + (g - l) * s;
        bl = l + (bl - l) * s;
      }
      d[i] = clamp(r);
      d[i + 1] = clamp(g);
      d[i + 2] = clamp(bl);
    }
  }
  if (a.denoise > 0) {
    // Edge-aware smoothing: blend towards a blur only where neighbours are similar.
    const blur = boxBlur(d, img.width, img.height, 1 + Math.round(a.denoise / 50));
    const strength = a.denoise / 100;
    const threshold = 18 + a.denoise * 0.3;
    for (let i = 0; i < d.length; i += 4) {
      const diff = Math.abs(d[i] - blur[i]) + Math.abs(d[i + 1] - blur[i + 1]) + Math.abs(d[i + 2] - blur[i + 2]);
      const w = diff < threshold ? strength : strength * Math.max(0, 1 - (diff - threshold) / threshold);
      d[i] = d[i] + (blur[i] - d[i]) * w;
      d[i + 1] = d[i + 1] + (blur[i + 1] - d[i + 1]) * w;
      d[i + 2] = d[i + 2] + (blur[i + 2] - d[i + 2]) * w;
    }
  }
  if (a.sharpness > 0) {
    // Unsharp mask.
    const blur = boxBlur(d, img.width, img.height, 1);
    const amount = (a.sharpness / 100) * 1.5;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = clamp(d[i] + (d[i] - blur[i]) * amount);
      d[i + 1] = clamp(d[i + 1] + (d[i + 1] - blur[i + 1]) * amount);
      d[i + 2] = clamp(d[i + 2] + (d[i + 2] - blur[i + 2]) * amount);
    }
  }
  img = { data: d, width: img.width, height: img.height };
  return img;
}

// ---- document mode ---------------------------------------------------------

export type Point = [number, number];

/** Solves the homography that maps the unit square corners to the given quad. */
function homography(q: Point[]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let a, b, c, d, e, f, g, h;
  if (dx3 === 0 && dy3 === 0) {
    a = x1 - x0; b = x2 - x1; c = x0;
    d = y1 - y0; e = y2 - y1; f = y0;
    g = 0; h = 0;
  } else {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
    a = x1 - x0 + g * x1; b = x3 - x0 + h * x3; c = x0;
    d = y1 - y0 + g * y1; e = y3 - y0 + h * y3; f = y0;
  }
  return [a, b, c, d, e, f, g, h];
}

/**
 * Straightens a photographed page: maps the quad (top-left, top-right,
 * bottom-right, bottom-left) to an upright rectangle with bilinear sampling.
 */
export function warpQuad(img: Img, quad: Point[], outW?: number, outH?: number): Img {
  const [tl, tr, br, bl] = quad;
  const wTop = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
  const wBot = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const hL = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  const hR = Math.hypot(br[0] - tr[0], br[1] - tr[1]);
  const W = outW ?? Math.round(Math.max(wTop, wBot));
  const H = outH ?? Math.round(Math.max(hL, hR));
  // homography from unit square (u,v) to source; corner order for solver: (0,0),(1,0),(1,1),(0,1)
  const [a, b, c, d, e, f, g, h] = homography([tl, tr, br, bl]);
  const out = new Uint8ClampedArray(W * H * 4);
  const sw = img.width, sh = img.height, src = img.data;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const den = g * u + h * v + 1;
      const sx = (a * u + b * v + c) / den - 0.5;
      const sy = (d * u + e * v + f) / den - 0.5;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const fx = sx - x0, fy = sy - y0;
      const o = (y * W + x) * 4;
      for (let ch = 0; ch < 4; ch++) {
        const p = (xx: number, yy: number) => src[(Math.min(sh - 1, Math.max(0, yy)) * sw + Math.min(sw - 1, Math.max(0, xx))) * 4 + ch];
        out[o + ch] = (p(x0, y0) * (1 - fx) + p(x0 + 1, y0) * fx) * (1 - fy) + (p(x0, y0 + 1) * (1 - fx) + p(x0 + 1, y0 + 1) * fx) * fy;
      }
    }
  }
  return { data: out, width: W, height: H };
}

/** Finds a likely page outline: the extreme points of the bright region. Returns null when unsure. */
export function detectPage(img: Img): Point[] | null {
  const { data, width: w, height: h } = img;
  let sum = 0;
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    lum[p] = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) | 0;
    sum += lum[p];
  }
  const mean = sum / (w * h);
  const thr = Math.min(235, mean + 20);
  let tl: Point | null = null, tr: Point | null = null, br: Point | null = null, bl: Point | null = null;
  let tlS = Infinity, trS = -Infinity, brS = -Infinity, blS = Infinity;
  let count = 0;
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      if (lum[y * w + x] < thr) continue;
      count++;
      if (x + y < tlS) { tlS = x + y; tl = [x, y]; }
      if (x - y > trS) { trS = x - y; tr = [x, y]; }
      if (x + y > brS) { brS = x + y; br = [x, y]; }
      if (x - y < blS) { blS = x - y; bl = [x, y]; }
    }
  const share = count / ((w * h) / 4);
  if (!tl || !tr || !br || !bl || share < 0.2 || share > 0.97) return null;
  return [tl, tr, br, bl];
}

/** Cleans a page photo: flattens uneven lighting; optionally converts to crisp black and white. */
export function cleanDocument(img: Img, mode: "color" | "bw"): Img {
  const { width: w, height: h } = img;
  const r = Math.max(8, Math.round(Math.min(w, h) / 30));
  const bg = boxBlur(boxBlur(img.data, w, h, r), w, h, r);
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < out.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = (img.data[i + c] / Math.max(1, bg[i + c])) * 255;
      out[i + c] = clamp((v - 20) * 1.15);
    }
    out[i + 3] = 255;
  }
  if (mode === "bw") {
    for (let i = 0; i < out.length; i += 4) {
      const l = out[i] * 0.299 + out[i + 1] * 0.587 + out[i + 2] * 0.114;
      const v = l > 170 ? 255 : l < 110 ? 0 : clamp((l - 110) * 4.25);
      out[i] = out[i + 1] = out[i + 2] = v;
    }
  }
  return { data: out, width: w, height: h };
}
