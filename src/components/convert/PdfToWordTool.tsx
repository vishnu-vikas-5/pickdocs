"use client";

import { useState } from "react";
import { DropZone } from "@/components/DropZone";
import { Thumbnail } from "@/components/merge/Thumbnail";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes, openPdf } from "@/lib/pdfjs";
import { pdfToDocx } from "@/core/convert/pdfToWord";
import { FileBar, pdfBase, usePdf } from "@/components/pdf/usePdf";
import { browserHooks } from "./browserHooks";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MODES = [
  { id: "editable", title: "Editable text", text: "Paragraphs, fonts, sizes, colours and pictures, ready to edit in Word." },
  { id: "exact", title: "Exact look", text: "Each page as a picture, so it looks identical. The text can't be edited." },
] as const;

export function PdfToWordTool() {
  const { pdf, open, reset, error, opening, passwordForm } = usePdf();
  const [mode, setMode] = useState<"editable" | "exact">("editable");
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [done, setDone] = useState<{ size: number; scanned: number[]; images: number; mode: string } | null>(null);

  const run = async () => {
    if (!pdf) return;
    setRunError(null);
    setDone(null);
    setBusy({ value: 0, label: "Reading the PDF" });
    try {
      const doc = await openPdf(pdf.bytes, pdf.password, { fontExtraProperties: true });
      try {
        const res = await pdfToDocx(doc, { ...browserHooks, progress: (d, t) => setBusy({ value: d / t, label: d < t ? `Page ${d + 1} of ${t}` : "Writing the Word file" }) }, mode, pdfBase(pdf.name));
        downloadBytes(res.bytes, `${pdfBase(pdf.name)}.docx`, DOCX);
        setDone({ size: res.bytes.length, scanned: res.scanned, images: res.images, mode });
      } finally {
        doc.loadingTask.destroy();
      }
    } catch (err) {
      setRunError((err as Error).message || "This PDF couldn't be converted.");
    } finally {
      setBusy(null);
    }
  };

  if (!pdf)
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {passwordForm ?? (opening ? <ProgressBar value={0.5} label="Opening" /> : <DropZone accept="application/pdf,.pdf" onFiles={open} title="Drop a PDF to turn into Word" hint="You get a .docx file that opens in Microsoft Word, Google Docs, Pages and LibreOffice." />)}
      </div>
    );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <section className="min-w-0 space-y-4">
        <FileBar name={pdf.name} detail={`${pdf.pages} page${pdf.pages === 1 ? "" : "s"}`} onStartOver={() => (reset(), setDone(null))} />
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
          {Array.from({ length: Math.min(pdf.pages, 30) }, (_, i) => (
            <li key={i} className="reveal-item rounded-2xl border border-line bg-surface p-2" style={{ animationDelay: `${Math.min(i, 12) * 45}ms` }}>
              <Thumbnail doc={pdf.doc} cacheKey={pdf.key} pageIndex={i} rotate={0} width={140} alt={`Page ${i + 1}`} />
              <span className="mt-1.5 block text-xs text-muted">Page {i + 1}</span>
            </li>
          ))}
        </ul>
      </section>
      <aside className="space-y-4">
        <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <h2 className="font-display text-2xl font-medium">Convert to Word</h2>
          <fieldset className="grid gap-2">
            {MODES.map((m) => (
              <label key={m.id} className={`cursor-pointer rounded-2xl border p-3 transition-colors ${mode === m.id ? "border-accent bg-accent-soft" : "border-line hover:border-accent/50"}`}>
                <input type="radio" name="mode" className="sr-only" checked={mode === m.id} onChange={() => setMode(m.id)} />
                <span className="block text-sm font-medium">{m.title}</span>
                <span className="block text-xs text-muted">{m.text}</span>
              </label>
            ))}
          </fieldset>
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
              Your Word file is ready ({formatBytes(done.size)}
              {done.mode === "editable" && done.images ? `, ${done.images} picture${done.images === 1 ? "" : "s"}` : ""}).
            </Alert>
          )}
          {done && done.mode === "editable" && done.scanned.length > 0 && (
            <Alert tone="warning">
              Page{done.scanned.length === 1 ? "" : "s"} {done.scanned.join(", ")} look{done.scanned.length === 1 ? "s" : ""} scanned, so {done.scanned.length === 1 ? "it comes" : "they come"} through as a picture. Turning scans into text (OCR) isn&apos;t available yet.
            </Alert>
          )}
          <details className="text-xs text-muted">
            <summary className="cursor-pointer font-medium text-ink">What carries over in editable mode</summary>
            <p className="mt-2">Text comes back as real paragraphs with its font, size, bold, italic and colour, and pictures keep their place on the page. Tables come through as text separated by tabs, lines and shapes drawn in the PDF are left out, and on pages with two columns the lines of both columns can end up mixed. For a perfect copy of the look, choose Exact look.</p>
          </details>
        </div>
      </aside>
    </div>
  );
}
