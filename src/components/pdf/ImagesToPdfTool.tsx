"use client";

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { IconArrowLeft, IconArrowRight, IconTrash } from "@/components/icons";
import { Alert, Button, formatBytes, IconButton, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import type { PageSize } from "@/core/pdftools";

interface Item {
  id: string;
  name: string;
  size: number;
  file: File;
  url: string;
}

let nextId = 1;
const loadExifr = () => import("exifr").then((m) => m.default);

/** Gives pdf-lib a JPEG or PNG it can embed, upright. */
async function prepare(file: File): Promise<{ bytes: ArrayBuffer; mime: "image/jpeg" | "image/png"; note?: string }> {
  const bytes = await file.arrayBuffer();
  const isJpeg = file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
  const isPng = file.type === "image/png" || /\.png$/i.test(file.name);
  if (isPng) return { bytes, mime: "image/png" };
  if (isJpeg) {
    let orientation = 1;
    try {
      orientation = (await (await loadExifr()).orientation(new Uint8Array(bytes))) ?? 1;
    } catch {}
    // A JPEG goes in as it is unless the camera stored it turned; PDFs ignore that flag.
    if (orientation === 1) return { bytes, mime: "image/jpeg" };
    return { ...(await redraw(file, "image/jpeg")), note: "turned upright" };
  }
  return { ...(await redraw(file, "image/png")), note: "converted to PNG" };
}

async function redraw(file: File, type: "image/jpeg" | "image/png") {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d")!;
  if (type === "image/jpeg") {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.95));
  c.width = c.height = 0;
  if (!blob) throw new Error(`${file.name} couldn't be read as a picture.`);
  return { bytes: await blob.arrayBuffer(), mime: type };
}

export function ImagesToPdfTool() {
  const [items, setItems] = useState<Item[]>([]);
  const [pageSize, setPageSize] = useState<PageSize>("a4");
  const [margin, setMargin] = useState(24);
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.url)), []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const add = (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name));
    if (pics.length < files.length) setErr("Some files weren't pictures and were left out.");
    else setErr(null);
    setItems((cur) => [...cur, ...pics.map((f) => ({ id: `img${nextId++}`, name: f.name, size: f.size, file: f, url: URL.createObjectURL(f) }))]);
  };
  const remove = (id: string) =>
    setItems((cur) => {
      const it = cur.find((i) => i.id === id);
      if (it) URL.revokeObjectURL(it.url);
      return cur.filter((i) => i.id !== id);
    });
  const move = (i: number, d: -1 | 1) => setItems((cur) => arrayMove(cur, i, i + d));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setItems((cur) => arrayMove(cur, cur.findIndex((i) => i.id === e.active.id), cur.findIndex((i) => i.id === e.over!.id)));
  };

  const run = async () => {
    setErr(null);
    setNotes([]);
    try {
      const images = [];
      const ns: string[] = [];
      for (let k = 0; k < items.length; k++) {
        setBusy({ value: (k / items.length) * 0.6, label: `Reading ${items[k].name}` });
        const p = await prepare(items[k].file);
        if (p.note) ns.push(`${items[k].name} was ${p.note}.`);
        images.push({ bytes: p.bytes, mime: p.mime });
      }
      const out = await getPdfWorker().call<ArrayBuffer>(
        "imagesToPdf",
        { images, pageSize, margin, landscapeAuto: auto },
        { transfer: images.map((i) => i.bytes), progress: (v, label) => setBusy({ value: 0.6 + v * 0.4, label }) },
      );
      downloadBytes(out, items.length === 1 ? items[0].name.replace(/\.[^.]+$/, "") + ".pdf" : "pictures.pdf");
      setNotes(ns);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!items.length)
    return (
      <div className="space-y-4">
        {err && <Alert tone="error">{err}</Alert>}
        <DropZone accept="image/*" multiple onFiles={add} title="Drop photos or scans" hint="JPEG and PNG go in untouched. Other formats are turned into PNG first." />
      </div>
    );

  const field = "mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2";
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">
            {items.length} picture{items.length === 1 ? "" : "s"} · drag to change the order
          </p>
          <div className="flex gap-2">
            <label className="inline-flex cursor-pointer items-center rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium hover:border-accent">
              Add more
              <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => (add([...(e.target.files ?? [])]), (e.target.value = ""))} />
            </label>
            <Button variant="ghost" onClick={() => (items.forEach((i) => URL.revokeObjectURL(i.url)), setItems([]))}>
              Start over
            </Button>
          </div>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={items.map((i) => i.id)} strategy={rectSortingStrategy}>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {items.map((it, i) => (
                <Tile key={it.id} item={it} index={i} last={i === items.length - 1} onRemove={() => remove(it.id)} onMove={(d) => move(i, d)} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      </section>
      <aside className="space-y-4">
        <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <h2 className="font-display text-2xl font-medium">Page settings</h2>
          <label className="block text-sm">
            Page size
            <select value={pageSize} onChange={(e) => setPageSize(e.target.value as PageSize)} className={field}>
              <option value="a4">A4</option>
              <option value="letter">US Letter</option>
              <option value="fit">Same as each picture</option>
            </select>
          </label>
          <label className="block text-sm">
            Margin
            <select value={margin} onChange={(e) => setMargin(Number(e.target.value))} className={field}>
              <option value={0}>None</option>
              <option value={12}>Small</option>
              <option value={24}>Medium</option>
              <option value={48}>Large</option>
            </select>
          </label>
          {pageSize !== "fit" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Turn the page sideways for wide pictures
            </label>
          )}
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" onClick={run}>
              Make PDF
            </Button>
          )}
          {err && <Alert tone="error">{err}</Alert>}
          {notes.length > 0 && <Alert tone="info">{notes.join(" ")}</Alert>}
        </div>
      </aside>
    </div>
  );
}

function Tile({ item, index, last, onRemove, onMove }: { item: Item; index: number; last: boolean; onRemove: () => void; onMove: (d: -1 | 1) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`rounded-2xl border border-line bg-surface p-2 ${isDragging ? "z-10 shadow-lift ring-2 ring-warm" : ""}`}>
      <div {...attributes} {...listeners} aria-label={`${item.name}, position ${index + 1}. Press space to pick up.`} className="flex aspect-[3/4] cursor-grab touch-manipulation items-center justify-center overflow-hidden rounded-xl bg-surface-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.url} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-1">
        <span className="min-w-0 truncate text-xs text-muted" title={item.name}>
          {index + 1}. {formatBytes(item.size)}
        </span>
        <span className="flex">
          <IconButton label={`Move ${item.name} earlier`} disabled={index === 0} onClick={() => onMove(-1)}>
            <IconArrowLeft width={16} height={16} />
          </IconButton>
          <IconButton label={`Move ${item.name} later`} disabled={last} onClick={() => onMove(1)}>
            <IconArrowRight width={16} height={16} />
          </IconButton>
          <IconButton label={`Remove ${item.name}`} onClick={onRemove}>
            <IconTrash width={16} height={16} />
          </IconButton>
        </span>
      </div>
    </li>
  );
}
