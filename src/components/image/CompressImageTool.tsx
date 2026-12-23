"use client";

import { zipSync } from "fflate";
import { useEffect, useMemo, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { IconDownload } from "@/components/icons";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getImageWorker } from "@/lib/worker-client";
import { BeforeAfter, baseName, EXT, IMAGE_ACCEPT, isImageFile, MIME, Slider } from "./BeforeAfter";

type Format = "jpeg" | "png" | "webp";
type OutFormat = Format | "same";

interface Result {
  bytes: Uint8Array;
  width: number;
  height: number;
  quality: number;
  format: Format;
  keptOriginal: boolean;
  missedTarget: boolean;
  original: { width: number; height: number };
}
interface Row {
  id: number;
  file: File;
  status: "waiting" | "working" | "done" | "error";
  result?: Result;
  error?: string;
}

let nextId = 1;

function sameFormat(f: File): Format {
  if (f.type === "image/png") return "png";
  if (f.type === "image/webp") return "webp";
  if (f.type === "image/gif") return "png";
  return "jpeg";
}

function outName(r: Row) {
  const fmt = r.result!.format;
  if (r.result!.keptOriginal) return r.file.name;
  return `${baseName(r.file.name)}-small.${EXT[fmt]}`;
}

export function CompressImageTool() {
  const [rows, setRows] = useState<Row[]>([]);
  const [format, setFormat] = useState<OutFormat>("same");
  const [quality, setQuality] = useState(75);
  const [resize, setResize] = useState(false);
  const [maxEdge, setMaxEdge] = useState(2000);
  const [useTarget, setUseTarget] = useState(false);
  const [targetKb, setTargetKb] = useState(300);
  const [running, setRunning] = useState<{ value: number; label?: string; index: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addFiles = (files: File[]) => {
    const ok = files.filter(isImageFile);
    if (ok.length < files.length) setError(`${files.length - ok.length} file(s) were skipped because they aren't images.`);
    else setError(null);
    setRows((r) => [...r, ...ok.map((file) => ({ id: nextId++, file, status: "waiting" as const }))]);
  };

  const run = async () => {
    setError(null);
    const list = rows.map((r) => ({ ...r, status: "waiting" as const, result: undefined, error: undefined }));
    setRows(list);
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      const fmt = format === "same" ? sameFormat(row.file) : format;
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: "working" } : r)));
      setRunning({ value: 0, index: i });
      try {
        const buf = await row.file.arrayBuffer();
        const targetBytes = useTarget && fmt !== "png" ? targetKb * 1024 : undefined;
        const res = await getImageWorker().call<{ bytes: ArrayBuffer; width: number; height: number; quality: number; original: { width: number; height: number } }>(
          "compressImage",
          { data: buf, type: row.file.type, format: fmt, quality, maxEdge: resize ? maxEdge : undefined, targetBytes },
          { transfer: [buf], progress: (value, label) => setRunning({ value, label, index: i }) },
        );
        let bytes = new Uint8Array(res.bytes);
        let keptOriginal = false;
        const resized = res.width !== res.original.width || res.height !== res.original.height;
        if (bytes.length >= row.file.size && fmt === sameFormat(row.file) && !resized && row.file.type !== "image/gif") {
          bytes = new Uint8Array(await row.file.arrayBuffer());
          keptOriginal = true;
        }
        const result: Result = { bytes, width: res.width, height: res.height, quality: res.quality, format: fmt, keptOriginal, missedTarget: !!targetBytes && bytes.length > targetBytes, original: res.original };
        setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: "done", result } : r)));
      } catch (err) {
        const e = err as { message?: string; code?: string };
        if (e.code === "cancelled") break;
        const msg = e.code === "too-large" ? e.message : "This image couldn't be opened in this browser.";
        setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: "error", error: msg } : r)));
      }
    }
    setRunning(null);
  };

  const done = rows.filter((r) => r.status === "done" && r.result);
  const totals = useMemo(() => {
    const before = done.reduce((s, r) => s + r.file.size, 0);
    const after = done.reduce((s, r) => s + r.result!.bytes.length, 0);
    return { before, after };
  }, [done]);

  const downloadZip = () => {
    const used = new Set<string>();
    const files: Record<string, Uint8Array> = {};
    for (const r of done) {
      let name = outName(r);
      let n = 2;
      while (used.has(name)) name = name.replace(/(\.[^.]+)$/, `-${n++}$1`);
      used.add(name);
      files[name] = r.result!.bytes;
    }
    downloadBytes(zipSync(files, { level: 0 }), "pick-docs-images.zip", "application/zip");
  };

  const startOver = () => {
    getImageWorker().reset();
    setRows([]);
    setRunning(null);
    setSelected(null);
    setError(null);
  };

  if (rows.length === 0) {
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <DropZone accept={IMAGE_ACCEPT} multiple onFiles={addFiles} title="Drop images to compress" hint="JPEG, PNG and WebP. Add one or many; you can download them all as a ZIP." />
      </div>
    );
  }

  const sel = rows.find((r) => r.id === selected && r.result);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">
            {rows.length} image{rows.length === 1 ? "" : "s"}
            {done.length > 0 && totals.before > 0 && (
              <>
                {" "}
                · {formatBytes(totals.before)} → {formatBytes(totals.after)} ({Math.round((1 - totals.after / totals.before) * 100)}% smaller)
              </>
            )}
          </p>
          <div className="flex gap-2">
            {done.length > 1 && (
              <Button onClick={downloadZip}>
                <IconDownload width={16} height={16} /> Download all (ZIP)
              </Button>
            )}
            <Button variant="ghost" onClick={startOver}>
              Start over
            </Button>
          </div>
        </div>
        {error && <Alert tone="warning">{error}</Alert>}
        <ul className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface shadow-soft">
          {rows.map((r, i) => {
            const res = r.result;
            const pct = res ? Math.round((1 - res.bytes.length / r.file.size) * 100) : 0;
            return (
              <li key={r.id} className={`flex flex-wrap items-center gap-3 p-3 ${selected === r.id ? "bg-accent-soft" : ""}`}>
                <Thumb file={r.file} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{r.file.name}</p>
                  <p className="text-xs text-muted">
                    {formatBytes(r.file.size)}
                    {res && (
                      <>
                        {" → "}
                        <span className="font-medium text-ink">{formatBytes(res.bytes.length)}</span>
                        {res.keptOriginal ? " · already well compressed, original kept" : pct >= 0 ? ` · ${pct}% smaller` : ` · ${-pct}% larger`}
                        {!res.keptOriginal && ` · ${res.format.toUpperCase()} ${res.width}×${res.height}`}
                        {res.missedTarget && " · couldn't reach the target size"}
                      </>
                    )}
                    {r.status === "error" && <span className="text-danger"> · {r.error}</span>}
                  </p>
                  {r.status === "working" && running && running.index === i && (
                    <div className="mt-1">
                      <ProgressBar value={running.value} label={running.label} />
                    </div>
                  )}
                </div>
                {res ? (
                  <div className="flex gap-1">
                    <Button variant="ghost" onClick={() => setSelected(selected === r.id ? null : r.id)} aria-pressed={selected === r.id}>
                      Compare
                    </Button>
                    <Button onClick={() => downloadBytes(res.bytes, outName(r), MIME[res.format])}>
                      <IconDownload width={16} height={16} /> Download
                    </Button>
                  </div>
                ) : (
                  !running && (
                    <Button variant="ghost" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} aria-label={`Remove ${r.file.name}`}>
                      Remove
                    </Button>
                  )
                )}
              </li>
            );
          })}
        </ul>
        {!running && <DropZone compact accept={IMAGE_ACCEPT} multiple onFiles={addFiles} title="Add more images" />}
        {sel && sel.result && <Compare row={sel} />}
      </section>

      <aside className="space-y-5">
        <div className="space-y-4 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <h2 className="font-semibold">Settings</h2>
          <label className="block text-sm">
            Format
            <select value={format} onChange={(e) => setFormat(e.target.value as OutFormat)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2">
              <option value="same">Keep each file&apos;s format</option>
              <option value="jpeg">JPEG (mozjpeg)</option>
              <option value="webp">WebP</option>
              <option value="png">PNG (lossless, oxipng)</option>
            </select>
          </label>
          <Slider label="Quality" min={10} max={95} value={quality} onChange={setQuality} disabled={useTarget || format === "png"} />
          {format === "png" && <p className="text-xs text-muted">PNG is lossless, so quality doesn&apos;t apply. Pick JPEG or WebP for much smaller photos.</p>}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={useTarget} onChange={(e) => setUseTarget(e.target.checked)} />
            Aim for a size per image
          </label>
          {useTarget && (
            <label className="block text-sm">
              Target size (KB)
              <input type="number" min={10} step={10} value={targetKb} onChange={(e) => setTargetKb(Math.max(10, Number(e.target.value) || 10))} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2" />
              <span className="mt-1 block text-xs text-muted">Best effort: the highest quality that fits. PNG files keep their size target off.</span>
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={resize} onChange={(e) => setResize(e.target.checked)} />
            Shrink large images
          </label>
          {resize && (
            <label className="block text-sm">
              Longest side (pixels)
              <input type="number" min={100} step={100} value={maxEdge} onChange={(e) => setMaxEdge(Math.max(100, Number(e.target.value) || 100))} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2" />
            </label>
          )}
          <p className="text-xs text-muted">Camera details and GPS location aren&apos;t copied into compressed files.</p>
          <Button variant="primary" className="w-full" onClick={run} disabled={!!running}>
            {running ? "Compressing…" : done.length ? "Compress again" : `Compress ${rows.length === 1 ? "image" : `${rows.length} images`}`}
          </Button>
        </div>
      </aside>
    </div>
  );
}

function useObjectUrl(data: Blob | null) {
  const url = useMemo(() => (data ? URL.createObjectURL(data) : null), [data]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return url;
}

function Thumb({ file }: { file: File }) {
  const url = useObjectUrl(file);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover ring-1 ring-line" /> : <span className="h-12 w-12 shrink-0 rounded-md bg-surface-2" />;
}

function Compare({ row }: { row: Row }) {
  const res = row.result!;
  const after = useMemo(() => new Blob([res.bytes as BlobPart], { type: MIME[res.format] }), [res]);
  const a = useObjectUrl(row.file);
  const b = useObjectUrl(after);
  if (!a || !b) return null;
  return (
    <div className="rounded-3xl border border-line bg-surface shadow-soft p-4">
      <p className="mb-2 text-sm">
        <span className="font-medium">{row.file.name}</span>: {formatBytes(row.file.size)} → {formatBytes(res.bytes.length)}. Zoom in on your device to check fine detail.
      </p>
      <BeforeAfter
        aspect={res.width / res.height}
        // eslint-disable-next-line @next/next/no-img-element
        before={<img src={a} alt="Original" className="h-full w-full object-contain" draggable={false} />}
        // eslint-disable-next-line @next/next/no-img-element
        after={<img src={b} alt="Compressed" className="h-full w-full object-contain" draggable={false} />}
      />
    </div>
  );
}
