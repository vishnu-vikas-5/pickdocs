"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DropZone } from "@/components/DropZone";
import { Alert, Button, ProgressBar } from "@/components/ui";
import { downloadBytes, openPdf, renderThumbnail } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import { parseRanges } from "@/core/pdftools";
import type { WatermarkOptions } from "@/core/watermark";
import { FileBar, pdfBase, usePdf } from "@/components/pdf/usePdf";
import { defaultWm, hexToRgb, WatermarkControls, type WmState } from "./controls";

function toOptions(s: WmState, pages?: number[]): WatermarkOptions {
  return {
    kind: s.kind,
    text: s.text,
    family: s.family,
    bold: s.bold,
    color: hexToRgb(s.color),
    fontSize: s.size,
    image: s.logo ? { bytes: s.logo.bytes, mime: s.logo.mime } : undefined,
    imageScale: s.logoScale / 100,
    opacity: s.opacity / 100,
    angle: s.angle,
    position: s.position,
    tile: s.tile,
    spacing: s.gap / 100,
    layer: s.layer,
    pages,
  };
}

export function WatermarkPdfTool() {
  const { pdf, open, reset, error, opening, passwordForm } = usePdf();
  const [wm, setWm] = useState<WmState>(defaultWm);
  const [which, setWhich] = useState("");
  const [previewPage, setPreviewPage] = useState(0);
  const [preview, setPreview] = useState<{ url: string; busy: boolean; error?: string }>({ url: "", busy: false });
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const seq = useRef(0);

  const ranges = useMemo(() => {
    if (!pdf || !which.trim()) return { pages: undefined as number[] | undefined };
    try {
      return { pages: [...new Set(parseRanges(which, pdf.pages).flat())] };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }, [pdf, which]);

  const ready = wm.kind === "text" ? wm.text.trim().length > 0 : !!wm.logo;

  // Redraw the preview a moment after the settings stop changing.
  useEffect(() => {
    if (!pdf || !ready) return;
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setPreview((p) => ({ ...p, busy: true, error: undefined }));
      let doc: PDFDocumentProxy | null = null;
      try {
        const buf = pdf.bytes.slice().buffer;
        const opts = toOptions(wm, [previewPage]);
        const res = await getPdfWorker().call<{ bytes: ArrayBuffer }>("watermark", { data: buf, password: pdf.password, options: opts }, { transfer: [buf] });
        doc = await openPdf(new Uint8Array(res.bytes));
        const url = await renderThumbnail(doc, previewPage, 520);
        if (id !== seq.current) return URL.revokeObjectURL(url);
        setPreview((p) => {
          if (p.url) URL.revokeObjectURL(p.url);
          return { url, busy: false };
        });
      } catch (err) {
        if (id === seq.current) setPreview((p) => ({ ...p, busy: false, error: (err as Error).message }));
      } finally {
        doc?.loadingTask.destroy();
      }
    }, 450);
    return () => clearTimeout(t);
  }, [pdf, wm, previewPage, ready]);

  const run = async () => {
    if (!pdf || "error" in ranges) return;
    setRunError(null);
    setNote(null);
    setBusy({ value: 0, label: "Starting" });
    try {
      const buf = pdf.bytes.slice().buffer;
      const res = await getPdfWorker().call<{ bytes: ArrayBuffer; decrypted: boolean }>("watermark", { data: buf, password: pdf.password, options: toOptions(wm, ranges.pages) }, { transfer: [buf], progress: (value, label) => setBusy({ value, label }) });
      downloadBytes(res.bytes, `${pdfBase(pdf.name)}-watermarked.pdf`);
      if (res.decrypted) setNote("The password protection is removed in this copy, because the file had to be unlocked to change it.");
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
        {passwordForm ?? (opening ? <ProgressBar value={0.5} label="Opening" /> : <DropZone accept="application/pdf,.pdf" onFiles={open} title="Drop a PDF to watermark" hint="Text or a logo, once or repeated across the page. The pages themselves aren't rewritten." />)}
      </div>
    );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section className="min-w-0 space-y-4">
        <FileBar name={pdf.name} detail={`${pdf.pages} page${pdf.pages === 1 ? "" : "s"}`} onStartOver={reset} />
        <div className="relative flex min-h-[420px] items-center justify-center rounded-3xl border border-line bg-surface-2/60 p-4">
          {preview.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt={`Preview of page ${previewPage + 1}`} className={`max-h-[70vh] rounded-lg bg-white shadow-lift ring-1 ring-line transition-opacity duration-300 ${preview.busy ? "opacity-60" : "opacity-100"}`} />
          ) : (
            <p className="text-muted">{ready ? "Drawing the preview…" : wm.kind === "text" ? "Type your watermark to see it here." : "Choose a logo to see it here."}</p>
          )}
          {preview.busy && preview.url && <span className="absolute right-4 top-4 rounded-full bg-surface px-3 py-1 text-xs text-muted shadow-soft">Updating…</span>}
        </div>
        {preview.error && <Alert tone="error">{preview.error}</Alert>}
        {pdf.pages > 1 && (
          <div className="flex items-center justify-center gap-3 text-sm">
            <Button variant="ghost" disabled={previewPage === 0} onClick={() => setPreviewPage((p) => p - 1)}>
              ← Previous
            </Button>
            <span className="text-muted">
              Page {previewPage + 1} of {pdf.pages}
            </span>
            <Button variant="ghost" disabled={previewPage >= pdf.pages - 1} onClick={() => setPreviewPage((p) => p + 1)}>
              Next →
            </Button>
          </div>
        )}
      </section>
      <aside className="space-y-4">
        <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <h2 className="font-display text-2xl font-medium">Watermark</h2>
          <WatermarkControls value={wm} onChange={setWm} sizeLabel="Text size (pt)" sizeMin={8} sizeMax={160} showLayer />
          <label className="block text-sm">
            Pages (leave empty for all)
            <input value={which} onChange={(e) => setWhich(e.target.value)} placeholder="1-3, 5" className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2" />
          </label>
          {"error" in ranges && <p className="text-xs text-[var(--warm)]">{ranges.error}</p>}
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" disabled={!ready || "error" in ranges} onClick={run}>
              Watermark and download
            </Button>
          )}
          {runError && <Alert tone="error">{runError}</Alert>}
          {note && <Alert tone="warning">{note}</Alert>}
        </div>
      </aside>
    </div>
  );
}
