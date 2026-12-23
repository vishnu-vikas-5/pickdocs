"use client";

import { useEffect, useRef, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getImageWorker } from "@/lib/worker-client";
import { NO_ADJUSTMENTS, type Adjustments, type Point } from "@/core/image/pixels";
import { BeforeAfter, baseName, EXT, IMAGE_ACCEPT, isImageFile, MIME, PixelCanvas, Slider } from "./BeforeAfter";

type Format = "jpeg" | "png" | "webp";
type DocMode = "off" | "color" | "bw";
interface Pixels {
  data: ArrayBuffer;
  width: number;
  height: number;
}
const toImageData = (p: Pixels) => new ImageData(new Uint8ClampedArray(p.data), p.width, p.height);

const SLIDERS: { key: keyof Omit<Adjustments, "auto">; label: string; min: number; max: number }[] = [
  { key: "brightness", label: "Brightness", min: -100, max: 100 },
  { key: "contrast", label: "Contrast", min: -100, max: 100 },
  { key: "saturation", label: "Saturation", min: -100, max: 100 },
  { key: "warmth", label: "Warmth", min: -100, max: 100 },
  { key: "sharpness", label: "Sharpness", min: 0, max: 100 },
  { key: "denoise", label: "Noise reduction", min: 0, max: 100 },
];

let nextId = 1;

export function EnhanceTool() {
  const [file, setFile] = useState<{ name: string; id: string; width: number; height: number; size: number } | null>(null);
  const [original, setOriginal] = useState<ImageData | null>(null);
  const [result, setResult] = useState<ImageData | null>(null);
  const [adj, setAdj] = useState<Adjustments>(NO_ADJUSTMENTS);
  const [straighten, setStraighten] = useState(false);
  const [quad, setQuad] = useState<Point[] | null>(null);
  const [docMode, setDocMode] = useState<DocMode>("off");
  const [upscale, setUpscale] = useState(false);
  const [format, setFormat] = useState<Format>("jpeg");
  const [quality, setQuality] = useState(90);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ size: number; width: number; height: number } | null>(null);
  const seq = useRef(0);

  const onFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!isImageFile(f)) {
      setError("Please choose an image (JPEG, PNG or WebP).");
      return;
    }
    setError(null);
    setBusy({ value: 0.3, label: "Opening the image" });
    const id = `img${nextId++}`;
    try {
      const buf = await f.arrayBuffer();
      const res = await getImageWorker().call<{ width: number; height: number; preview: Pixels }>("load", { id, data: buf, type: f.type }, { transfer: [buf] });
      setFile({ name: f.name, id, width: res.width, height: res.height, size: f.size });
      setOriginal(toImageData(res.preview));
      setFormat(f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpeg");
    } catch (err) {
      const e = err as { message?: string; code?: string };
      setError(e.code === "too-large" ? e.message! : "This browser couldn't open that image. Try a JPEG, PNG or WebP file.");
    } finally {
      setBusy(null);
    }
  };

  // Live preview: re-render the preview-sized image whenever a setting changes.
  useEffect(() => {
    if (!file) return;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setRendering(true);
      setSaved(null);
      try {
        const res = await getImageWorker().call<Pixels>("render", {
          id: file.id,
          adj,
          doc: { quad: straighten && quad ? quad : undefined, mode: docMode },
        });
        if (my === seq.current) setResult(toImageData(res));
      } catch (err) {
        if ((err as { code?: string }).code !== "cancelled" && my === seq.current) setError((err as Error).message);
      } finally {
        if (my === seq.current) setRendering(false);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [file, adj, straighten, quad, docMode]);

  const toggleStraighten = async (on: boolean) => {
    setStraighten(on);
    setNotice(null);
    if (!on || !file || quad) return;
    const found = await getImageWorker().call<Point[] | null>("detect", { id: file.id });
    if (found) setQuad(found);
    else {
      const { width: w, height: h } = file;
      const m = 0.06;
      setQuad([
        [w * m, h * m],
        [w * (1 - m), h * m],
        [w * (1 - m), h * (1 - m)],
        [w * m, h * (1 - m)],
      ]);
      setNotice("I couldn't find the page edges by myself. Drag the four corners onto the corners of the page.");
    }
  };

  const tooBigToUpscale = !!file && file.width * file.height * 4 > 60_000_000;

  const download = async () => {
    if (!file) return;
    setError(null);
    setBusy({ value: 0, label: "Starting" });
    try {
      const res = await getImageWorker().call<{ bytes: ArrayBuffer; width: number; height: number }>(
        "exportEnhanced",
        { id: file.id, adj, doc: { quad: straighten && quad ? quad : undefined, mode: docMode }, upscale: upscale && !tooBigToUpscale, format, quality },
        { progress: (value, label) => setBusy({ value, label }) },
      );
      downloadBytes(res.bytes, `${baseName(file.name)}-enhanced.${EXT[format]}`, MIME[format]);
      setSaved({ size: res.bytes.byteLength, width: res.width, height: res.height });
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e.code !== "cancelled") setError(e.message ?? "Export failed.");
    } finally {
      setBusy(null);
    }
  };

  const startOver = () => {
    if (file) getImageWorker().call("release", { id: file.id }).catch(() => {});
    setFile(null);
    setOriginal(null);
    setResult(null);
    setAdj(NO_ADJUSTMENTS);
    setStraighten(false);
    setQuad(null);
    setDocMode("off");
    setUpscale(false);
    setError(null);
    setNotice(null);
    setSaved(null);
  };

  if (!file || !original) {
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {busy ? <ProgressBar value={busy.value} label={busy.label} /> : <DropZone accept={IMAGE_ACCEPT} onFiles={onFiles} title="Drop a photo to enhance" hint="JPEG, PNG or WebP. You can also straighten and clean a photographed page." />}
      </div>
    );
  }

  const set = (k: keyof Adjustments, v: number | boolean) => setAdj((a) => ({ ...a, [k]: v }));
  const showCorners = straighten && quad;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 truncate text-sm text-muted">
            <span className="font-medium text-ink">{file.name}</span> · {file.width} × {file.height} · {formatBytes(file.size)}
          </p>
          <div className="flex items-center gap-2">
            {rendering && <span className="text-sm text-muted">Updating…</span>}
            <Button variant="ghost" onClick={startOver}>
              Start over
            </Button>
          </div>
        </div>
        {showCorners ? (
          <div className="grid gap-4 md:grid-cols-2">
            <figure>
              <figcaption className="mb-1 text-sm text-muted">Page corners (drag them)</figcaption>
              <CornerEditor image={original} full={{ width: file.width, height: file.height }} quad={quad} onChange={setQuad} />
            </figure>
            <figure>
              <figcaption className="mb-1 text-sm text-muted">Result</figcaption>
              {result && <PixelCanvas image={result} className="rounded-xl ring-1 ring-line" label="Straightened page" />}
            </figure>
          </div>
        ) : (
          <BeforeAfter
            aspect={original.width / original.height}
            before={<PixelCanvas image={original} label="Original image" />}
            after={result && result.width === original.width ? <PixelCanvas image={result} label="Enhanced image" /> : <PixelCanvas image={original} label="Original image" />}
          />
        )}
        {notice && <Alert tone="info">{notice}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
        <p className="text-xs text-muted">The preview is scaled down for speed. Downloads are made from the full-size photo.</p>
      </section>

      <aside className="space-y-5">
        <div className="rounded-3xl border border-line bg-surface shadow-soft p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Adjust</h2>
            <Button variant="ghost" onClick={() => setAdj(NO_ADJUSTMENTS)}>
              Reset
            </Button>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={adj.auto} onChange={(e) => set("auto", e.target.checked)} />
            Auto-enhance (levels and colour balance)
          </label>
          <div className="mt-3 space-y-3">
            {SLIDERS.map((s) => (
              <Slider key={s.key} label={s.label} min={s.min} max={s.max} value={adj[s.key]} onChange={(v) => set(s.key, v)} />
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-line bg-surface shadow-soft p-4">
          <h2 className="font-semibold">Document mode</h2>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={straighten} onChange={(e) => toggleStraighten(e.target.checked)} />
            Straighten a photographed page
          </label>
          <fieldset className="mt-3">
            <legend className="text-sm">Clean up the page</legend>
            <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg bg-surface-2 p-1 text-sm">
              {(["off", "color", "bw"] as DocMode[]).map((m) => (
                <label key={m} className={`cursor-pointer rounded-md px-2 py-1.5 text-center ${docMode === m ? "bg-surface font-medium shadow-sm" : "text-muted"}`}>
                  <input type="radio" name="docmode" className="sr-only" checked={docMode === m} onChange={() => setDocMode(m)} />
                  {m === "off" ? "Off" : m === "color" ? "Colour" : "Black & white"}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="rounded-3xl border border-line bg-surface shadow-soft p-4">
          <h2 className="font-semibold">Download</h2>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={upscale && !tooBigToUpscale} disabled={tooBigToUpscale} onChange={(e) => setUpscale(e.target.checked)} />
            <span>
              Upscale 2×
              <span className="block text-xs text-muted">
                {tooBigToUpscale
                  ? "This photo is already too large to upscale in the browser."
                  : "Uses a high-quality resize filter. Edges look smoother when printed or zoomed, but it can't add detail that isn't in the photo."}
              </span>
            </span>
          </label>
          <label className="mt-3 block text-sm">
            Format
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2">
              <option value="jpeg">JPEG</option>
              <option value="png">PNG (lossless)</option>
              <option value="webp">WebP</option>
            </select>
          </label>
          {format !== "png" && (
            <div className="mt-3">
              <Slider label="Quality" min={40} max={100} value={quality} onChange={setQuality} />
            </div>
          )}
          <div className="mt-4">
            {busy ? (
              <ProgressBar value={busy.value} label={busy.label} />
            ) : (
              <Button variant="primary" className="w-full" onClick={download}>
                Download enhanced image
              </Button>
            )}
          </div>
          {saved && (
            <p className="mt-2 text-sm text-muted">
              Saved {saved.width} × {saved.height}, {formatBytes(saved.size)}.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}

function CornerEditor({ image, full, quad, onChange }: { image: ImageData; full: { width: number; height: number }; quad: Point[]; onChange: (q: Point[]) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  const r = Math.max(full.width, full.height) * 0.018;

  const toFull = (clientX: number, clientY: number): Point => {
    const b = svg.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(full.width, ((clientX - b.left) / b.width) * full.width)), Math.max(0, Math.min(full.height, ((clientY - b.top) / b.height) * full.height))];
  };
  const moveTo = (i: number, p: Point) => onChange(quad.map((q, j) => (j === i ? p : q)));
  const names = ["top left", "top right", "bottom right", "bottom left"];

  return (
    <div className="relative">
      <PixelCanvas image={image} className="rounded-xl ring-1 ring-line" label="Original photo" />
      <svg
        ref={svg}
        viewBox={`0 0 ${full.width} ${full.height}`}
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full touch-none"
        onPointerMove={(e) => drag.current !== null && moveTo(drag.current, toFull(e.clientX, e.clientY))}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <polygon points={quad.map((p) => p.join(",")).join(" ")} fill="rgba(20,184,166,0.15)" stroke="#14b8a6" strokeWidth={r / 3} />
        {quad.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={r}
            fill="#14b8a6"
            stroke="white"
            strokeWidth={r / 4}
            tabIndex={0}
            role="slider"
            aria-label={`Move the ${names[i]} corner with the arrow keys`}
            aria-valuetext={`${Math.round(x)}, ${Math.round(y)}`}
            className="cursor-grab focus:outline-none"
            onPointerDown={(e) => {
              drag.current = i;
              svg.current?.setPointerCapture(e.pointerId);
            }}
            onKeyDown={(e) => {
              const step = Math.max(full.width, full.height) * (e.shiftKey ? 0.02 : 0.005);
              const d: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
              const v = d[e.key];
              if (!v) return;
              e.preventDefault();
              moveTo(i, [Math.max(0, Math.min(full.width, x + v[0])), Math.max(0, Math.min(full.height, y + v[1]))]);
            }}
          />
        ))}
      </svg>
    </div>
  );
}
