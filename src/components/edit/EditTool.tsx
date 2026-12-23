"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { IconDownload } from "@/components/icons";
import { Alert, Button, ProgressBar } from "@/components/ui";
import { BUNDLED_FONTS, type Style } from "@/core/edit/fontmatch";
import { downloadBytes, loadPdfJs, openPdf, PdfPasswordError } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import { CompareView } from "./CompareView";
import { Dialog } from "./Dialog";
import { fontSizePt, type M6 } from "./geometry";
import { PageView } from "./PageView";
import { SignaturePad } from "./SignaturePad";
import {
  hexToRgb,
  newId,
  rgbToHex,
  textEditId,
  type DrawEdit,
  type Edit,
  type EditProblem,
  type FieldInfo,
  type Mode,
  type PageInfo,
  type RunInfo,
  type Selection,
  type TextEdit,
} from "./types";

interface Loaded {
  name: string;
  base: Uint8Array;
  origDoc: PDFDocumentProxy;
  pages: PageInfo[];
  fields: FieldInfo[];
  decrypted: boolean;
}

type History = { past: Edit[][]; present: Edit[]; future: Edit[][] };

const TOOLS: { mode: Mode; label: string; hint: string }[] = [
  { mode: "select", label: "Edit text", hint: "Click any text to change it" },
  { mode: "addText", label: "Add text", hint: "Click where the new text should go" },
  { mode: "highlight", label: "Highlight", hint: "Drag over the area to highlight" },
  { mode: "rect", label: "Rectangle", hint: "Drag to draw a rectangle" },
  { mode: "ellipse", label: "Ellipse", hint: "Drag to draw an ellipse" },
  { mode: "line", label: "Line", hint: "Drag to draw a line" },
];

export function EditTool() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [opening, setOpening] = useState<{ value: number; label?: string } | null>(null);
  const [pending, setPending] = useState<{ file: File; data: Uint8Array; wrong: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<History>({ past: [], present: [], future: [] });
  const [out, setOut] = useState<{ bytes: Uint8Array; doc: PDFDocumentProxy; version: number } | null>(null);
  const [applying, setApplying] = useState(false);
  const [problems, setProblems] = useState<EditProblem[]>([]);
  const [mode, setMode] = useState<Mode>("select");
  const [selection, setSelection] = useState<Selection>(null);
  const [editingRun, setEditingRun] = useState<{ page: number; runId: string } | null>(null);
  const [glyphDialog, setGlyphDialog] = useState<{ edit: TextEdit; problem: EditProblem } | null>(null);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [newText, setNewText] = useState<{ page: number; x: number; y: number } | null>(null);
  const [compare, setCompare] = useState(false);
  const [width, setWidth] = useState(800);
  const [fontMap, setFontMap] = useState<Map<string, string>>(new Map());
  const [currentPage, setCurrentPage] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const views = useRef(new Map<number, M6>());
  const applySeq = useRef(0);
  const mappedPages = useRef(new Set<number>());
  const imageInput = useRef<HTMLInputElement>(null);
  const [style, setStyle] = useState({ color: "#1f2937", size: 14, font: "arimo", fontStyle: "regular" as Style, stroke: "#d92d20", fill: "", lineWidth: 2 });

  const edits = history.present;

  // ---- layout width ------------------------------------------------------
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.min(960, Math.max(280, el.clientWidth - 8))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  // ---- opening -----------------------------------------------------------
  const open = useCallback(async (file: File, data: Uint8Array, password?: string) => {
    setError(null);
    setOpening({ value: 0.02, label: "Opening" });
    try {
      let origDoc: PDFDocumentProxy;
      try {
        origDoc = await openPdf(data, password);
      } catch (err) {
        if (err instanceof PdfPasswordError) {
          setPending({ file, data, wrong: err.incorrect });
          setOpening(null);
          return;
        }
        throw err;
      }
      const buf = data.slice().buffer;
      const res = await getPdfWorker().call<{ pages: PageInfo[]; fields: FieldInfo[]; decrypted: boolean; base: ArrayBuffer | null }>(
        "editOpen",
        { data: buf, password },
        { transfer: [buf], progress: (value, label) => setOpening({ value, label }) },
      );
      setPending(null);
      setLoaded({ name: file.name, base: res.base ? new Uint8Array(res.base) : data, origDoc, pages: res.pages, fields: res.fields, decrypted: res.decrypted });
      setHistory({ past: [], present: [], future: [] });
      setOut(null);
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e.code === "password" || e.code === "password-wrong") setPending({ file, data, wrong: e.code === "password-wrong" });
      else setError(e.message ?? "This PDF could not be opened.");
    } finally {
      setOpening(null);
    }
  }, []);

  const onFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!(f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"))) {
      setError("Please choose a PDF file.");
      return;
    }
    await open(f, new Uint8Array(await f.arrayBuffer()));
  };

  const startOver = () => {
    getPdfWorker().call("editClose", {}).catch(() => {});
    loaded?.origDoc.loadingTask.destroy();
    out?.doc.loadingTask.destroy();
    setLoaded(null);
    setOut(null);
    setHistory({ past: [], present: [], future: [] });
    setSelection(null);
    setEditingRun(null);
    setProblems([]);
    setError(null);
    setCompare(false);
    fontMap.clear();
    mappedPages.current.clear();
  };

  // ---- applying edits ----------------------------------------------------
  useEffect(() => {
    if (!loaded) return;
    const seq = ++applySeq.current;
    const t = setTimeout(async () => {
      if (edits.length === 0) {
        setOut((o) => {
          o?.doc.loadingTask.destroy();
          return null;
        });
        setProblems([]);
        setApplying(false);
        return;
      }
      setApplying(true);
      try {
        const res = await getPdfWorker().call<{ bytes: ArrayBuffer; problems: EditProblem[] }>("editApply", { edits });
        if (seq !== applySeq.current) return;
        const bytes = new Uint8Array(res.bytes);
        const doc = await openPdf(bytes);
        if (seq !== applySeq.current) {
          doc.loadingTask.destroy();
          return;
        }
        setOut((o) => {
          o?.doc.loadingTask.destroy();
          return { bytes, doc, version: seq };
        });
        setProblems(res.problems);
        const glyph = res.problems.find((p) => p.kind === "missing-glyphs");
        if (glyph) {
          const edit = edits.find((e) => e.id === glyph.editId);
          if (edit?.kind === "text") setGlyphDialog({ edit, problem: glyph });
        }
      } catch (err) {
        if (seq === applySeq.current) setError((err as Error).message ?? "The edits could not be applied.");
      } finally {
        if (seq === applySeq.current) setApplying(false);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [edits, loaded]);

  // ---- history helpers ---------------------------------------------------
  const commit = useCallback((next: Edit[]) => {
    setHistory((h) => ({ past: [...h.past, h.present].slice(-100), present: next, future: [] }));
  }, []);
  const replaceEdit = useCallback(
    (id: string, fn: (e: Edit | undefined) => Edit | null, record = true) => {
      setHistory((h) => {
        const idx = h.present.findIndex((e) => e.id === id);
        const updated = fn(idx >= 0 ? h.present[idx] : undefined);
        let next = [...h.present];
        if (idx >= 0) {
          if (updated) next[idx] = updated;
          else next = next.filter((_, i) => i !== idx);
        } else if (updated) next.push(updated);
        return record ? { past: [...h.past, h.present].slice(-100), present: next, future: [] } : { ...h, present: next };
      });
    },
    [],
  );
  const undo = useCallback(() => setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h)), []);
  const redo = useCallback(() => setHistory((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h)), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selection?.kind === "item") {
        e.preventDefault();
        replaceEdit(selection.id, () => null);
        setSelection(null);
      } else if (e.key === "Escape") {
        setSelection(null);
        setMode("select");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, selection, replaceEdit]);

  // ---- font family mapping (pdf.js loaded font names) ----------------------
  const ensureFontMap = useCallback(
    async (page: number) => {
      if (!loaded || mappedPages.current.has(page)) return;
      mappedPages.current.add(page);
      try {
        const pdfjs = await loadPdfJs();
        const p = await loaded.origDoc.getPage(page + 1);
        const ops = await p.getOperatorList();
        const names: string[] = [];
        ops.fnArray.forEach((fn, i) => {
          if (fn === pdfjs.OPS.setFont) names.push(String(ops.argsArray[i][0]));
        });
        const seq = loaded.pages[page].tfSequence;
        setFontMap((m) => {
          const next = new Map(m);
          seq.forEach((tag, i) => {
            if (tag && names[i] && !next.has(tag)) next.set(tag, names[i]);
          });
          return next;
        });
      } catch {
        /* fall back to generic fonts */
      }
    },
    [loaded],
  );

  // ---- derived -----------------------------------------------------------
  const textEdits = useMemo(() => {
    const m = new Map<string, TextEdit>();
    for (const e of edits) if (e.kind === "text") m.set(e.id, e);
    return m;
  }, [edits]);
  const itemsByPage = useMemo(() => {
    const m = new Map<number, DrawEdit[]>();
    for (const e of edits) if (e.kind === "addText" || e.kind === "image" || e.kind === "shape") m.set(e.page, [...(m.get(e.page) ?? []), e]);
    return m;
  }, [edits]);
  const changedPages = useMemo(() => {
    const s = new Set<number>();
    for (const e of edits) if ("page" in e) s.add(e.page);
    if (edits.some((e) => e.kind === "form")) loaded?.fields.forEach((f) => f.widgets.forEach((w) => s.add(w.page)));
    return s;
  }, [edits, loaded]);

  const selectedRun: { run: RunInfo; page: number } | null = useMemo(() => {
    if (!loaded || selection?.kind !== "run") return null;
    const run = loaded.pages[selection.page]?.runs.find((r) => r.id === selection.runId);
    return run ? { run, page: selection.page } : null;
  }, [loaded, selection]);
  const selectedItem = selection?.kind === "item" ? (edits.find((e) => e.id === selection.id) as DrawEdit | undefined) : undefined;

  // ---- actions -----------------------------------------------------------
  const onSelectRun = useCallback(
    async (page: number, run: RunInfo) => {
      setSelection({ kind: "run", page, runId: run.id });
      setCurrentPage(page);
      if (!run.editable) return;
      await ensureFontMap(page);
      setEditingRun({ page, runId: run.id });
    },
    [ensureFontMap],
  );

  const onCommitRun = (page: number, run: RunInfo, text: string) => {
    setEditingRun(null);
    const id = textEditId(page, run.id);
    if (text === run.text) replaceEdit(id, () => null);
    else replaceEdit(id, (prev) => ({ kind: "text", id, page, runId: run.id, text, substitute: (prev as TextEdit | undefined)?.substitute }));
  };

  const defaultPoint = (page: number) => {
    const v = views.current.get(page);
    if (!v) return { x: 72, y: 400 };
    const det = v[0] * v[3] - v[1] * v[2] || 1;
    // centre of the viewport area in PDF space
    const cx = width / 2, cy = Math.min(400, (width * 1.3) / 2);
    return { x: (v[3] * (cx - v[4]) - v[2] * (cy - v[5])) / det, y: (-v[1] * (cx - v[4]) + v[0] * (cy - v[5])) / det };
  };

  const addImage = async (bytes: Uint8Array, mime: string, w: number, h: number, signature = false) => {
    let data = bytes;
    let type = mime;
    if (mime !== "image/png" && mime !== "image/jpeg") {
      // Convert other formats (WebP, GIF…) to PNG in the browser.
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d")!.drawImage(bmp, 0, 0);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
      if (!blob) return;
      data = new Uint8Array(await blob.arrayBuffer());
      type = "image/png";
    }
    const page = currentPage;
    const p = defaultPoint(page);
    const targetW = signature ? 160 : Math.min(220, w);
    const targetH = (targetW * h) / w;
    const id = newId("img");
    commit([...edits, { kind: "image", id, page, x: p.x - targetW / 2, y: p.y - targetH / 2, width: targetW, height: targetH, bytes: data, mime: type as "image/png" | "image/jpeg" }]);
    setSelection({ kind: "item", id });
    setMode("select");
  };

  const onCreateAt = (page: number, x: number, y: number, w: number, h: number) => {
    setCurrentPage(page);
    if (mode === "addText") {
      setNewText({ page, x, y });
      return;
    }
    const id = newId("shp");
    const shape = mode === "highlight" ? "highlight" : mode === "rect" ? "rect" : mode === "ellipse" ? "ellipse" : "line";
    commit([
      ...edits,
      {
        kind: "shape",
        id,
        page,
        shape,
        x,
        y,
        width: w,
        height: h,
        stroke: shape === "highlight" ? undefined : hexToRgb(style.stroke),
        fill: shape === "highlight" ? hexToRgb("#ffe94d") : style.fill ? hexToRgb(style.fill) : undefined,
        lineWidth: style.lineWidth,
      },
    ]);
    setSelection({ kind: "item", id });
  };

  const addTextAt = (text: string) => {
    if (!newText || !text.trim()) return setNewText(null);
    const { page, x, y } = newText;
    const id = newId("txt");
    commit([...edits, { kind: "addText", id, page, x, y, text, size: style.size, color: hexToRgb(style.color), font: { kind: "bundled", key: style.font, style: style.fontStyle } }]);
    setSelection({ kind: "item", id });
    setMode("select");
    setNewText(null);
  };

  const onMoveItem = (id: string, dx: number, dy: number, resize: boolean) => {
    replaceEdit(id, (e) => {
      if (!e || !(e.kind === "addText" || e.kind === "image" || e.kind === "shape")) return e ?? null;
      if (resize && e.kind !== "addText") {
        if (e.kind === "image") {
          const ratio = e.height / e.width;
          const nw = Math.max(10, e.width + dx);
          return { ...e, width: nw, y: e.y + e.height - nw * ratio, height: nw * ratio };
        }
        return { ...e, width: e.width + dx, y: e.y + dy, height: e.height - dy };
      }
      return { ...e, x: e.x + dx, y: e.y + dy };
    });
  };

  const download = () => {
    if (!loaded) return;
    const bytes = out?.bytes ?? loaded.base;
    downloadBytes(bytes, loaded.name.replace(/\.pdf$/i, "") + "-edited.pdf");
  };

  const onViewport = useCallback((page: number, m: M6) => {
    views.current.set(page, m);
  }, []);

  // ---- render --------------------------------------------------------------
  if (!loaded) {
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {opening ? (
          <div className="rounded-3xl border border-line bg-surface shadow-soft p-8">
            <ProgressBar value={opening.value} label={opening.label} />
          </div>
        ) : pending ? (
          <PasswordForm
            name={pending.file.name}
            wrong={pending.wrong}
            onSubmit={(pw) => open(pending.file, pending.data, pw)}
            onCancel={() => setPending(null)}
          />
        ) : (
          <DropZone accept="application/pdf,.pdf" onFiles={onFiles} title="Drop a PDF to edit" hint="Click any text to change it in its original font. Everything you did not touch stays exactly as it was." />
        )}
      </div>
    );
  }

  const activeTool = TOOLS.find((t) => t.mode === mode)!;
  const glyphProblemsOther = problems.filter((p) => p.kind !== "missing-glyphs");

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="min-w-0">
        <div className="sticky top-16 z-20 -mx-1 mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface/95 p-1.5 backdrop-blur" role="toolbar" aria-label="Editing tools">
          {TOOLS.map((t) => (
            <button
              key={t.mode}
              type="button"
              aria-pressed={mode === t.mode}
              onClick={() => {
                setMode(t.mode);
                setEditingRun(null);
              }}
              className={`rounded-xl px-3.5 py-1.5 text-sm ${mode === t.mode ? "bg-accent font-medium text-white dark:text-[#06211e]" : "hover:bg-surface-2"}`}
            >
              {t.label}
            </button>
          ))}
          <button type="button" className="rounded-xl px-3.5 py-1.5 text-sm hover:bg-surface-2" onClick={() => imageInput.current?.click()}>
            Image
          </button>
          <button type="button" className="rounded-xl px-3.5 py-1.5 text-sm hover:bg-surface-2" onClick={() => setSignatureOpen(true)}>
            Signature
          </button>
          <span className="mx-1 h-6 w-px bg-line" aria-hidden />
          <button type="button" className="rounded-xl px-3.5 py-1.5 text-sm hover:bg-surface-2 disabled:opacity-40" onClick={undo} disabled={!history.past.length} aria-label="Undo">
            Undo
          </button>
          <button type="button" className="rounded-xl px-3.5 py-1.5 text-sm hover:bg-surface-2 disabled:opacity-40" onClick={redo} disabled={!history.future.length} aria-label="Redo">
            Redo
          </button>
          <button type="button" aria-pressed={compare} className={`rounded-xl px-3.5 py-1.5 text-sm disabled:opacity-40 ${compare ? "bg-surface-2 font-medium" : "hover:bg-surface-2"}`} onClick={() => setCompare((c) => !c)} disabled={!out}>
            Compare
          </button>
          <input
            ref={imageInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const bytes = new Uint8Array(await f.arrayBuffer());
              const bmp = await createImageBitmap(f);
              await addImage(bytes, f.type, bmp.width, bmp.height);
            }}
          />
        </div>
        <p className="mb-3 text-sm text-muted" aria-live="polite">
          {applying ? "Applying your edits…" : activeTool.hint}
        </p>
        {loaded.decrypted && (
          <div className="mb-3">
            <Alert tone="warning">This file was password-protected. The edited copy you download will not have a password.</Alert>
          </div>
        )}
        {glyphProblemsOther.map((p) => (
          <div key={p.editId} className="mb-3">
            <Alert tone="warning">{p.message}</Alert>
          </div>
        ))}
        {error && (
          <div className="mb-3">
            <Alert tone="error">{error}</Alert>
          </div>
        )}
        <div ref={containerRef} className="space-y-6">
          {compare && out ? (
            <CompareView original={loaded.origDoc} edited={out.doc} pageCount={loaded.pages.length} initialPage={[...changedPages][0] ?? 0} width={width} />
          ) : (
            loaded.pages.map((info) => {
              const useOut = out && changedPages.has(info.index);
              return (
                <div key={info.index} onPointerDown={() => setCurrentPage(info.index)}>
                  <PageView
                    doc={useOut ? out!.doc : loaded.origDoc}
                    docVersion={useOut ? out!.version : 0}
                    pageIndex={info.index}
                    info={info}
                    width={width}
                    mode={mode}
                    selection={selection}
                    textEdits={textEdits}
                    items={itemsByPage.get(info.index) ?? []}
                    fontFamily={(tag) => (tag ? fontMap.get(tag) : undefined)}
                    onSelectRun={(run) => onSelectRun(info.index, run)}
                    onCommitRun={(run, text) => onCommitRun(info.index, run, text)}
                    onCancelRun={() => setEditingRun(null)}
                    editingRunId={editingRun?.page === info.index ? editingRun.runId : null}
                    onSelectItem={(id) => setSelection(id ? { kind: "item", id } : null)}
                    onCreateAt={onCreateAt}
                    onMoveItem={onMoveItem}
                    onViewport={onViewport}
                  />
                  <p className="mt-1 text-center text-xs text-muted">Page {info.index + 1}</p>
                </div>
              );
            })
          )}
        </div>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
        <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <p className="truncate text-sm font-medium" title={loaded.name}>
            {loaded.name}
          </p>
          <p className="text-xs text-muted">
            {edits.length === 0 ? "No changes yet" : `${edits.length} change${edits.length === 1 ? "" : "s"}`}
          </p>
          <Button variant="primary" className="w-full" onClick={download} disabled={applying}>
            <IconDownload width={18} height={18} /> Download edited PDF
          </Button>
          <Button variant="ghost" className="w-full" onClick={startOver}>
            Start over
          </Button>
        </section>

        <Inspector
          selectedRun={selectedRun}
          textEdit={selectedRun ? textEdits.get(textEditId(selectedRun.page, selectedRun.run.id)) : undefined}
          item={selectedItem}
          style={style}
          setStyle={setStyle}
          onRevertRun={() => selectedRun && replaceEdit(textEditId(selectedRun.page, selectedRun.run.id), () => null)}
          onEditRun={() => selectedRun && onSelectRun(selectedRun.page, selectedRun.run)}
          onDeleteRun={() => selectedRun && replaceEdit(textEditId(selectedRun.page, selectedRun.run.id), () => ({ kind: "text", id: textEditId(selectedRun.page, selectedRun.run.id), page: selectedRun.page, runId: selectedRun.run.id, text: "" }))}
          onUpdateItem={(fn) => selectedItem && replaceEdit(selectedItem.id, (e) => (e ? fn(e as DrawEdit) : null))}
          onDeleteItem={() => {
            if (selectedItem) replaceEdit(selectedItem.id, () => null);
            setSelection(null);
          }}
        />

        {loaded.fields.length > 0 && (
          <FormPanel
            fields={loaded.fields}
            edits={edits}
            onChange={(name, value) => replaceEdit(`f:${name}`, () => ({ kind: "form", id: `f:${name}`, name, value }))}
          />
        )}
        {loaded.pages.some((p) => p.scanned) && (
          <Alert tone="info" title="Scanned pages">
            {loaded.pages.filter((p) => p.scanned).length} page(s) are scanned images without text. Making them searchable with OCR will be a separate, optional step.
          </Alert>
        )}
      </aside>

      {glyphDialog && (
        <MissingGlyphDialog
          problem={glyphDialog.problem}
          onSubstitute={(key, st) => {
            const e = glyphDialog.edit;
            replaceEdit(e.id, () => ({ ...e, substitute: { kind: "bundled", key, style: st } }), false);
            setGlyphDialog(null);
          }}
          onCustom={(bytes, name) => {
            const e = glyphDialog.edit;
            replaceEdit(e.id, () => ({ ...e, substitute: { kind: "custom", bytes, name } }), false);
            setGlyphDialog(null);
          }}
          onCancel={() => {
            const e = glyphDialog.edit;
            setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [] } : { ...h, present: h.present.filter((x) => x.id !== e.id) }));
            setGlyphDialog(null);
          }}
        />
      )}
      {newText && <AddTextDialog onAdd={addTextAt} onCancel={() => setNewText(null)} />}
      {signatureOpen && (
        <Dialog title="Add a signature" onClose={() => setSignatureOpen(false)}>
          <p className="mb-3 text-sm text-muted">Draw your signature below, or add a picture of it with the Image button. You can move and resize it on the page afterwards.</p>
          <SignaturePad
            onCancel={() => setSignatureOpen(false)}
            onDone={(png, w, h) => {
              setSignatureOpen(false);
              addImage(png, "image/png", w, h, true);
            }}
          />
        </Dialog>
      )}
    </div>
  );
}

function AddTextDialog({ onAdd, onCancel }: { onAdd: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  return (
    <Dialog title="Add text" onClose={onCancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAdd(text);
        }}
        className="space-y-3"
      >
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onAdd(text);
          }}
          rows={3}
          aria-label="Text to add"
          className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-ink"
        />
        <p className="text-xs text-muted">Font, size and colour come from the toolbar. You can change them and move the text afterwards.</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!text.trim()}>
            Add text
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PasswordForm({ name, wrong, onSubmit, onCancel }: { name: string; wrong: boolean; onSubmit: (pw: string) => void; onCancel: () => void }) {
  const [pw, setPw] = useState("");
  return (
    <form
      className="mx-auto max-w-md space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (pw) onSubmit(pw);
      }}
    >
      <Alert tone="warning" title="This PDF is password-protected">
        {wrong ? "That password is not correct. Try again." : `Enter the password for ${name} to open it.`}
      </Alert>
      <input
        type="password"
        autoFocus
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        aria-label="PDF password"
        autoComplete="off"
        className="w-full rounded-lg border border-line bg-bg px-3 py-2"
      />
      <p className="text-xs text-muted">The password is only used in this tab to unlock the file. The edited copy will not have a password.</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary">
          Unlock
        </Button>
      </div>
    </form>
  );
}

const STYLE_LABEL: Record<Style, string> = { regular: "Regular", bold: "Bold", italic: "Italic", bolditalic: "Bold italic" };

function Inspector(props: {
  selectedRun: { run: RunInfo; page: number } | null;
  textEdit?: TextEdit;
  item?: DrawEdit;
  style: { color: string; size: number; font: string; fontStyle: Style; stroke: string; fill: string; lineWidth: number };
  setStyle: (s: { color: string; size: number; font: string; fontStyle: Style; stroke: string; fill: string; lineWidth: number }) => void;
  onRevertRun: () => void;
  onEditRun: () => void;
  onDeleteRun: () => void;
  onUpdateItem: (fn: (e: DrawEdit) => DrawEdit) => void;
  onDeleteItem: () => void;
}) {
  const { selectedRun, item, style, setStyle } = props;
  if (selectedRun) {
    const r = selectedRun.run;
    return (
      <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4 text-sm" aria-label="Text inspector">
        <h2 className="font-semibold">Selected text</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          <dt className="text-muted">Font</dt>
          <dd className="truncate" title={r.fontName}>
            {r.fontName}
          </dd>
          <dt className="text-muted">Size</dt>
          <dd>{fontSizePt(r.matrix, r.size).toFixed(1)} pt</dd>
          <dt className="text-muted">Colour</dt>
          <dd className="flex items-center gap-2">
            <span className="inline-block h-4 w-4 rounded border border-line" style={{ background: r.color }} />
            {r.color}
          </dd>
          <dt className="text-muted">Spacing</dt>
          <dd>
            {r.charSpacing ? `${r.charSpacing.toFixed(2)} char` : "normal"}
            {r.wordSpacing ? `, ${r.wordSpacing.toFixed(2)} word` : ""}
          </dd>
          <dt className="text-muted">Embedded</dt>
          <dd>{r.fontEmbedded ? (r.fontSubset ? "Yes (subset: only the characters used)" : "Yes") : "No (your viewer supplies it)"}</dd>
        </dl>
        {r.editable ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={props.onEditRun}>
              Edit
            </Button>
            <Button variant="danger" onClick={props.onDeleteRun}>
              Delete text
            </Button>
            {props.textEdit && <Button onClick={props.onRevertRun}>Revert</Button>}
          </div>
        ) : (
          <Alert tone="warning">{r.reason}</Alert>
        )}
        {props.textEdit?.substitute && (
          <p className="text-xs text-muted">
            New characters use {props.textEdit.substitute.kind === "custom" ? props.textEdit.substitute.name ?? "your font" : BUNDLED_FONTS.find((f) => f.key === props.textEdit!.substitute!.key)?.label} because the embedded font lacks them.
          </p>
        )}
      </section>
    );
  }
  const fontControls = (value: { font: string; fontStyle: Style; size: number; color: string }, onChange: (v: Partial<{ font: string; fontStyle: Style; size: number; color: string }>) => void) => (
    <div className="grid grid-cols-2 gap-2">
      <label className="col-span-2 text-xs text-muted">
        Font
        <select value={value.font} onChange={(e) => onChange({ font: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-sm text-ink">
          {BUNDLED_FONTS.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label} (like {f.matches.split(" (")[0]})
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs text-muted">
        Style
        <select value={value.fontStyle} onChange={(e) => onChange({ fontStyle: e.target.value as Style })} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-sm text-ink">
          {(Object.keys(STYLE_LABEL) as Style[]).map((s) => (
            <option key={s} value={s}>
              {STYLE_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs text-muted">
        Size (pt)
        <input type="number" min={4} max={200} value={value.size} onChange={(e) => onChange({ size: Number(e.target.value) || 12 })} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-sm text-ink" />
      </label>
      <label className="col-span-2 flex items-center gap-2 text-xs text-muted">
        Colour
        <input type="color" value={value.color} onChange={(e) => onChange({ color: e.target.value })} className="h-8 w-12 rounded border border-line" />
      </label>
    </div>
  );

  if (item) {
    return (
      <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4 text-sm" aria-label="Item inspector">
        <h2 className="font-semibold">{item.kind === "addText" ? "Added text" : item.kind === "image" ? "Image" : item.shape === "highlight" ? "Highlight" : "Shape"}</h2>
        {item.kind === "addText" && (
          <>
            <label className="block text-xs text-muted">
              Text
              <textarea
                value={item.text}
                onChange={(e) => props.onUpdateItem((it) => ({ ...(it as typeof item), text: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5 text-sm text-ink"
                rows={3}
              />
            </label>
            {fontControls(
              {
                font: item.font.kind === "bundled" ? item.font.key : "arimo",
                fontStyle: item.font.kind === "bundled" ? item.font.style : "regular",
                size: item.size,
                color: rgbToHex(item.color),
              },
              (v) =>
                props.onUpdateItem((it) => {
                  const t = it as typeof item;
                  const cur = t.font.kind === "bundled" ? t.font : { kind: "bundled" as const, key: "arimo", style: "regular" as Style };
                  return { ...t, size: v.size ?? t.size, color: v.color ? hexToRgb(v.color) : t.color, font: { kind: "bundled", key: v.font ?? cur.key, style: v.fontStyle ?? cur.style } };
                }),
            )}
          </>
        )}
        {item.kind === "shape" && item.shape !== "highlight" && (
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 text-xs text-muted">
              Line
              <input type="color" value={rgbToHex(item.stroke ?? [0, 0, 0])} onChange={(e) => props.onUpdateItem((it) => ({ ...(it as typeof item), stroke: hexToRgb(e.target.value) }))} className="h-8 w-12 rounded border border-line" />
            </label>
            <label className="text-xs text-muted">
              Width
              <input type="number" min={0.5} max={20} step={0.5} value={item.lineWidth ?? 1.5} onChange={(e) => props.onUpdateItem((it) => ({ ...(it as typeof item), lineWidth: Number(e.target.value) || 1 }))} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1 text-sm text-ink" />
            </label>
            {item.shape !== "line" && (
              <label className="col-span-2 flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={!!item.fill} onChange={(e) => props.onUpdateItem((it) => ({ ...(it as typeof item), fill: e.target.checked ? [0.85, 0.92, 1] : undefined }))} />
                Fill
                {item.fill && (
                  <input type="color" value={rgbToHex(item.fill)} onChange={(e) => props.onUpdateItem((it) => ({ ...(it as typeof item), fill: hexToRgb(e.target.value) }))} className="h-8 w-12 rounded border border-line" />
                )}
              </label>
            )}
          </div>
        )}
        {item.kind === "shape" && item.shape === "highlight" && (
          <label className="flex items-center gap-2 text-xs text-muted">
            Colour
            <input type="color" value={rgbToHex(item.fill ?? [1, 0.91, 0.3])} onChange={(e) => props.onUpdateItem((it) => ({ ...(it as typeof item), fill: hexToRgb(e.target.value) }))} className="h-8 w-12 rounded border border-line" />
          </label>
        )}
        <p className="text-xs text-muted">Drag it on the page to move it.{item.kind !== "addText" ? " Drag the dot to resize." : ""}</p>
        <Button variant="danger" onClick={props.onDeleteItem}>
          Remove
        </Button>
      </section>
    );
  }
  return (
    <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4 text-sm" aria-label="New item settings">
      <h2 className="font-semibold">New text and shapes</h2>
      {fontControls(style, (v) => setStyle({ ...style, ...v }))}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center gap-2 text-xs text-muted">
          Shape line
          <input type="color" value={style.stroke} onChange={(e) => setStyle({ ...style, stroke: e.target.value })} className="h-8 w-12 rounded border border-line" />
        </label>
        <label className="text-xs text-muted">
          Line width
          <input type="number" min={0.5} max={20} step={0.5} value={style.lineWidth} onChange={(e) => setStyle({ ...style, lineWidth: Number(e.target.value) || 1 })} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1 text-sm text-ink" />
        </label>
      </div>
      <p className="text-xs text-muted">Click any text on the page to see its font, size and colour.</p>
    </section>
  );
}

function FormPanel({ fields, edits, onChange }: { fields: FieldInfo[]; edits: Edit[]; onChange: (name: string, value: string | boolean | string[]) => void }) {
  const current = (f: FieldInfo) => {
    const e = edits.find((x) => x.kind === "form" && x.name === f.name) as Extract<Edit, { kind: "form" }> | undefined;
    return e ? e.value : f.value;
  };
  return (
    <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4 text-sm" aria-labelledby="form-heading">
      <h2 id="form-heading" className="font-semibold">
        Form fields ({fields.length})
      </h2>
      <div className="space-y-3">
        {fields.map((f) => {
          const v = current(f);
          const label = (
            <span className="block truncate text-xs text-muted" title={f.name}>
              {f.name}
              {f.widgets[0] && f.widgets[0].page >= 0 ? ` · page ${f.widgets[0].page + 1}` : ""}
            </span>
          );
          if (f.type === "text")
            return (
              <label key={f.name} className="block">
                {label}
                {f.multiline ? (
                  <textarea disabled={f.readOnly} defaultValue={String(v)} onBlur={(e) => e.target.value !== String(v) && onChange(f.name, e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5" rows={3} />
                ) : (
                  <input disabled={f.readOnly} defaultValue={String(v)} onBlur={(e) => e.target.value !== String(v) && onChange(f.name, e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5" />
                )}
              </label>
            );
          if (f.type === "checkbox")
            return (
              <label key={f.name} className="flex items-center gap-2">
                <input type="checkbox" disabled={f.readOnly} checked={!!v} onChange={(e) => onChange(f.name, e.target.checked)} />
                <span className="truncate">{f.name}</span>
              </label>
            );
          if (f.type === "radio" || f.type === "dropdown")
            return (
              <label key={f.name} className="block">
                {label}
                <select disabled={f.readOnly} value={String(v)} onChange={(e) => onChange(f.name, e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5">
                  <option value="">Choose…</option>
                  {f.options?.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </label>
            );
          if (f.type === "list")
            return (
              <label key={f.name} className="block">
                {label}
                <select multiple disabled={f.readOnly} value={v as string[]} onChange={(e) => onChange(f.name, Array.from(e.target.selectedOptions).map((o) => o.value))} className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-1.5">
                  {f.options?.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </label>
            );
          return (
            <p key={f.name} className="text-xs text-muted">
              {f.name}: this field type can&apos;t be filled here.
            </p>
          );
        })}
      </div>
    </section>
  );
}

function MissingGlyphDialog({
  problem,
  onSubstitute,
  onCustom,
  onCancel,
}: {
  problem: EditProblem;
  onSubstitute: (key: string, style: Style) => void;
  onCustom: (bytes: Uint8Array, name: string) => void;
  onCancel: () => void;
}) {
  const [key, setKey] = useState(problem.suggestion?.key ?? "arimo");
  const [st, setSt] = useState<Style>(problem.suggestion?.style ?? "regular");
  const [localErr, setLocalErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const missing = (problem.missing ?? []).map((c) => (c === " " ? "space" : c));
  const hasLocalFonts = typeof window !== "undefined" && "queryLocalFonts" in window;
  const family = BUNDLED_FONTS.find((f) => f.key === key);

  const useLocal = async () => {
    setLocalErr(null);
    try {
      const fonts = await (window as unknown as { queryLocalFonts(): Promise<{ postscriptName: string; fullName: string; blob(): Promise<Blob> }[]> }).queryLocalFonts();
      const want = (problem.fontName ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const match = fonts.find((f) => f.postscriptName.toLowerCase().replace(/[^a-z0-9]/g, "") === want) ?? fonts.find((f) => f.fullName.toLowerCase().replace(/[^a-z0-9]/g, "") === want);
      if (!match) {
        setLocalErr(`${problem.fontName} is not installed on this device.`);
        return;
      }
      const blob = await match.blob();
      onCustom(new Uint8Array(await blob.arrayBuffer()), match.fullName);
    } catch {
      setLocalErr("Your browser did not allow access to installed fonts.");
    }
  };

  return (
    <Dialog title="Some characters aren't in this font" onClose={onCancel}>
      <div className="space-y-4 text-sm">
        <p>
          The PDF only contains the characters of <strong>{problem.fontName}</strong> that it already used. These characters you typed are missing:
        </p>
        <p className="flex flex-wrap gap-2" aria-label="Missing characters">
          {missing.map((c) => (
            <span key={c} className="rounded-md border border-warn/50 bg-warn-soft px-2 py-1 font-mono text-base text-warn">
              {c}
            </span>
          ))}
        </p>
        <p className="text-muted">Nothing has been changed. Choose how to continue:</p>
        <div className="space-y-2 rounded-xl border border-line p-3">
          <p className="font-medium">Use a close open-source match for the new characters</p>
          <div className="flex flex-wrap gap-2">
            <select value={key} onChange={(e) => setKey(e.target.value)} className="rounded-lg border border-line bg-bg px-2 py-1.5">
              {BUNDLED_FONTS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
            <select value={st} onChange={(e) => setSt(e.target.value as Style)} className="rounded-lg border border-line bg-bg px-2 py-1.5">
              {(Object.keys(STYLE_LABEL) as Style[]).map((s) => (
                <option key={s} value={s}>
                  {STYLE_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted">
            {family?.label} has the same character widths as {family?.matches.split(" (")[0]}. Only the characters listed above will use it; the rest of the text keeps its original font. You can compare the result before downloading, and Undo it.
          </p>
          <PreviewSample family={key} style={st} text={missing.filter((c) => c !== "space").join(" ")} />
          <Button variant="primary" onClick={() => onSubstitute(key, st)}>
            Use {family?.label}
          </Button>
        </div>
        <div className="space-y-2 rounded-xl border border-line p-3">
          <p className="font-medium">Embed the full font</p>
          <p className="text-xs text-muted">If you have the complete {problem.fontName} font, Pick Docs can embed it for the new characters.</p>
          <div className="flex flex-wrap gap-2">
            {hasLocalFonts && <Button onClick={useLocal}>Use the font installed on this device</Button>}
            <Button onClick={() => fileRef.current?.click()}>Choose a font file (.ttf or .otf)</Button>
            <input
              ref={fileRef}
              type="file"
              accept=".ttf,.otf,font/ttf,font/otf"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) onCustom(new Uint8Array(await f.arrayBuffer()), f.name);
              }}
            />
          </div>
          {localErr && <p className="text-xs text-danger">{localErr}</p>}
        </div>
        <div className="flex justify-end">
          <Button variant="ghost" onClick={onCancel}>
            Cancel this edit
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function PreviewSample({ family, style, text }: { family: string; style: Style; text: string }) {
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const name = `pd-preview-${family}-${style}`;
    const face = new FontFace(name, `url(/vendor/fonts/${family}-${style}.ttf)`);
    face
      .load()
      .then((f) => {
        document.fonts.add(f);
        if (!cancelled) setReady(name);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [family, style]);
  if (!text) return null;
  return (
    <p className="rounded-lg bg-bg px-3 py-2 text-2xl" style={{ fontFamily: ready ? `"${ready}"` : "inherit" }} aria-label="Preview of the replacement characters">
      {text}
    </p>
  );
}
