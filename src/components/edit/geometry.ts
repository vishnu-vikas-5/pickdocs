// Geometry helpers for placing editor overlays over pdf.js-rendered pages.
export type M6 = number[];

export function mul(m1: M6, m2: M6): M6 {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

export function pt(m: M6, x: number, y: number): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

export function invert(m: M6): M6 {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/** Axis-aligned box (in viewport CSS px) of a user-space quad. */
export function quadBox(quad: number[], view: M6) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < quad.length; i += 2) {
    const [x, y] = pt(view, quad[i], quad[i + 1]);
    xs.push(x);
    ys.push(y);
  }
  const left = Math.min(...xs), top = Math.min(...ys);
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** Box of a user-space rectangle (x, y, w, h) in viewport CSS px. */
export function rectBox(x: number, y: number, w: number, h: number, view: M6) {
  return quadBox([x, y, x + w, y, x + w, y + h, x, y + h], view);
}

export const cssMatrix = (m: M6) => `matrix(${m.map((v) => (Math.abs(v) < 1e-9 ? 0 : v)).join(",")})`;

export function fontSizePt(matrix: M6, size: number) {
  return Math.abs(size) * Math.hypot(matrix[2], matrix[3]);
}
