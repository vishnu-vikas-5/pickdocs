import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;
const base = (p: P) => ({
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  ...p,
});

export const IconEdit = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 17l1-3 5.5-5.5 2 2L11 16z" /></svg>
);
export const IconMerge = (p: P) => (
  <svg {...base(p)}><rect x="3" y="4" width="7" height="9" rx="1.5" /><rect x="14" y="4" width="7" height="9" rx="1.5" /><path d="M6.5 13v3a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-3" /><path d="M12 18v3" /></svg>
);
export const IconCompress = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M12 8v4m0 0-2-2m2 2 2-2" /><path d="M12 18v-3m0 0-2 2m2-2 2 2" /></svg>
);
export const IconSparkle = (p: P) => (
  <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M8 15l3-3 2 2 3-3 3 3" /><path d="M17 2v3m-1.5-1.5h3" /></svg>
);
export const IconImageSmall = (p: P) => (
  <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="M21 16l-5-5-6 6" /><path d="M14 2h7v7" /></svg>
);
export const IconInfo = (p: P) => (
  <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M12 11v5" /><path d="M12 8h.01" /></svg>
);
export const IconLock = (p: P) => (
  <svg {...base(p)}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
);
export const IconUpload = (p: P) => (
  <svg {...base(p)}><path d="M12 16V4m0 0-4 4m4-4 4 4" /><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>
);
export const IconRotate = (p: P) => (
  <svg {...base(p)}><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></svg>
);
export const IconTrash = (p: P) => (
  <svg {...base(p)}><path d="M4 7h16" /><path d="M10 11v6m4-6v6" /><path d="M6 7l1 13h10l1-13" /><path d="M9 7V4h6v3" /></svg>
);
export const IconDownload = (p: P) => (
  <svg {...base(p)}><path d="M12 4v12m0 0-4-4m4 4 4-4" /><path d="M4 18v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1" /></svg>
);
export const IconSun = (p: P) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
export const IconMoon = (p: P) => (
  <svg {...base(p)}><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" /></svg>
);
export const IconGrip = (p: P) => (
  <svg {...base(p)}><circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" /></svg>
);
export const IconArrowLeft = (p: P) => (
  <svg {...base(p)}><path d="M15 6l-6 6 6 6" /></svg>
);
export const IconArrowRight = (p: P) => (
  <svg {...base(p)}><path d="M9 6l6 6-6 6" /></svg>
);
export const IconFile = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /></svg>
);
export const IconX = (p: P) => (
  <svg {...base(p)}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const IconSplit = (p: P) => (
  <svg {...base(p)}><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M8.6 7.6 20 18" /><path d="M8.6 16.4 20 6" /></svg>
);
export const IconPdfToImages = (p: P) => (
  <svg {...base(p)}><path d="M10 3H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h1" /><rect x="10" y="9" width="11" height="12" rx="2" /><circle cx="14" cy="13" r="1.2" /><path d="M21 18l-3-3-5 5" /></svg>
);
export const IconImagesToPdf = (p: P) => (
  <svg {...base(p)}><rect x="3" y="3" width="10" height="8" rx="1.5" /><path d="m3 9 3-3 3 3" /><path d="M14 13h-1a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-6" /><path d="M17 3v7m0 0-2.5-2.5M17 10l2.5-2.5" /></svg>
);
export const IconStamp = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 13.5l8-3" /><path d="M10 18h4" /></svg>
);
export const IconHide = (p: P) => (
  <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 15l3-3 2 2" /><rect x="13" y="11" width="6" height="5" rx="1" /><path d="M14.5 11V9.5a1.5 1.5 0 0 1 3 0V11" /></svg>
);
export const IconToWord = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="m7.5 12 1.3 5 1.7-4 1.7 4 1.3-5" /></svg>
);
export const IconToPdf = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 17v-4h1.5a1.25 1.25 0 0 1 0 2.5H8" /><path d="M13 13v4h1a2 2 0 0 0 0-4z" /></svg>
);
export const IconWatermark = (p: P) => (
  <svg {...base(p)}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M12 11.5c1.6 2 2.5 3.3 2.5 4.4a2.5 2.5 0 0 1-5 0c0-1.1.9-2.4 2.5-4.4z" /></svg>
);
export const IconWatermarkPhoto = (p: P) => (
  <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 16 5-5 4 4" /><path d="M17 8.5c1 1.3 1.6 2.1 1.6 2.8a1.6 1.6 0 0 1-3.2 0c0-.7.6-1.5 1.6-2.8z" /></svg>
);
