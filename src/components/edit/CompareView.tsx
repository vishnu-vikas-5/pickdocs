"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

// One render at a time per canvas: pdf.js refuses a second render on a canvas
// that is still drawing, which left the edited side blank after quick edits.
const running = new WeakMap<HTMLCanvasElement, { cancel: () => void }>();

async function renderTo(doc: PDFDocumentProxy, page: number, width: number, canvas: HTMLCanvasElement) {
  running.get(canvas)?.cancel();
  const p = await doc.getPage(page + 1);
  const base = p.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vp = p.getViewport({ scale: (width / base.width) * dpr });
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${vp.height / dpr}px`;
  running.get(canvas)?.cancel();
  const task = p.render({ canvas, viewport: vp });
  running.set(canvas, task);
  try {
    await task.promise;
  } finally {
    if (running.get(canvas) === task) running.delete(canvas);
  }
}

export function CompareView({ original, edited, pageCount, initialPage, width }: { original: PDFDocumentProxy; edited: PDFDocumentProxy; pageCount: number; initialPage: number; width: number }) {
  const [page, setPage] = useState(initialPage);
  const [split, setSplit] = useState(50);
  const [sideBySide, setSideBySide] = useState(false);
  const a = useRef<HTMLCanvasElement>(null);
  const b = useRef<HTMLCanvasElement>(null);
  const w = sideBySide ? Math.floor((width - 16) / 2) : width;

  useEffect(() => {
    if (a.current) renderTo(original, page, w, a.current).catch(() => {});
    if (b.current) renderTo(edited, page, w, b.current).catch(() => {});
  }, [original, edited, page, w]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          Page
          <select value={page} onChange={(e) => setPage(Number(e.target.value))} className="rounded-lg border border-line bg-surface px-2 py-1">
            {Array.from({ length: pageCount }, (_, i) => (
              <option key={i} value={i}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={sideBySide} onChange={(e) => setSideBySide(e.target.checked)} />
          Side by side
        </label>
        {!sideBySide && (
          <label className="flex flex-1 items-center gap-2">
            <span className="whitespace-nowrap">Original</span>
            <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} className="w-full" aria-label="Slide between original and edited" />
            <span className="whitespace-nowrap">Edited</span>
          </label>
        )}
      </div>
      {sideBySide ? (
        <div className="flex gap-4">
          <figure>
            <figcaption className="mb-1 text-xs text-muted">Original</figcaption>
            <canvas ref={a} className="bg-white shadow ring-1 ring-line" />
          </figure>
          <figure>
            <figcaption className="mb-1 text-xs text-muted">Edited</figcaption>
            <canvas ref={b} className="bg-white shadow ring-1 ring-line" />
          </figure>
        </div>
      ) : (
        <div className="relative mx-auto w-fit bg-white shadow ring-1 ring-line">
          <canvas ref={b} className="block" />
          <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
            <canvas ref={a} className="block" />
          </div>
          <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-accent" style={{ left: `${split}%` }} />
        </div>
      )}
    </div>
  );
}
