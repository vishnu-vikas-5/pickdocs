"use client";

import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DropZone } from "@/components/DropZone";
import { Alert, Button, ProgressBar } from "@/components/ui";
import { downloadBytes, openPdf, renderThumbnail } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import type { NumberPosition, StampOptions } from "@/core/pdftools";
import { FileBar, pdfBase, usePdf } from "./usePdf";

const POSITIONS: { id: NumberPosition; label: string }[] = [
  { id: "top-left", label: "Top left" },
  { id: "top-center", label: "Top centre" },
  { id: "top-right", label: "Top right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom-center", label: "Bottom centre" },
  { id: "bottom-right", label: "Bottom right" },
];

const hexToRgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

export function StampTool() {
  const { pdf, open, reset, error, opening, passwordForm } = usePdf();
  const [numbers, setNumbers] = useState(true);
  const [position, setPosition] = useState<NumberPosition>("bottom-center");
  const [format, setFormat] = useState<"n" | "n-of-total" | "page-n">("n-of-total");
  const [start, setStart] = useState(1);
  const [numSize, setNumSize] = useState(10);
  const [skipFirst, setSkipFirst] = useState(false);
  const [wm, setWm] = useState(false);
  const [wmText, setWmText] = useState("CONFIDENTIAL");
  const [wmSize, setWmSize] = useState(54);
  const [wmOpacity, setWmOpacity] = useState(18);
  const [wmAngle, setWmAngle] = useState(45);
  const [wmColor, setWmColor] = useState("#c4572f");
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; preview: string; decrypted: boolean } | null>(null);

  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.preview);
  }, [result]);

  const options = (): StampOptions => ({
    pageNumbers: numbers ? { position, format, start, fontSize: numSize, skipFirst } : undefined,
    watermark: wm && wmText.trim() ? { text: wmText.trim(), fontSize: wmSize, opacity: wmOpacity / 100, angle: wmAngle, color: hexToRgb(wmColor) } : undefined,
  });

  const apply = async () => {
    if (!pdf) return;
    setRunError(null);
    setBusy({ value: 0, label: "Starting" });
    try {
      const buf = pdf.bytes.slice().buffer;
      const res = await getPdfWorker().call<{ bytes: ArrayBuffer; decrypted: boolean }>("stamp", { data: buf, password: pdf.password, options: options() }, { transfer: [buf], progress: (value, label) => setBusy({ value, label }) });
      const bytes = new Uint8Array(res.bytes);
      let doc: PDFDocumentProxy | null = null;
      let preview = "";
      try {
        doc = await openPdf(bytes);
        preview = await renderThumbnail(doc, skipFirst && numbers && pdf.pages > 1 ? 1 : 0, 420);
      } finally {
        doc?.loadingTask.destroy();
      }
      setResult({ bytes, preview, decrypted: res.decrypted });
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
        {passwordForm ?? (opening ? <ProgressBar value={0.5} label="Opening" /> : <DropZone accept="application/pdf,.pdf" onFiles={open} title="Drop a PDF to number or stamp" hint="Numbers and watermarks are drawn on top. The pages underneath aren't rewritten." />)}
      </div>
    );

  const changed = () => setResult(null);
  const field = "mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <section className="min-w-0 space-y-4">
        <FileBar name={pdf.name} detail={`${pdf.pages} page${pdf.pages === 1 ? "" : "s"}`} onStartOver={reset} />
        {result ? (
          <div className="rise space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={result.preview} alt="Preview of the stamped page" className="mx-auto max-h-[70vh] rounded-xl bg-white shadow-lift ring-1 ring-line" />
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => downloadBytes(result.bytes, `${pdfBase(pdf.name)}-numbered.pdf`)}>
                Download PDF
              </Button>
              <Button onClick={changed}>Change settings</Button>
            </div>
            {result.decrypted && <Alert tone="warning">The password protection is removed in this copy, because the file had to be unlocked to change it.</Alert>}
          </div>
        ) : (
          <div className="rounded-3xl border border-dashed border-line bg-surface/70 p-10 text-center text-muted">Choose your settings, then press Apply to see the first page.</div>
        )}
      </section>
      <aside className="space-y-4">
        <div className="space-y-3 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <label className="flex items-center gap-2 font-display text-xl font-medium">
            <input type="checkbox" checked={numbers} onChange={(e) => (setNumbers(e.target.checked), changed())} /> Page numbers
          </label>
          {numbers && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Where the number goes">
                {POSITIONS.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={position === p.id} onClick={() => (setPosition(p.id), changed())} className={`rounded-lg border px-2 py-1.5 text-xs ${position === p.id ? "border-accent bg-accent-soft font-medium" : "border-line"}`}>
                    {p.label}
                  </button>
                ))}
              </div>
              <label className="block">
                Style
                <select value={format} onChange={(e) => (setFormat(e.target.value as typeof format), changed())} className={field}>
                  <option value="n-of-total">3 of 12</option>
                  <option value="page-n">Page 3</option>
                  <option value="n">3</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  Start at
                  <input type="number" min={0} value={start} onChange={(e) => (setStart(Number(e.target.value) || 0), changed())} className={field} />
                </label>
                <label className="block">
                  Size (pt)
                  <input type="number" min={6} max={36} value={numSize} onChange={(e) => (setNumSize(Number(e.target.value) || 10), changed())} className={field} />
                </label>
              </div>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={skipFirst} onChange={(e) => (setSkipFirst(e.target.checked), changed())} /> No number on the first page
              </label>
            </div>
          )}
        </div>
        <div className="space-y-3 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <label className="flex items-center gap-2 font-display text-xl font-medium">
            <input type="checkbox" checked={wm} onChange={(e) => (setWm(e.target.checked), changed())} /> Watermark
          </label>
          {wm && (
            <div className="space-y-3 text-sm">
              <input value={wmText} onChange={(e) => (setWmText(e.target.value), changed())} aria-label="Watermark text" className={field} />
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  Size (pt)
                  <input type="number" min={12} max={160} value={wmSize} onChange={(e) => (setWmSize(Number(e.target.value) || 54), changed())} className={field} />
                </label>
                <label className="block">
                  Angle
                  <input type="number" min={-90} max={90} value={wmAngle} onChange={(e) => (setWmAngle(Number(e.target.value) || 0), changed())} className={field} />
                </label>
              </div>
              <label className="block">
                See-through ({wmOpacity}% visible)
                <input type="range" min={5} max={80} value={wmOpacity} onChange={(e) => (setWmOpacity(Number(e.target.value)), changed())} className="mt-1 w-full" />
              </label>
              <label className="flex items-center gap-2">
                Colour <input type="color" value={wmColor} onChange={(e) => (setWmColor(e.target.value), changed())} />
              </label>
              <p className="text-xs text-muted">The watermark uses Helvetica, so it takes Latin letters, numbers and common symbols.</p>
            </div>
          )}
        </div>
        {busy ? (
          <ProgressBar value={busy.value} label={busy.label} />
        ) : (
          <Button variant="primary" className="w-full" disabled={!numbers && !(wm && wmText.trim())} onClick={apply}>
            Apply
          </Button>
        )}
        {runError && <Alert tone="error">{runError}</Alert>}
      </aside>
    </div>
  );
}
