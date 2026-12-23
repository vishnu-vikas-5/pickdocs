"use client";

import { zipSync } from "fflate";
import { useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { defaultWm, WatermarkControls, type WmState } from "./controls";
import { drawWatermark, loadWatermarkFonts } from "./canvasWatermark";

const MAX_PIXELS = 36_000_000;
const photoDefaults: WmState = { ...defaultWm, size: 8, opacity: 35, color: "#ffffff", text: "© Your name", angle: 0, position: "bottom-right", logoScale: 20 };

function outType(file: File) {
  if (file.type === "image/jpeg" || file.type === "image/webp" || file.type === "image/png") return file.type;
  return "image/png";
}
const extFor = (t: string) => (t === "image/jpeg" ? "jpg" : t === "image/webp" ? "webp" : "png");

export function WatermarkImageTool() {
  const [files, setFiles] = useState<File[]>([]);
  const [wm, setWm] = useState<WmState>(photoDefaults);
  const [logoBmp, setLogoBmp] = useState<ImageBitmap | null>(null);
  const [first, setFirst] = useState<ImageBitmap | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    loadWatermarkFonts()
      .catch(() => {})
      .finally(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!files[0]) return;
    createImageBitmap(files[0], { imageOrientation: "from-image" })
      .then((b) => (cancelled ? b.close() : setFirst(b)))
      .catch(() => !cancelled && setErr(`${files[0].name} couldn't be opened as a picture.`));
    return () => {
      cancelled = true;
    };
  }, [files]);

  useEffect(() => {
    let cancelled = false;
    if (!wm.logo) return;
    createImageBitmap(new Blob([wm.logo.bytes as BlobPart], { type: wm.logo.mime })).then((b) => !cancelled && setLogoBmp(b));
    return () => {
      cancelled = true;
    };
  }, [wm.logo]);

  // Live preview of the first photo.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !first || !fontsReady) return;
    const scale = Math.min(1, 1100 / Math.max(first.width, first.height));
    c.width = Math.round(first.width * scale);
    c.height = Math.round(first.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(first, 0, 0, c.width, c.height);
    drawWatermark(ctx, c.width, c.height, wm, wm.kind === "image" ? logoBmp : null);
  }, [first, wm, logoBmp, fontsReady]);

  const add = (list: File[]) => {
    const pics = list.filter((f) => f.type.startsWith("image/"));
    setErr(pics.length < list.length ? "Some files weren't pictures and were left out." : null);
    setDone(null);
    setFiles((cur) => [...cur, ...pics]);
  };

  const run = async () => {
    setErr(null);
    setDone(null);
    const out: Record<string, Uint8Array> = {};
    let total = 0;
    let shrunk = false;
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setBusy({ value: i / files.length, label: `Marking ${f.name}` });
        const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
        let s = 1;
        if (bmp.width * bmp.height > MAX_PIXELS) {
          s = Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height));
          shrunk = true;
        }
        const c = document.createElement("canvas");
        c.width = Math.round(bmp.width * s);
        c.height = Math.round(bmp.height * s);
        const ctx = c.getContext("2d")!;
        ctx.drawImage(bmp, 0, 0, c.width, c.height);
        bmp.close();
        drawWatermark(ctx, c.width, c.height, wm, wm.kind === "image" ? logoBmp : null);
        const type = outType(f);
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.92));
        c.width = c.height = 0;
        if (!blob) throw new Error(`${f.name} couldn't be saved.`);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        total += bytes.length;
        let name = `${f.name.replace(/\.[^.]+$/, "")}-watermarked.${extFor(type)}`;
        for (let k = 2; out[name]; k++) name = name.replace(/(-\d+)?\.(\w+)$/, `-${k}.$2`);
        out[name] = bytes;
      }
      const names = Object.keys(out);
      if (names.length === 1) downloadBytes(out[names[0]], names[0], outType(files[0]));
      else downloadBytes(zipSync(out, { level: 0 }), "watermarked-photos.zip", "application/zip");
      setDone(`Saved ${names.length} photo${names.length === 1 ? "" : "s"} (${formatBytes(total)}).${shrunk ? " Very large photos were made a little smaller so your device could handle them." : ""}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!files.length)
    return (
      <div className="space-y-4">
        {err && <Alert tone="error">{err}</Alert>}
        <DropZone accept="image/*" multiple onFiles={add} title="Drop photos to watermark" hint="Add your name, a © line or your logo. Do one photo or a whole batch." />
      </div>
    );

  const ready = wm.kind === "text" ? wm.text.trim().length > 0 : !!logoBmp;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">
            {files.length} photo{files.length === 1 ? "" : "s"}
            {files.length > 1 && " · the preview shows the first one"}
          </p>
          <div className="flex gap-2">
            <label className="inline-flex cursor-pointer items-center rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium hover:border-accent">
              Add more
              <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => (add([...(e.target.files ?? [])]), (e.target.value = ""))} />
            </label>
            <Button variant="ghost" onClick={() => (setFiles([]), setFirst(null), setDone(null))}>
              Start over
            </Button>
          </div>
        </div>
        <div className="flex min-h-[320px] items-center justify-center rounded-3xl border border-line bg-surface-2/60 p-4">
          <canvas ref={canvas} aria-label="Preview of the watermarked photo" className="max-h-[70vh] max-w-full rounded-lg shadow-lift" />
        </div>
      </section>
      <aside className="space-y-4">
        <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <h2 className="font-display text-2xl font-medium">Watermark</h2>
          <WatermarkControls value={wm} onChange={setWm} sizeLabel="Text size (% of photo width)" sizeMin={1} sizeMax={40} showLayer={false} />
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" disabled={!ready} onClick={run}>
              Watermark and download
            </Button>
          )}
          <p className="text-xs text-muted">Photos keep their format (JPEG, PNG or WebP). Location and camera details are not copied into the new files.</p>
          {err && <Alert tone="error">{err}</Alert>}
          {done && <Alert tone="success">{done}</Alert>}
        </div>
      </aside>
    </div>
  );
}
