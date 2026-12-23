"use client";

import type { Spot } from "@/core/watermark";

export interface WmState {
  kind: "text" | "image";
  text: string;
  family: "sans" | "serif" | "mono";
  bold: boolean;
  size: number; // text: points for PDFs, % of picture width for photos
  color: string;
  logo: { name: string; bytes: Uint8Array; mime: "image/png" | "image/jpeg"; url: string } | null;
  logoScale: number; // % of page or photo width
  opacity: number; // %
  angle: number;
  position: Spot;
  tile: boolean;
  gap: number; // %, relative spacing between tiles
  layer: "over" | "under";
}

export const defaultWm: WmState = {
  kind: "text",
  text: "CONFIDENTIAL",
  family: "sans",
  bold: true,
  size: 54,
  color: "#c4572f",
  logo: null,
  logoScale: 30,
  opacity: 25,
  angle: 45,
  position: "center",
  tile: false,
  gap: 30,
  layer: "over",
};

const SPOTS: Spot[] = ["top-left", "top-center", "top-right", "middle-left", "center", "middle-right", "bottom-left", "bottom-center", "bottom-right"];
const spotLabel = (s: Spot) => s.replace("-", " ").replace("center", "centre").replace(/^./, (c) => c.toUpperCase());

/** Turns any picture into PNG or JPEG bytes that a PDF can hold. */
export async function readLogo(file: File): Promise<WmState["logo"]> {
  let mime: "image/png" | "image/jpeg";
  let bytes: Uint8Array;
  if (file.type === "image/png" || file.type === "image/jpeg") {
    mime = file.type;
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    const bmp = await createImageBitmap(file);
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
    if (!blob) throw new Error("That picture couldn't be read.");
    mime = "image/png";
    bytes = new Uint8Array(await blob.arrayBuffer());
  }
  return { name: file.name, bytes, mime, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })) };
}

export function WatermarkControls({ value, onChange, sizeLabel, sizeMin, sizeMax, showLayer }: { value: WmState; onChange: (v: WmState) => void; sizeLabel: string; sizeMin: number; sizeMax: number; showLayer: boolean }) {
  const set = <K extends keyof WmState>(k: K, v: WmState[K]) => onChange({ ...value, [k]: v });
  const field = "mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2";
  const seg = (on: boolean) => `rounded-full px-4 py-1.5 text-sm transition-colors ${on ? "bg-ink text-bg font-medium" : "text-muted hover:text-ink"}`;
  return (
    <div className="space-y-4 text-sm">
      <div className="inline-flex rounded-full border border-line bg-bg p-1" role="radiogroup" aria-label="Watermark type">
        <button type="button" role="radio" aria-checked={value.kind === "text"} className={seg(value.kind === "text")} onClick={() => set("kind", "text")}>
          Text
        </button>
        <button type="button" role="radio" aria-checked={value.kind === "image"} className={seg(value.kind === "image")} onClick={() => set("kind", "image")}>
          Logo or picture
        </button>
      </div>

      {value.kind === "text" ? (
        <div className="space-y-3">
          <input value={value.text} onChange={(e) => set("text", e.target.value)} aria-label="Watermark text" placeholder="Type your watermark" className={field} />
          <p className="text-xs text-muted">Any language works, including ₹, தமிழ் and हिन्दी.</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              Font
              <select value={value.family} onChange={(e) => set("family", e.target.value as WmState["family"])} className={field}>
                <option value="sans">Sans serif</option>
                <option value="serif">Serif</option>
                <option value="mono">Typewriter</option>
              </select>
            </label>
            <label className="block">
              Colour
              <span className="mt-1 flex items-center gap-2 rounded-xl border border-line bg-bg px-2 py-1.5">
                <input type="color" value={value.color} onChange={(e) => set("color", e.target.value)} className="h-6 w-8 cursor-pointer border-0 bg-transparent" />
                <span className="font-mono text-xs text-muted">{value.color}</span>
              </span>
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={value.bold} onChange={(e) => set("bold", e.target.checked)} /> Bold
          </label>
          <Slider label={sizeLabel} value={value.size} min={sizeMin} max={sizeMax} onChange={(v) => set("size", v)} />
        </div>
      ) : (
        <div className="space-y-3">
          <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-line bg-bg p-3 hover:border-accent">
            {value.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={value.logo.url} alt="" className="h-12 w-12 rounded-lg object-contain" />
            ) : (
              <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-surface-2 text-xl text-muted">+</span>
            )}
            <span className="min-w-0 flex-1 truncate">{value.logo ? value.logo.name : "Choose a logo (PNG with a clear background works best)"}</span>
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) onChange({ ...value, logo: await readLogo(f) });
              }}
            />
          </label>
          <Slider label="Logo size" suffix="% of the width" value={value.logoScale} min={5} max={100} onChange={(v) => set("logoScale", v)} />
        </div>
      )}

      <Slider label="Opacity" suffix="%" value={value.opacity} min={5} max={100} onChange={(v) => set("opacity", v)} />
      <div>
        <Slider label="Angle" suffix="°" value={value.angle} min={-90} max={90} onChange={(v) => set("angle", v)} />
        <div className="mt-1.5 flex gap-1.5">
          {[0, 45, -45, 90].map((a) => (
            <button key={a} type="button" onClick={() => set("angle", a)} className={`rounded-full border px-2.5 py-0.5 text-xs ${value.angle === a ? "border-accent bg-accent-soft" : "border-line"}`}>
              {a}°
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="inline-flex rounded-full border border-line bg-bg p-1" role="radiogroup" aria-label="Layout">
          <button type="button" role="radio" aria-checked={!value.tile} className={seg(!value.tile)} onClick={() => set("tile", false)}>
            Once
          </button>
          <button type="button" role="radio" aria-checked={value.tile} className={seg(value.tile)} onClick={() => set("tile", true)}>
            Repeat across
          </button>
        </div>
        {value.tile ? (
          <Slider label="Spacing" suffix="%" value={value.gap} min={10} max={200} onChange={(v) => set("gap", v)} />
        ) : (
          <div className="grid w-40 grid-cols-3 gap-1.5" role="radiogroup" aria-label="Where it goes">
            {SPOTS.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={value.position === s} aria-label={spotLabel(s)} title={spotLabel(s)} onClick={() => set("position", s)} className={`flex aspect-square items-center justify-center rounded-lg border ${value.position === s ? "border-accent bg-accent-soft" : "border-line bg-bg"}`}>
                <span className={`h-2 w-2 rounded-full ${value.position === s ? "bg-accent" : "bg-line"}`} />
              </button>
            ))}
          </div>
        )}
      </div>

      {showLayer && (
        <label className="block">
          Layer
          <select value={value.layer} onChange={(e) => set("layer", e.target.value as WmState["layer"])} className={field}>
            <option value="over">On top of the page</option>
            <option value="under">Behind the text and pictures</option>
          </select>
          {value.layer === "under" && <span className="mt-1 block text-xs text-muted">Pages with a solid white background or scanned pages will hide it.</span>}
        </label>
      )}
    </div>
  );
}

function Slider({ label, value, min, max, onChange, suffix = "" }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <label className="block">
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="font-mono text-xs text-muted">
          {value}
          {suffix}
        </span>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-[var(--accent)]" />
    </label>
  );
}

export const hexToRgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
