"use client";

import { zipSync } from "fflate";
import { useState } from "react";
import { DropZone } from "@/components/DropZone";
import { Thumbnail } from "@/components/merge/Thumbnail";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { parseRanges } from "@/core/pdftools";
import { FileBar, pdfBase, usePdf } from "./usePdf";

// Very large canvases fail on phones, so keep each picture under this many pixels.
const MAX_PIXELS = 24_000_000;
const DPIS = [
  { dpi: 72, label: "Screen", text: "72 dpi, small files" },
  { dpi: 150, label: "Standard", text: "150 dpi, good for sharing" },
  { dpi: 300, label: "Print", text: "300 dpi, sharp and large" },
];

export function PdfToImagesTool() {
  const { pdf, open, reset, error, opening, passwordForm } = usePdf();
  const [format, setFormat] = useState<"jpeg" | "png">("jpeg");
  const [dpi, setDpi] = useState(150);
  const [which, setWhich] = useState("");
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [done, setDone] = useState<{ count: number; size: number; capped: boolean } | null>(null);

  const run = async () => {
    if (!pdf) return;
    setRunError(null);
    setDone(null);
    let pages: number[];
    try {
      pages = which.trim() ? [...new Set(parseRanges(which, pdf.pages).flat())].sort((a, b) => a - b) : Array.from({ length: pdf.pages }, (_, i) => i);
    } catch (err) {
      return setRunError((err as Error).message);
    }
    const base = pdfBase(pdf.name);
    const ext = format === "jpeg" ? "jpg" : "png";
    const files: Record<string, Uint8Array> = {};
    let total = 0;
    let capped = false;
    try {
      for (let k = 0; k < pages.length; k++) {
        const i = pages[k];
        setBusy({ value: k / pages.length, label: `Drawing page ${i + 1}` });
        const page = await pdf.doc.getPage(i + 1);
        let scale = dpi / 72;
        const v1 = page.getViewport({ scale: 1 });
        if (v1.width * v1.height * scale * scale > MAX_PIXELS) {
          scale = Math.sqrt(MAX_PIXELS / (v1.width * v1.height));
          capped = true;
        }
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d")!;
        // PDF pages have no background of their own; JPEG has no transparency.
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, viewport, background: "#ffffff" }).promise;
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, `image/${format}`, 0.92));
        page.cleanup();
        canvas.width = canvas.height = 0;
        if (!blob) throw new Error(`Page ${i + 1} couldn't be turned into a picture.`);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        total += bytes.length;
        files[`${base}-page-${String(i + 1).padStart(String(pdf.pages).length, "0")}.${ext}`] = bytes;
      }
      const names = Object.keys(files);
      if (names.length === 1) downloadBytes(files[names[0]], names[0], `image/${format}`);
      else downloadBytes(zipSync(files, { level: 0 }), `${base}-images.zip`, "application/zip");
      setDone({ count: names.length, size: total, capped });
    } catch (err) {
      setRunError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!pdf)
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {passwordForm ?? (opening ? <ProgressBar value={0.5} label="Opening" /> : <DropZone accept="application/pdf,.pdf" onFiles={open} title="Drop a PDF to turn into pictures" hint="Each page becomes a JPEG or PNG. Several pages come in one ZIP." />)}
      </div>
    );

  const field = "mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2";
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="min-w-0 space-y-4">
        <FileBar name={pdf.name} detail={`${pdf.pages} page${pdf.pages === 1 ? "" : "s"}`} onStartOver={reset} />
        <ul className="stagger grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
          {Array.from({ length: Math.min(pdf.pages, 60) }, (_, i) => (
            <li key={i} style={{ "--i": i } as React.CSSProperties} className="rounded-2xl border border-line bg-surface p-2">
              <Thumbnail doc={pdf.doc} cacheKey={pdf.key} pageIndex={i} rotate={0} width={140} alt={`Page ${i + 1}`} />
              <span className="mt-1.5 block text-xs text-muted">Page {i + 1}</span>
            </li>
          ))}
        </ul>
        {pdf.pages > 60 && <p className="text-sm text-muted">Showing the first 60 pages. All of them are converted.</p>}
      </section>
      <aside className="space-y-4">
        <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <h2 className="font-display text-2xl font-medium">Picture settings</h2>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Format">
            {(["jpeg", "png"] as const).map((f) => (
              <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)} className={`rounded-2xl border p-3 text-left ${format === f ? "border-accent bg-accent-soft" : "border-line"}`}>
                <span className="block text-sm font-medium">{f === "jpeg" ? "JPEG" : "PNG"}</span>
                <span className="block text-xs text-muted">{f === "jpeg" ? "Smaller, best for photos" : "Lossless, best for text"}</span>
              </button>
            ))}
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm">Sharpness</legend>
            {DPIS.map((d) => (
              <label key={d.dpi} className={`cursor-pointer rounded-2xl border p-3 ${dpi === d.dpi ? "border-accent bg-accent-soft" : "border-line"}`}>
                <input type="radio" name="dpi" className="sr-only" checked={dpi === d.dpi} onChange={() => setDpi(d.dpi)} />
                <span className="block text-sm font-medium">{d.label}</span>
                <span className="block text-xs text-muted">{d.text}</span>
              </label>
            ))}
          </fieldset>
          <label className="block text-sm">
            Pages (leave empty for all)
            <input value={which} onChange={(e) => setWhich(e.target.value)} placeholder="1-3, 5" className={field} />
          </label>
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" onClick={run}>
              Convert and download
            </Button>
          )}
          {runError && <Alert tone="error">{runError}</Alert>}
          {done && (
            <Alert tone="success">
              Saved {done.count} picture{done.count === 1 ? "" : "s"} ({formatBytes(done.size)}).
              {done.capped && " Some very large pages were drawn a little smaller so your device could handle them."}
            </Alert>
          )}
        </div>
      </aside>
    </div>
  );
}
