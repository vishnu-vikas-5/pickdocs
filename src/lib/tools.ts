export type ToolId = "edit-pdf" | "merge-pdf" | "compress-pdf" | "enhance-image" | "compress-image" | "image-details";

export interface ToolInfo {
  id: ToolId;
  href: `/${ToolId}`;
  title: string;
  blurb: string;
  kind: "pdf" | "image";
  ready: boolean;
}

export const TOOLS: ToolInfo[] = [
  { id: "edit-pdf", href: "/edit-pdf", title: "Edit PDF", blurb: "Change text in place, add text, images, shapes and signatures, fill forms.", kind: "pdf", ready: false },
  { id: "merge-pdf", href: "/merge-pdf", title: "Merge PDFs", blurb: "Combine files, then reorder, rotate or delete pages.", kind: "pdf", ready: true },
  { id: "compress-pdf", href: "/compress-pdf", title: "Compress PDF", blurb: "Shrink PDFs while keeping text sharp and selectable.", kind: "pdf", ready: false },
  { id: "enhance-image", href: "/enhance-image", title: "Enhance image", blurb: "Fix light, colour and sharpness, or clean up a photographed page.", kind: "image", ready: false },
  { id: "compress-image", href: "/compress-image", title: "Compress image", blurb: "Smaller JPEG, PNG and WebP files, one at a time or in a batch.", kind: "image", ready: false },
  { id: "image-details", href: "/image-details", title: "Image details", blurb: "See and edit metadata, find GPS location, or strip it all.", kind: "image", ready: false },
];

export const getTool = (id: ToolId) => TOOLS.find((t) => t.id === id)!;
