export type ToolId =
  | "edit-pdf"
  | "merge-pdf"
  | "compress-pdf"
  | "split-pdf"
  | "pdf-to-images"
  | "images-to-pdf"
  | "stamp-pdf"
  | "enhance-image"
  | "compress-image"
  | "image-details"
  | "hide-text";

export interface ToolInfo {
  id: ToolId;
  href: `/${ToolId}`;
  title: string;
  blurb: string;
  kind: "pdf" | "image";
  ready: boolean;
}

export const TOOLS: ToolInfo[] = [
  { id: "edit-pdf", href: "/edit-pdf", title: "Edit PDF", blurb: "Change text in place, add text, images, shapes and signatures, fill forms.", kind: "pdf", ready: true },
  { id: "merge-pdf", href: "/merge-pdf", title: "Merge PDFs", blurb: "Combine files, then reorder, rotate or delete pages.", kind: "pdf", ready: true },
  { id: "compress-pdf", href: "/compress-pdf", title: "Compress PDF", blurb: "Shrink PDFs while keeping text sharp and selectable.", kind: "pdf", ready: true },
  { id: "split-pdf", href: "/split-pdf", title: "Split PDF", blurb: "Pull out pages or cut one PDF into several files.", kind: "pdf", ready: true },
  { id: "pdf-to-images", href: "/pdf-to-images", title: "PDF to images", blurb: "Turn pages into sharp JPEG or PNG pictures.", kind: "pdf", ready: true },
  { id: "images-to-pdf", href: "/images-to-pdf", title: "Images to PDF", blurb: "Put photos and scans into one tidy PDF.", kind: "pdf", ready: true },
  { id: "stamp-pdf", href: "/stamp-pdf", title: "Page numbers & watermark", blurb: "Number every page or stamp a watermark across it.", kind: "pdf", ready: true },
  { id: "enhance-image", href: "/enhance-image", title: "Enhance image", blurb: "Fix light, colour and sharpness, or clean up a photographed page.", kind: "image", ready: true },
  { id: "compress-image", href: "/compress-image", title: "Compress image", blurb: "Smaller JPEG, PNG and WebP files, one at a time or in a batch.", kind: "image", ready: true },
  { id: "hide-text", href: "/hide-text", title: "Hide text in a photo", blurb: "Tuck a secret message into a picture, with an optional password.", kind: "image", ready: true },
  { id: "image-details", href: "/image-details", title: "Image details", blurb: "See and edit metadata, find GPS location, or strip it all.", kind: "image", ready: true },
];

export const getTool = (id: ToolId) => TOOLS.find((t) => t.id === id)!;
