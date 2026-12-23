"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useMemo, useRef, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { IconArrowLeft, IconArrowRight, IconDownload, IconFile, IconGrip, IconLock, IconRotate, IconTrash } from "@/components/icons";
import { Alert, Button, formatBytes, IconButton, ProgressBar } from "@/components/ui";
import { openPdf, PdfPasswordError, downloadBytes } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import { forgetThumbnails, Thumbnail } from "./Thumbnail";

type Rot = 0 | 90 | 180 | 270;

interface PdfFile {
  id: string;
  name: string;
  size: number;
  data: Uint8Array;
  status: "loading" | "ready" | "password" | "error";
  password?: string;
  passwordWrong?: boolean;
  error?: string;
  doc?: PDFDocumentProxy;
  pageCount: number;
  hue: number;
}

interface PageItem {
  id: string;
  fileId: string;
  pageIndex: number;
  rotate: Rot;
}

const HUES = [172, 220, 28, 280, 340, 120, 48, 200];
let counter = 0;
const uid = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;

export function MergeTool() {
  const [files, setFiles] = useState<PdfFile[]>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const hueIdx = useRef(0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const fileById = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);

  const loadFile = useCallback(async (file: PdfFile, password?: string) => {
    try {
      const doc = await openPdf(file.data, password);
      const pageCount = doc.numPages;
      setFiles((fs) =>
        fs.map((f) => (f.id === file.id ? { ...f, doc, pageCount, status: "ready", password, passwordWrong: false } : f)),
      );
      setPages((ps) => [
        ...ps.filter((p) => p.fileId !== file.id),
        ...Array.from({ length: pageCount }, (_, i) => ({ id: uid("p"), fileId: file.id, pageIndex: i, rotate: 0 as Rot })),
      ]);
    } catch (err) {
      if (err instanceof PdfPasswordError) {
        setFiles((fs) => fs.map((f) => (f.id === file.id ? { ...f, status: "password", passwordWrong: err.incorrect } : f)));
      } else {
        setFiles((fs) =>
          fs.map((f) =>
            f.id === file.id ? { ...f, status: "error", error: "This file could not be read as a PDF. It may be damaged." } : f,
          ),
        );
      }
    }
  }, []);

  const addFiles = useCallback(
    async (list: File[]) => {
      setError(null);
      setResult(null);
      const accepted = list.filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
      if (accepted.length < list.length) setError("Some files were skipped because they are not PDFs.");
      const added: PdfFile[] = [];
      for (const f of accepted) {
        const data = new Uint8Array(await f.arrayBuffer());
        added.push({
          id: uid("f"),
          name: f.name,
          size: f.size,
          data,
          status: "loading",
          pageCount: 0,
          hue: HUES[hueIdx.current++ % HUES.length],
        });
      }
      setFiles((fs) => [...fs, ...added]);
      for (const f of added) await loadFile(f);
    },
    [loadFile],
  );

  const removeFile = (id: string) => {
    const f = fileById.get(id);
    f?.doc?.loadingTask.destroy();
    forgetThumbnails(id);
    setFiles((fs) => fs.filter((x) => x.id !== id));
    setPages((ps) => ps.filter((p) => p.fileId !== id));
    setResult(null);
  };

  /** Reordering files regroups the pages by file, keeping each file's own page order. */
  const applyFileOrder = (ordered: PdfFile[]) => {
    setFiles(ordered);
    setPages((ps) => ordered.flatMap((f) => ps.filter((p) => p.fileId === f.id)));
    setResult(null);
  };

  const onFileDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = files.findIndex((f) => f.id === e.active.id);
    const to = files.findIndex((f) => f.id === e.over!.id);
    applyFileOrder(arrayMove(files, from, to));
  };
  const onPageDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setPages((ps) => arrayMove(ps, ps.findIndex((p) => p.id === e.active.id), ps.findIndex((p) => p.id === e.over!.id)));
    setResult(null);
  };

  const movePage = (idx: number, dir: -1 | 1) => {
    setPages((ps) => (idx + dir < 0 || idx + dir >= ps.length ? ps : arrayMove(ps, idx, idx + dir)));
    setResult(null);
  };
  const rotatePage = (id: string) => {
    setPages((ps) => ps.map((p) => (p.id === id ? { ...p, rotate: (((p.rotate + 90) % 360) as Rot) } : p)));
    setResult(null);
  };
  const deletePage = (id: string) => {
    setPages((ps) => ps.filter((p) => p.id !== id));
    setResult(null);
  };

  const startOver = () => {
    getPdfWorker().reset();
    files.forEach((f) => {
      f.doc?.loadingTask.destroy();
      forgetThumbnails(f.id);
    });
    setFiles([]);
    setPages([]);
    setBusy(null);
    setError(null);
    setResult(null);
  };

  const readyFiles = files.filter((f) => f.status === "ready");
  const blocking = files.some((f) => f.status === "loading" || f.status === "password");
  const mergeable = pages.filter((p) => fileById.get(p.fileId)?.status === "ready");

  const merge = async () => {
    setError(null);
    setResult(null);
    const used = readyFiles.filter((f) => mergeable.some((p) => p.fileId === f.id));
    const index = new Map(used.map((f, i) => [f.id, i]));
    const payload = used.map((f) => ({ name: f.name, data: f.data.slice().buffer, password: f.password }));
    setBusy({ value: 0, label: "Starting" });
    try {
      const out = await getPdfWorker().call<ArrayBuffer>(
        "merge",
        {
          files: payload,
          pages: mergeable.map((p) => ({ file: index.get(p.fileId)!, page: p.pageIndex, rotate: p.rotate })),
        },
        { transfer: payload.map((p) => p.data), progress: (value, label) => setBusy({ value, label }) },
      );
      const base = used.length === 1 ? used[0].name.replace(/\.pdf$/i, "") : "merged";
      setResult({ bytes: new Uint8Array(out), name: `${base}-pickdocs.pdf` });
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e.code !== "cancelled") setError(e.message ?? "Merging failed.");
    } finally {
      setBusy(null);
    }
  };

  if (files.length === 0) {
    return (
      <div className="space-y-4">
        {error && <Alert tone="warning">{error}</Alert>}
        <DropZone
          accept="application/pdf,.pdf"
          multiple
          onFiles={addFiles}
          title="Drop PDFs here"
          hint="Add two or more PDFs. You can reorder files and pages, rotate or delete pages, then merge."
        />
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <aside className="space-y-4">
        <section aria-labelledby="files-heading" className="rounded-3xl border border-line bg-surface shadow-soft p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="files-heading" className="font-semibold">
              Files ({files.length})
            </h2>
            <span className="text-xs text-muted">Drag to reorder</span>
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onFileDragEnd}>
            <SortableContext items={files.map((f) => f.id)} strategy={verticalListSortingStrategy}>
              <ul className="space-y-2">
                {files.map((f, i) => (
                  <FileRow
                    key={f.id}
                    file={f}
                    index={i}
                    count={files.length}
                    onRemove={() => removeFile(f.id)}
                    onMove={(dir) => applyFileOrder(arrayMove(files, i, i + dir))}
                    onPassword={(pw) => {
                      setFiles((fs) => fs.map((x) => (x.id === f.id ? { ...x, status: "loading" } : x)));
                      loadFile(f, pw);
                    }}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          <div className="mt-3">
            <DropZone accept="application/pdf,.pdf" multiple compact onFiles={addFiles} title="Add more PDFs" />
          </div>
        </section>

        <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <p className="text-sm text-muted">
            {mergeable.length} page{mergeable.length === 1 ? "" : "s"} from {readyFiles.length} file
            {readyFiles.length === 1 ? "" : "s"}
          </p>
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" disabled={mergeable.length === 0 || blocking} onClick={merge}>
              Merge PDFs
            </Button>
          )}
          {blocking && !busy && <p className="text-xs text-muted">Waiting for every file to open first.</p>}
          {result && (
            <div className="space-y-2">
              <Alert tone="success" title="Your merged PDF is ready">
                {formatBytes(result.bytes.length)} · {mergeable.length} pages
              </Alert>
              <Button variant="primary" className="w-full" onClick={() => downloadBytes(result.bytes, result.name)}>
                <IconDownload width={18} height={18} /> Download merged PDF
              </Button>
            </div>
          )}
          {error && <Alert tone="error">{error}</Alert>}
          <Button variant="ghost" className="w-full" onClick={startOver}>
            Start over
          </Button>
        </section>
      </aside>

      <section aria-labelledby="pages-heading">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pages-heading" className="font-semibold">
            Pages in merge order
          </h2>
          <p className="text-xs text-muted">Drag pages, or use the arrow buttons. Rotation is applied when you merge.</p>
        </div>
        {mergeable.length === 0 ? (
          <p className="rounded-3xl border border-line bg-surface shadow-soft p-6 text-center text-muted">No pages yet.</p>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onPageDragEnd}>
            <SortableContext items={mergeable.map((p) => p.id)} strategy={rectSortingStrategy}>
              <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                {mergeable.map((p, i) => {
                  const f = fileById.get(p.fileId)!;
                  return (
                    <PageCard
                      key={p.id}
                      item={p}
                      file={f}
                      position={i}
                      total={mergeable.length}
                      onRotate={() => rotatePage(p.id)}
                      onDelete={() => deletePage(p.id)}
                      onMove={(dir) => movePage(pages.indexOf(p), dir)}
                    />
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </section>
    </div>
  );
}

function FileRow({
  file,
  index,
  count,
  onRemove,
  onMove,
  onPassword,
}: {
  file: PdfFile;
  index: number;
  count: number;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onPassword: (pw: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: file.id });
  const [pw, setPw] = useState("");
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-xl border border-line bg-bg p-2 ${isDragging ? "z-10 shadow-lg" : ""}`}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="cursor-grab touch-none rounded p-1 text-muted hover:bg-surface-2"
          aria-label={`Reorder ${file.name}`}
          {...attributes}
          {...listeners}
        >
          <IconGrip width={18} height={18} />
        </button>
        <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: `hsl(${file.hue} 65% 50%)` }} aria-hidden />
        <IconFile width={18} height={18} className="shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={file.name}>
            {file.name}
          </p>
          <p className="text-xs text-muted">
            {formatBytes(file.size)}
            {file.status === "ready" && ` · ${file.pageCount} page${file.pageCount === 1 ? "" : "s"}`}
            {file.status === "loading" && " · opening…"}
          </p>
        </div>
        <div className="flex shrink-0">
          <IconButton label={`Move ${file.name} up`} disabled={index === 0} onClick={() => onMove(-1)}>
            <IconArrowLeft width={16} height={16} className="rotate-90" />
          </IconButton>
          <IconButton label={`Move ${file.name} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
            <IconArrowRight width={16} height={16} className="rotate-90" />
          </IconButton>
          <IconButton label={`Remove ${file.name}`} onClick={onRemove}>
            <IconTrash width={16} height={16} />
          </IconButton>
        </div>
      </div>
      {file.status === "password" && (
        <form
          className="mt-2 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (pw) onPassword(pw);
          }}
        >
          <p className="flex items-center gap-1 text-xs text-warn">
            <IconLock width={14} height={14} />
            {file.passwordWrong ? "That password is not correct. Try again." : "This PDF is password-protected."}
          </p>
          <div className="flex gap-2">
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Password"
              aria-label={`Password for ${file.name}`}
              autoComplete="off"
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm"
            />
            <Button type="submit" variant="primary">
              Unlock
            </Button>
          </div>
          <p className="text-xs text-muted">The password is used only in this tab to open the file.</p>
        </form>
      )}
      {file.status === "error" && <p className="mt-2 text-xs text-danger">{file.error}</p>}
    </li>
  );
}

function PageCard({
  item,
  file,
  position,
  total,
  onRotate,
  onDelete,
  onMove,
}: {
  item: PageItem;
  file: PdfFile;
  position: number;
  total: number;
  onRotate: () => void;
  onDelete: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const label = `Page ${item.pageIndex + 1} of ${file.name}`;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-xl border border-line bg-surface p-2 ${isDragging ? "z-10 shadow-lg ring-2 ring-accent" : ""}`}
    >
      <div {...attributes} {...listeners} aria-label={`${label}, position ${position + 1}. Press space to pick up.`} className="cursor-grab touch-manipulation">
        {file.doc && <Thumbnail doc={file.doc} cacheKey={file.id} pageIndex={item.pageIndex} rotate={item.rotate} alt={label} />}
      </div>
      <div className="mt-2 flex items-center justify-between gap-1">
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: `hsl(${file.hue} 65% 50%)` }} aria-hidden />
          <span className="truncate">
            {position + 1}. p{item.pageIndex + 1}
          </span>
        </span>
        <div className="flex">
          <IconButton label={`Move ${label} earlier`} disabled={position === 0} onClick={() => onMove(-1)}>
            <IconArrowLeft width={15} height={15} />
          </IconButton>
          <IconButton label={`Move ${label} later`} disabled={position === total - 1} onClick={() => onMove(1)}>
            <IconArrowRight width={15} height={15} />
          </IconButton>
          <IconButton label={`Rotate ${label}`} onClick={onRotate}>
            <IconRotate width={15} height={15} />
          </IconButton>
          <IconButton label={`Delete ${label}`} onClick={onDelete}>
            <IconTrash width={15} height={15} />
          </IconButton>
        </div>
      </div>
    </li>
  );
}
