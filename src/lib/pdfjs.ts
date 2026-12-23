// Loads pdf.js on demand in the browser. pdf.js parses and renders in its own
// worker; nothing is fetched from the network except pdf.js's own static assets.
import type { PDFDocumentProxy } from "pdfjs-dist";

type PdfJs = typeof import("pdfjs-dist");
let loader: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!loader) {
    loader = import("pdfjs-dist").then((m) => {
      m.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
      return m;
    });
  }
  return loader;
}

export class PdfPasswordError extends Error {
  constructor(public incorrect: boolean) {
    super(incorrect ? "That password is not correct." : "This PDF is password-protected.");
  }
}

/** Opens a PDF from bytes. A copy is passed so the caller's bytes stay intact. */
export async function openPdf(data: Uint8Array, password?: string, extra: { fontExtraProperties?: boolean } = {}): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: data.slice(),
    password,
    cMapUrl: "/vendor/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    wasmUrl: "/vendor/pdfjs/wasm/",
    iccUrl: "/vendor/pdfjs/iccs/",
    ...extra,
  });
  try {
    return await task.promise;
  } catch (err) {
    const e = err as { name?: string; code?: number };
    if (e?.name === "PasswordException") throw new PdfPasswordError(e.code === 2);
    throw err;
  }
}

/** Renders a page into a canvas at the given CSS width; returns an object URL. */
export async function renderThumbnail(doc: PDFDocumentProxy, pageIndex: number, cssWidth: number): Promise<string> {
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const viewport = page.getViewport({ scale: (cssWidth * dpr) / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  page.cleanup();
  canvas.width = canvas.height = 0;
  return blob ? URL.createObjectURL(blob) : "";
}

export function downloadBytes(data: Uint8Array | ArrayBuffer, name: string, type = "application/pdf") {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
