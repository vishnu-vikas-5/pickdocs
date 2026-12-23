"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const FIRST_MS = 1500; // first visit
const NEXT_MS = 750; // moving between pages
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
    const start = performance.now();
    const finish = () => {
      setCount(100);
      setPhase("exit");
      // Let the page's own entrance animations start as the curtain lifts.
      root.classList.remove("loading");
      exitTimer = setTimeout(() => {
        setPhase("gone");
        setDonePath(pathname);
      }, EXIT_MS);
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
      if (exitTimer) clearTimeout(exitTimer);
    };
  }, [pathname]);

  if (phase === "gone" && donePath === pathname) return null;
  const shown = phase === "gone" ? 0 : count;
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
        <div className="flex items-center gap-2.5">
          <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-accent-strong text-white dark:text-[#06211e]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
              <path d="M14 3v6h6" />
              <path d="m9 15 2 2 4-4" />
            </svg>
          </span>
          <span className="font-display text-xl font-semibold">Pick Docs</span>
        </div>

        <div className="mt-auto">
          <p className="page-loader-line text-sm text-muted">{shown < 100 ? "Getting your desk ready" : "Ready"}</p>
          <div className="mt-3 flex items-end justify-between gap-6">
            <p className="font-display leading-[0.8] font-medium tabular-nums" style={{ fontSize: "clamp(6rem, 22vw, 15rem)" }}>
              {shown}
              <span className="align-top text-[0.3em] text-accent">%</span>
            </p>
            <p className="mb-4 hidden max-w-[14rem] text-right text-sm text-muted sm:block">Your files never leave your device.</p>
          </div>
          <div className="mt-6 h-px w-full overflow-hidden bg-line">
            <div className="h-full bg-ink" style={{ width: `${shown}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}
