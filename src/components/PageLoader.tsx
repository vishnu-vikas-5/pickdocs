"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const FIRST_MS = 1800; // first visit
const NEXT_MS = 900; // moving between pages
const HOLD_MS = 380; // a beat at 100 so the tick mark is seen
const EXIT_MS = 750;

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * A full-screen loader that counts 0 to 100, then slides up to show the page.
 * It shows on the first visit and on every page change; a click skips it, and
 * it is skipped entirely when the device asks for reduced motion.
 */
export function PageLoader() {
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  const [phase, setPhase] = useState<"count" | "exit" | "gone">("count");
  // The page the loader last finished for: a new page shows the loader at once,
  // before the first animation frame, so the new page never flashes first.
  const [donePath, setDonePath] = useState<string | null>(null);
  const first = useRef(true);
  const skip = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.classList.remove("loading");
      const t = setTimeout(() => {
        setPhase("gone");
        setDonePath(pathname);
      }, 0);
      return () => clearTimeout(t);
    }
    const duration = first.current ? FIRST_MS : NEXT_MS;
    first.current = false;
    skip.current = false;
    root.classList.add("loading");
    let raf = 0;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    const start = performance.now();
    const finish = () => {
      setCount(100);
      holdTimer = setTimeout(() => {
        setPhase("exit");
        // Let the page's own entrance animations start as the curtain lifts.
        root.classList.remove("loading");
        exitTimer = setTimeout(() => {
          setPhase("gone");
          setDonePath(pathname);
        }, EXIT_MS);
      }, skip.current ? 0 : HOLD_MS);
    };
    let firstFrame = true;
    const tick = (now: number) => {
      if (firstFrame) {
        firstFrame = false;
        setPhase("count");
      }
      const t = Math.min(1, (now - start) / duration);
      setCount(Math.round(ease(t) * 100));
      if (t < 1 && !skip.current) raf = requestAnimationFrame(tick);
      else finish();
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      if (holdTimer) clearTimeout(holdTimer);
      if (exitTimer) clearTimeout(exitTimer);
    };
  }, [pathname]);

  if (phase === "gone" && donePath === pathname) return null;
  const shown = phase === "gone" ? 0 : count;
  // Each line of the drawn page fills in during its own slice of the count.
  const lines = [0.92, 0.78, 0.86, 0.64, 0.9, 0.72, 0.5];
  const fill = (i: number) => Math.max(0, Math.min(1, (shown / 100) * lines.length - i));

  return (
    <div
      className={`page-loader ${phase === "exit" && donePath !== pathname ? "page-loader-exit" : ""}`}
      role="progressbar"
      aria-label="Loading Pick Docs"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      onClick={() => (skip.current = true)}
    >
      <div className="page-loader-inner">
        <div aria-hidden className="loader-stage">
          {/* A photo and a PDF fanned out behind the page. */}
          <div className="loader-card loader-card-photo">
            <svg viewBox="0 0 60 44" className="h-full w-full">
              <rect width="60" height="44" rx="4" fill="var(--warm-soft)" />
              <circle cx="44" cy="13" r="5" fill="var(--warm)" opacity="0.8" />
              <path d="M4 40 L22 18 L34 31 L41 24 L56 40 Z" fill="var(--warm)" opacity="0.55" />
            </svg>
          </div>
          <div className="loader-card loader-card-pdf flex flex-col items-end">
            <span className="rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-white dark:text-[#06211e]">PDF</span>
            <span className="mt-3 block h-1.5 w-1/2 rounded-full bg-line" />
            <span className="mt-1.5 block h-1.5 w-1/3 rounded-full bg-line" />
            <span className="mt-1.5 block h-1.5 w-2/5 rounded-full bg-line" />
          </div>

          {/* The page that fills in as the count rises. */}
          <div className="loader-sheet">
            <span className="loader-fold" />
            <span className="font-display block text-[15px] leading-none text-ink">Pick Docs</span>
            <span className="mt-1 block h-[3px] w-8 rounded-full bg-accent" />
            <div className="mt-4 space-y-2.5">
              {lines.map((w, i) => (
                <span key={i} className="block h-[6px] overflow-hidden rounded-full bg-line/70" style={{ width: `${w * 100}%` }}>
                  <span className="block h-full rounded-full bg-ink/70" style={{ width: `${fill(i) * 100}%` }} />
                </span>
              ))}
            </div>
            <span className="loader-scan" style={{ top: `${8 + (shown / 100) * 84}%` }} />
            <span className={`loader-check ${shown >= 100 ? "loader-check-on" : ""}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>
        </div>

        <p className="font-display mt-10 text-center leading-none font-medium tabular-nums" style={{ fontSize: "clamp(3.5rem, 12vw, 6rem)" }}>
          {shown}
          <span className="align-top text-[0.4em] text-accent">%</span>
        </p>
        <div className="mx-auto mt-5 h-[2px] w-48 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-gradient-to-r from-accent to-warm" style={{ width: `${shown}%` }} />
        </div>
        <p className="page-loader-line mt-4 text-center text-sm text-muted">Edit, merge and shrink. Privately.</p>
      </div>
    </div>
  );
}
