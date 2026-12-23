"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DropZone } from "@/components/DropZone";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes, openPdf, renderThumbnail } from "@/lib/pdfjs";
import { wordToPdf } from "./wordToPdf";

export function WordToPdfTool() {
  const host = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; pages: number; missing: string[]; previews: string[] } | null>(null);

  useEffect(() => () => result?.previews.forEach((u) => URL.revokeObjectURL(u)), [result]);

  // ?layout shows the browser's own layout under the result, for checking.
  const debug = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("layout");

  const convert = async (f: File) => {
    setFile(f);
    setErr(null);
    setResult(null);
    if (!/\.docx$/i.test(f.name) && f.type !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      setErr(/\.doc$/i.test(f.name) ? "This is an older .doc file. Open it in Word or Google Docs and save it as .docx first." : "Please choose a Word file (.docx).");
      return;
    }
    setBusy({ value: 0.02, label: "Starting" });
    let pdf: PDFDocumentProxy | null = null;
    try {
      const res = await wordToPdf(f, host.current!, (value, label) => setBusy({ value, label }));
      pdf = await openPdf(res.bytes);
      const previews: string[] = [];
      for (let i = 0; i < Math.min(res.pages, 6); i++) previews.push(await renderThumbnail(pdf, i, 560));
      setResult({ ...res, previews });
    } catch (e) {
      setErr((e as Error).message || "This Word file couldn't be converted.");
    } finally {
      pdf?.loadingTask.destroy();
      if (host.current && !debug) host.current.innerHTML = "";
      setBusy(null);
    }
  };

  const name = file ? file.name.replace(/\.docx?$/i, "") : "document";
  return (
    <div className="space-y-5">
      {/* The document is laid out here, out of sight, so it can be measured. */}
      <div ref={host} aria-hidden className={debug ? "order-last mt-8 overflow-auto bg-surface-2 p-4" : "pointer-events-none fixed left-[-30000px] top-0 opacity-0"} />
      {!file || (!busy && !result) ? (
        <>
          {err && <Alert tone="error">{err}</Alert>}
          <DropZone accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onFiles={(f) => f[0] && convert(f[0])} title="Drop a Word file to turn into PDF" hint="Works with .docx from Word, Google Docs, Pages and LibreOffice. The text stays real, selectable text." />
        </>
      ) : busy ? (
        <div className="mx-auto max-w-md space-y-3 rounded-3xl border border-line bg-surface p-6 shadow-soft">
          <p className="font-display text-xl font-medium">{file.name}</p>
          <ProgressBar value={busy.value} label={busy.label} />
        </div>
      ) : (
        result && (
          <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {result.previews.map((u, i) => (
                <li key={u} className="reveal-item" style={{ animationDelay: `${i * 70}ms` }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={`Page ${i + 1}`} className="w-full rounded-lg bg-white shadow-lift ring-1 ring-line" />
                  <span className="mt-1.5 block text-xs text-muted">Page {i + 1}</span>
                </li>
              ))}
            </ul>
            <aside className="space-y-4">
              <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
                <h2 className="font-display text-2xl font-medium">Your PDF is ready</h2>
                <p className="text-sm text-muted">
                  {result.pages} page{result.pages === 1 ? "" : "s"} · {formatBytes(result.bytes.length)}
                </p>
                <Button variant="primary" className="w-full" onClick={() => downloadBytes(result.bytes, `${name}.pdf`)}>
                  Download PDF
                </Button>
                <Button
                  className="w-full"
                  onClick={() => {
                    setFile(null);
                    setResult(null);
                  }}
                >
                  Convert another file
                </Button>
                {result.missing.length > 0 && <Alert tone="warning">A few characters aren&apos;t in Pick Docs&apos; fonts and were left out: {result.missing.join(" ")}</Alert>}
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer font-medium text-ink">How close is it to Word?</summary>
                  <p className="mt-2">
                    Pick Docs lays the document out itself, with open fonts that have the same widths as Calibri, Cambria, Arial, Times New Roman and Courier New, so lines usually break just as in Word. Other fonts are swapped for the nearest of these. Page breaks follow the ones Word saved in the file. Charts, SmartArt, text boxes and equations may be missing or simplified, and page numbers in headers show what Word last saved.
                  </p>
                </details>
              </div>
            </aside>
          </div>
        )
      )}
    </div>
  );
}
