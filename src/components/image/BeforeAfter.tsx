"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Draws ImageData into a canvas that scales to its container width. */
export function PixelCanvas({ image, className = "", label }: { image: ImageData; className?: string; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = image.width;
    c.height = image.height;
    c.getContext("2d")!.putImageData(image, 0, 0);
  }, [image]);
  return <canvas ref={ref} role="img" aria-label={label} className={`block h-auto w-full ${className}`} />;
}

/**
 * A before/after comparison: the "after" layer sits on top and is clipped by a
 * draggable divider. Both layers must have the same aspect ratio.
 */
export function BeforeAfter({ before, after, aspect }: { before: ReactNode; after: ReactNode; aspect: number }) {
  const [split, setSplit] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const move = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setSplit(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };

  return (
    <div className="space-y-2">
      <div
        ref={box}
        className="relative w-full touch-none select-none overflow-hidden rounded-xl bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-[length:16px_16px] ring-1 ring-line"
        style={{ aspectRatio: String(aspect) }}
        onPointerDown={(e) => {
          dragging.current = true;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          move(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && move(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <div className="absolute inset-0">{before}</div>
        <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
          {after}
        </div>
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.3)]" style={{ left: `${split}%` }}>
          <span className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-xs font-bold text-black shadow">
            ⇆
          </span>
        </div>
        <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Before</span>
        <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">After</span>
      </div>
      <label className="flex items-center gap-2 text-sm text-muted">
        <span className="whitespace-nowrap">Before</span>
        <input type="range" min={0} max={100} value={Math.round(split)} onChange={(e) => setSplit(Number(e.target.value))} className="w-full" aria-label="Slide between before and after" />
        <span className="whitespace-nowrap">After</span>
      </label>
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled,
  suffix = "",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  suffix?: string;
}) {
  return (
    <label className={`block text-sm ${disabled ? "opacity-50" : ""}`}>
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="tabular-nums text-muted">
          {value > 0 && min < 0 ? "+" : ""}
          {value}
          {suffix}
        </span>
      </span>
      <input type="range" className="mt-1 w-full" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp,.jpg,.jpeg,.png,.webp,.avif";

export function isImageFile(f: File) {
  return f.type.startsWith("image/") || /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(f.name);
}

export function baseName(name: string) {
  return name.replace(/\.[^.]+$/, "");
}

export const EXT: Record<"jpeg" | "png" | "webp", string> = { jpeg: "jpg", png: "png", webp: "webp" };
export const MIME: Record<"jpeg" | "png" | "webp", string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
