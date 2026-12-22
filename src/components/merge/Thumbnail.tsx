"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { renderThumbnail } from "@/lib/pdfjs";

// Small render queue so a 500-page file does not try to draw every page at once.
const cache = new Map<string, Promise<string>>();
let active = 0;
const queue: (() => void)[] = [];
function schedule<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      active++;
      job()
        .then(resolve, reject)
        .finally(() => {
          active--;
          queue.shift()?.();
        });
    };
    if (active < 2) run();
    else queue.push(run);
  });
}

export function forgetThumbnails(prefix: string) {
  for (const [key, p] of cache) {
    if (key.startsWith(prefix)) {
      p.then((url) => url && URL.revokeObjectURL(url)).catch(() => {});
      cache.delete(key);
    }
  }
}

export function Thumbnail({
  doc,
  cacheKey,
  pageIndex,
  rotate,
  width = 140,
  alt,
}: {
  doc: PDFDocumentProxy;
  cacheKey: string;
  pageIndex: number;
  rotate: number;
  width?: number;
  alt: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        obs.disconnect();
        const key = `${cacheKey}:${pageIndex}`;
        let p = cache.get(key);
        if (!p) {
          p = schedule(() => renderThumbnail(doc, pageIndex, width));
          cache.set(key, p);
        }
        p.then((u) => !cancelled && setUrl(u)).catch(() => !cancelled && setFailed(true));
      },
      { rootMargin: "300px" },
    );
    obs.observe(el);
    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [doc, cacheKey, pageIndex, width]);

  return (
    <div ref={ref} className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-md bg-surface-2">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={alt}
          draggable={false}
          className="max-h-full max-w-full object-contain shadow-sm transition-transform"
          style={{ transform: `rotate(${rotate}deg) scale(${rotate % 180 ? 0.75 : 1})` }}
        />
      ) : (
        <span className="text-xs text-muted">{failed ? "Preview unavailable" : "Loading…"}</span>
      )}
    </div>
  );
}
