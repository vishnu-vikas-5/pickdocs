"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { cssMatrix, invert, mul, pt, quadBox, rectBox, type M6 } from "./geometry";
import type { DrawEdit, Mode, PageInfo, RunInfo, Selection, TextEdit } from "./types";

export interface PageViewProps {
  doc: PDFDocumentProxy;
  docVersion: number;
  pageIndex: number;
  info: PageInfo;
  width: number;
  mode: Mode;
  selection: Selection;
  textEdits: Map<string, TextEdit>;
  items: DrawEdit[];
  fontFamily: (fontTag?: string) => string | undefined;
  onSelectRun: (run: RunInfo) => void;
  onCommitRun: (run: RunInfo, text: string) => void;
  onCancelRun: () => void;
  editingRunId: string | null;
  onSelectItem: (id: string | null) => void;
  onCreateAt: (page: number, x: number, y: number, w: number, h: number) => void;
  onMoveItem: (id: string, dx: number, dy: number, resize: boolean) => void;
  onViewport: (page: number, view: M6) => void;
  overlayExtra?: ReactNode;
}

export function PageView(props: PageViewProps) {
  const { doc, docVersion, pageIndex, info, width, mode } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<{ m: M6; w: number; h: number } | null>(null);
  const [visible, setVisible] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [move, setMove] = useState<{ id: string; sx: number; sy: number; dx: number; dy: number; resize: boolean } | null>(null);
  const onViewport = props.onViewport;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const obs = new IntersectionObserver((e) => setVisible(e.some((x) => x.isIntersecting)), { rootMargin: "600px" });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || width <= 0) return;
    let cancelled = false;
    let task: { cancel(): void } | null = null;
    (async () => {
      const page = await doc.getPage(pageIndex + 1);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const scale = width / base.width;
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const off = document.createElement("canvas");
      off.width = Math.floor(viewport.width * dpr);
      off.height = Math.floor(viewport.height * dpr);
      setRendering(true);
      const rt = page.render({ canvas: off, viewport: page.getViewport({ scale: scale * dpr }) });
      task = rt;
      try {
        await rt.promise;
      } catch {
        return;
      } finally {
        if (!cancelled) setRendering(false);
      }
      if (cancelled) return;
      const c = canvasRef.current;
      if (!c) return;
      c.width = off.width;
      c.height = off.height;
      c.style.width = `${viewport.width}px`;
      c.style.height = `${viewport.height}px`;
      c.getContext("2d")!.drawImage(off, 0, 0);
      const m = viewport.transform as M6;
      setView({ m, w: viewport.width, h: viewport.height });
      onViewport(pageIndex, m);
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, docVersion, pageIndex, width, visible, onViewport]);

  const toPdf = (clientX: number, clientY: number): [number, number] => {
    const rect = wrapRef.current!.getBoundingClientRect();
    return pt(invert(view!.m), clientX - rect.left, clientY - rect.top);
  };

  const drawing = mode !== "select";
  const onPointerDown = (e: RPointerEvent) => {
    if (!view || !drawing) return;
    if ((e.target as HTMLElement).closest("[data-item]")) return;
    const rect = wrapRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (mode === "addText") {
      const [px, py] = toPdf(e.clientX, e.clientY);
      props.onCreateAt(pageIndex, px, py, 0, 0);
      return;
    }
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ x0: x, y0: y, x1: x, y1: y });
  };
  const onPointerMove = (e: RPointerEvent) => {
    if (drag) {
      const rect = wrapRef.current!.getBoundingClientRect();
      setDrag({ ...drag, x1: e.clientX - rect.left, y1: e.clientY - rect.top });
    } else if (move) {
      setMove({ ...move, dx: e.clientX - move.sx, dy: e.clientY - move.sy });
    }
  };
  const onPointerUp = (e: RPointerEvent) => {
    if (drag && view) {
      const inv = invert(view.m);
      const [ax, ay] = pt(inv, drag.x0, drag.y0);
      const [bx, by] = pt(inv, drag.x1, drag.y1);
      if (Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) > 4) {
        if (mode === "line") props.onCreateAt(pageIndex, ax, ay, bx - ax, by - ay);
        else props.onCreateAt(pageIndex, Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      }
      setDrag(null);
    }
    if (move && view) {
      if (Math.abs(move.dx) + Math.abs(move.dy) > 1) {
        // Convert the CSS-pixel delta into a PDF user-space delta.
        const inv = invert(view.m);
        const [x0, y0] = pt(inv, 0, 0);
        const [x1, y1] = pt(inv, move.dx, move.dy);
        props.onMoveItem(move.id, x1 - x0, y1 - y0, move.resize);
      }
      setMove(null);
    }
    void e;
  };

  const box = (q: number[]) => (view ? quadBox(q, view.m) : null);
  const ratio = info ? undefined : undefined;
  void ratio;

  return (
    <div
      ref={wrapRef}
      className="relative mx-auto bg-white shadow-sm ring-1 ring-line"
      style={{ width: view?.w ?? width, height: view?.h ?? width * 1.294, touchAction: drawing ? "none" : "auto", cursor: drawing ? "crosshair" : "default" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      data-page={pageIndex}
    >
      <canvas ref={canvasRef} className="block" aria-label={`Page ${pageIndex + 1}`} role="img" />
      {(!view || rendering) && (
        <div className="pointer-events-none absolute right-2 top-2 rounded bg-surface/90 px-2 py-0.5 text-xs text-muted">Rendering…</div>
      )}
      {view && (
        <div
          className="absolute inset-0"
          // In a drawing mode the page itself is the control: click or drag with a
          // mouse or finger, or press Enter to place the item in the middle.
          {...(drawing
            ? {
                role: "button",
                tabIndex: 0,
                "aria-label": `Page ${pageIndex + 1}: ${mode === "addText" ? "click where the new text should go, or press Enter to place it in the middle" : "drag to draw, or press Enter to add one in the middle"}`,
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  const inv = invert(view.m);
                  const cx = view.w / 2, cy = view.h / 2;
                  if (mode === "addText") {
                    const [px, py] = pt(inv, cx - 60, cy);
                    props.onCreateAt(pageIndex, px, py, 0, 0);
                    return;
                  }
                  const [ax, ay] = pt(inv, cx - 70, cy - 35);
                  const [bx, by] = pt(inv, cx + 70, cy + 35);
                  if (mode === "line") props.onCreateAt(pageIndex, ax, ay, bx - ax, by - ay);
                  else props.onCreateAt(pageIndex, Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
                },
              }
            : {})}
        >
          {mode === "select" &&
            info.runs.map((run) => {
              const b = box(run.quad);
              if (!b || b.width < 1) return null;
              const id = run.id;
              const isSel = props.selection?.kind === "run" && props.selection.page === pageIndex && props.selection.runId === id;
              const edited = props.textEdits.has(`t:${pageIndex}:${id}`);
              if (props.editingRunId === id) return null;
              return (
                <button
                  key={id}
                  type="button"
                  title={run.editable ? `Edit: ${run.text}` : run.reason}
                  aria-label={run.editable ? `Edit text: ${run.text}` : `Text that cannot be edited here: ${run.text}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onSelectRun(run);
                  }}
                  className={`absolute rounded-[2px] outline-none transition-colors ${
                    isSel
                      ? "bg-accent/15 ring-2 ring-accent"
                      : edited
                        ? "ring-1 ring-accent/60 hover:bg-accent/10"
                        : run.editable
                          ? "hover:bg-accent/10 hover:ring-1 hover:ring-accent/60 focus-visible:ring-2 focus-visible:ring-accent"
                          : "cursor-not-allowed hover:bg-warn/10 hover:ring-1 hover:ring-warn/60"
                  }`}
                  style={{ left: b.left - 1, top: b.top - 1, width: b.width + 2, height: b.height + 2 }}
                />
              );
            })}

          {props.editingRunId !== null &&
            (() => {
              const run = info.runs.find((r) => r.id === props.editingRunId);
              if (!run) return null;
              const current = props.textEdits.get(`t:${pageIndex}:${run.id}`)?.text ?? run.text;
              const T0 = [run.hScale, 0, 0, -1, 0, run.rise + run.ascent * run.size];
              const total = mul(T0, mul(run.matrix, view.m));
              const family = props.fontFamily(run.fontTag);
              return (
                <InlineTextEditor
                  key={run.id}
                  initial={current}
                  style={{
                    transform: cssMatrix(total),
                    fontFamily: family ? `"${family}", ${run.serif ? "serif" : "sans-serif"}` : run.mono ? "monospace" : run.serif ? "serif" : "sans-serif",
                    fontSize: `${run.size}px`,
                    lineHeight: `${(run.ascent - run.descent) * run.size}px`,
                    height: `${(run.ascent - run.descent) * run.size}px`,
                    letterSpacing: `${run.charSpacing}px`,
                    wordSpacing: `${run.wordSpacing}px`,
                    color: run.color,
                    minWidth: `${Math.max(run.advance / (run.hScale || 1), run.size)}px`,
                  }}
                  onCommit={(t) => props.onCommitRun(run, t)}
                  onCancel={props.onCancelRun}
                />
              );
            })()}

          {props.items.map((it) => {
            const sel = props.selection?.kind === "item" && props.selection.id === it.id;
            let b;
            if (it.kind === "addText") {
              const lines = it.text.split("\n");
              const longest = Math.max(1, ...lines.map((l) => l.length));
              b = rectBox(it.x, it.y - 0.25 * it.size - (lines.length - 1) * it.size * 1.2, longest * it.size * 0.55, it.size * 1.2 * lines.length, view.m);
            } else if (it.kind === "shape" && it.shape === "line") {
              b = rectBox(Math.min(it.x, it.x + it.width), Math.min(it.y, it.y + it.height), Math.abs(it.width) || 2, Math.abs(it.height) || 2, view.m);
            } else b = rectBox(it.x, it.y, it.width, it.height, view.m);
            const dx = move?.id === it.id && !move.resize ? move.dx : 0;
            const dy = move?.id === it.id && !move.resize ? move.dy : 0;
            const dw = move?.id === it.id && move.resize ? move.dx : 0;
            const dh = move?.id === it.id && move.resize ? move.dy : 0;
            return (
              <div
                key={it.id}
                data-item
                role="button"
                tabIndex={0}
                aria-label={`Selected ${it.kind === "addText" ? "text" : it.kind === "image" ? "image" : it.shape}. Drag to move.`}
                className={`absolute cursor-move rounded-sm ${sel ? "ring-2 ring-accent" : "hover:ring-1 hover:ring-accent/60"}`}
                style={{ left: b.left + dx - 2, top: b.top + dy - 2, width: Math.max(8, b.width + dw + 4), height: Math.max(8, b.height + dh + 4), touchAction: "none" }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  props.onSelectItem(it.id);
                  (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                  setMove({ id: it.id, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, resize: false });
                }}
              >
                {sel && it.kind !== "addText" && (
                  <span
                    aria-label="Resize"
                    className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-white bg-accent"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                      setMove({ id: it.id, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, resize: true });
                    }}
                  />
                )}
              </div>
            );
          })}

          {drag && (
            <div
              className="pointer-events-none absolute border-2 border-dashed border-accent bg-accent/10"
              style={{ left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }}
            />
          )}
          {props.overlayExtra}
        </div>
      )}
      {info.scanned && (
        <div className="absolute inset-x-2 bottom-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn shadow">
          This page is a scanned image, so it has no text to edit. You can still add text, images, shapes and signatures.
        </div>
      )}
    </div>
  );
}

function InlineTextEditor({
  initial,
  style,
  onCommit,
  onCancel,
}: {
  initial: string;
  style: React.CSSProperties;
  onCommit: (t: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    if (value !== initial) onCommit(value);
    else onCancel();
  };
  return (
    <input
      ref={ref}
      value={value}
      aria-label="Edit text"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          done.current = true;
          onCancel();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute left-0 top-0 m-0 border-0 bg-white/95 p-0 outline outline-2 outline-accent"
      style={{ transformOrigin: "0 0", ...style, width: `${Math.max(String(value).length + 2, 4)}ch` }}
    />
  );
}
