"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * A modal pop-up. It is placed directly under <body> so the page behind it can
 * be blurred (see .modal-open in globals.css) without blurring the pop-up.
 */
export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    const root = document.documentElement;
    root.classList.add("modal-open");
    return () => {
      d.close();
      if (!document.querySelector("dialog[open]")) root.classList.remove("modal-open");
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(560px,calc(100vw-24px))] rounded-3xl border border-line bg-surface p-0 text-ink shadow-lift"
    >
      <div className="max-h-[85vh] overflow-y-auto p-6">
        <h2 className="font-display mb-3 text-2xl font-medium">{title}</h2>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}
