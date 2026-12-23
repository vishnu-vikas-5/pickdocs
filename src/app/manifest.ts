import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pick Docs",
    short_name: "Pick Docs",
    description: "Edit, merge and shrink your documents. Privately. Everything runs on your device.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f7f8fa",
    theme_color: "#0f766e",
    categories: ["productivity", "utilities"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Edit PDF", url: "/edit-pdf" },
      { name: "Merge PDFs", url: "/merge-pdf" },
      { name: "Compress PDF", url: "/compress-pdf" },
      { name: "Compress image", url: "/compress-image" },
    ],
    file_handlers: [
      { action: "/edit-pdf", accept: { "application/pdf": [".pdf"] } },
    ],
  } as MetadataRoute.Manifest;
}
