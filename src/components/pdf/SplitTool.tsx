"use client";

import { zipSync } from "fflate";
import { useMemo, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { Thumbnail } from "@/components/merge/Thumbnail";
import { Alert, Button, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import { everyN, groupLabel, parseRanges } from "@/core/pdftools";
import { FileBar, pdfBase, usePdf } from "./usePdf";

type Mode = "each" | "every" | "ranges" | "pick";
const MODES: { id: Mode; title: string; text: string }[] = [
  { id: "pick", title: "Pick pages", text: "Tap pages to pull them out into one new PDF." },
  { id: "ranges", title: "By ranges", text: "Type ranges like 1-3, 5, 8-10. Each becomes a file." },
  { id: "each", title: "Every page", text: "One PDF for every page." },
  { id: "every", title: "Every N pages", text: "Cut into equal parts." },
];

export function SplitTool() {
  const { pdf, open, reset, error, opening, passwordForm } = usePdf();
  const [mode, setMode] = useState<Mode>("pick");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [ranges, setRanges] = useState("");
  const [n, setN] = useState(2);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const plan = useMemo((): { groups: number[][] } | { error: string } | null => {
    if (!pdf) return null;
    try {
      if (mode === "each") return { groups: everyN(pdf.pages, 1) };
      if (mode === "every") return { groups: everyN(pdf.pages, Math.max(1, n)) };
      if (mode === "pick") return picked.size ? { groups: [[...picked].sort((a, b) => a - b)] } : { error: "Tap the pages you want." };
      return { groups: parseRanges(ranges, pdf.pages) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }, [pdf, mode, picked, ranges, n]);

  const run = async () => {
    if (!pdf || !plan || "error" in plan) return;
    setRunError(null);
    setBusy({ value: 0, label: "Starting" });
    try {
      const buf = pdf.bytes.slice().buffer;
      const outs = await getPdfWorker().call<ArrayBuffer[]>("split", { data: buf, password: pdf.password, groups: plan.groups }, { transfer: [buf], progress: (value, label) => setBusy({ value, label }) });
      const base = pdfBase(pdf.name);
      if (outs.length === 1) downloadBytes(outs[0], `${base}-${groupLabel(plan.groups[0])}.pdf`);
      else {
        const files: Record<string, Uint8Array> = {};
        outs.forEach((o, i) => (files[`${base}-${String(i + 1).padStart(2, "0")}-${groupLabel(plan.groups[i])}.pdf`] = new Uint8Array(o)));
        downloadBytes(zipSync(files, { level: 0 }), `${base}-split.zip`, "application/zip");
      }
    } catch (err) {
      setRunError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!pdf)
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {passwordForm ?? (opening ? <ProgressBar value={0.5} label="Opening" /> : <DropZone accept="application/pdf,.pdf" onFiles={open} title="Drop a PDF to split" hint="Pull out the pages you need, or cut the file into parts. Pages are copied as they are, so nothing is re-rendered." />)}
      </div>
    );

  const count = plan && "groups" in plan ? plan.groups.length : 0;
  const selectedPages = new Set(plan && "groups" in plan ? plan.groups.flat() : []);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="min-w-0 space-y-4">
        <FileBar name={pdf.name} detail={`${pdf.pages} page${pdf.pages === 1 ? "" : "s"}`} onStartOver={reset} />
        <ul className="stagger grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
          {Array.from({ length: pdf.pages }, (_, i) => {
            const on = mode === "pick" ? picked.has(i) : selectedPages.has(i);
            return (
              <li key={i} style={{ "--i": i } as React.CSSProperties}>
                <button
                  type="button"
                  onClick={() => {
                    if (mode !== "pick") setMode("pick");
                    setPicked((s) => {
                      const next = new Set(mode === "pick" ? s : []);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    });
                  }}
                  aria-pressed={mode === "pick" ? on : undefined}
                  aria-label={`Page ${i + 1}`}
                  className={`group w-full rounded-2xl border bg-surface p-2 text-left transition-all hover:-translate-y-0.5 ${on ? "border-accent ring-2 ring-accent/40" : "border-line opacity-80 hover:opacity-100"}`}
                >
                  <Thumbnail doc={pdf.doc} cacheKey={pdf.key} pageIndex={i} rotate={0} width={140} alt={`Page ${i + 1}`} />
                  <span className="mt-1.5 flex items-center justify-between text-xs text-muted">
                    Page {i + 1}
                    {on && <span className="h-2 w-2 rounded-full bg-accent" />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <aside className="space-y-4">
        <div className="space-y-3 rounded-3xl border border-line bg-surface p-5 shadow-soft">
          <h2 className="font-display text-2xl font-medium">How to split</h2>
          <fieldset className="grid gap-2">
            {MODES.map((m) => (
              <label key={m.id} className={`cursor-pointer rounded-2xl border p-3 transition-colors ${mode === m.id ? "border-accent bg-accent-soft" : "border-line hover:border-accent/50"}`}>
                <input type="radio" name="mode" className="sr-only" checked={mode === m.id} onChange={() => setMode(m.id)} />
                <span className="block text-sm font-medium">{m.title}</span>
                <span className="block text-xs text-muted">{m.text}</span>
              </label>
            ))}
          </fieldset>
          {mode === "ranges" && <input value={ranges} onChange={(e) => setRanges(e.target.value)} placeholder="1-3, 5, 8-10" aria-label="Page ranges" className="w-full rounded-xl border border-line bg-bg px-3 py-2" />}
          {mode === "every" && (
            <label className="block text-sm">
              Pages per file
              <input type="number" min={1} max={pdf.pages} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value) || 1))} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2" />
            </label>
          )}
          {plan && "error" in plan ? (
            <p className="text-sm text-muted">{plan.error}</p>
          ) : (
            <p className="text-sm text-muted">{count === 1 ? "You'll get one PDF." : `You'll get ${count} PDFs in a ZIP.`}</p>
          )}
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" disabled={!count} onClick={run}>
              Split and download
            </Button>
          )}
          {runError && <Alert tone="error">{runError}</Alert>}
        </div>
      </aside>
    </div>
  );
}
