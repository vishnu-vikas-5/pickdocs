"use client";

import { useSyncExternalStore } from "react";
import { IconMoon, IconSun } from "./icons";

function subscribe(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(
    subscribe,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("pickdocs-theme", next ? "dark" : "light");
    } catch {
      /* storage may be unavailable */
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-surface-2"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Light mode" : "Dark mode"}
    >
      {dark ? <IconSun width={20} height={20} /> : <IconMoon width={20} height={20} />}
    </button>
  );
}

/** Runs before paint to apply the saved or system theme without a flash. */
export const themeInitScript = `(function(){document.documentElement.classList.add('js');if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('loading');try{var s=localStorage.getItem('pickdocs-theme');var d=s?s==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;
