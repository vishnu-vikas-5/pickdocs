"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useState } from "react";
import { Alert, Button } from "@/components/ui";
import { openPdf, PdfPasswordError } from "@/lib/pdfjs";

export interface OpenedPdf {
  name: string;
  bytes: Uint8Array;
  doc: PDFDocumentProxy;
  pages: number;
  password?: string;
  key: string;
}

let nextKey = 1;

/** Opens one PDF with pdf.js for thumbnails, asking for a password when needed. */
export function usePdf() {
  const [pdf, setPdf] = useState<OpenedPdf | null>(null);
  const [pending, setPending] = useState<{ name: string; bytes: Uint8Array; wrong: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  const tryOpen = async (name: string, bytes: Uint8Array, password?: string) => {
    setOpening(true);
    try {
      const doc = await openPdf(bytes, password);
      setPdf({ name, bytes, doc, pages: doc.numPages, password, key: `pdf${nextKey++}` });
      setPending(null);
    } catch (err) {
      if (err instanceof PdfPasswordError) setPending({ name, bytes, wrong: err.incorrect });
      else setError("This file couldn't be opened as a PDF.");
    } finally {
      setOpening(false);
    }
  };

  const open = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!(f.type === "application/pdf" || /\.pdf$/i.test(f.name))) return setError("Please choose a PDF file.");
    setError(null);
    await tryOpen(f.name, new Uint8Array(await f.arrayBuffer()));
  };

  const reset = () => {
    pdf?.doc.loadingTask.destroy();
    setPdf(null);
    setPending(null);
    setError(null);
  };

  const passwordForm = pending ? <PasswordForm wrong={pending.wrong} onSubmit={(pw) => tryOpen(pending.name, pending.bytes, pw)} onCancel={reset} /> : null;
  return { pdf, open, reset, error, setError, opening, passwordForm };
}

function PasswordForm({ wrong, onSubmit, onCancel }: { wrong: boolean; onSubmit: (pw: string) => void; onCancel: () => void }) {
  const [pw, setPw] = useState("");
  return (
    <form
      className="max-w-md space-y-3 rounded-3xl border border-line bg-surface p-5 shadow-soft"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(pw);
      }}
    >
      <p className="font-display text-xl font-medium">This PDF is protected with a password</p>
      {wrong && <Alert tone="error">That password didn&apos;t work. Please try again.</Alert>}
      <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className="w-full rounded-xl border border-line bg-bg px-3 py-2" aria-label="PDF password" />
      <p className="text-xs text-muted">The password is used only in this browser tab. The file you download won&apos;t be password-protected.</p>
      <div className="flex gap-2">
        <Button type="submit" variant="primary">
          Open
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function FileBar({ name, detail, onStartOver }: { name: string; detail: string; onStartOver: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 truncate text-sm text-muted">
        <span className="font-medium text-ink">{name}</span> · {detail}
      </p>
      <Button variant="ghost" onClick={onStartOver}>
        Start over
      </Button>
    </div>
  );
}

export const pdfBase = (name: string) => name.replace(/\.pdf$/i, "");
