"use client";

import { useState } from "react";
import { DropZone } from "@/components/DropZone";
import { IconDownload, IconFile } from "@/components/icons";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getPdfWorker } from "@/lib/worker-client";
import type { CompressReport } from "@/core/compress";

type Preset = "light" | "balanced" | "strong" | "custom";

const PRESET_INFO: Record<Preset, { title: string; text: string }> = {
  light: { title: "Light", text: "Nearly lossless. Repacks the file and removes unused data. Photos are not touched." },
  balanced: { title: "Balanced", text: "Photos down to 150 ppi at good quality. Best for most files." },
  strong: { title: "Strong", text: "Photos down to 96 ppi at lower quality. Smallest files, softer photos." },
  custom: { title: "Custom", text: "Choose photo quality and resolution yourself." },
};

export function CompressTool() {
  const [file, setFile] = useState<{ name: string; data: Uint8Array } | null>(null);
  const [preset, setPreset] = useState<Preset>("balanced");
  const [quality, setQuality] = useState(70);
  const [dpi, setDpi] = useState(150);
  const [useTarget, setUseTarget] = useState(false);
  const [targetMb, setTargetMb] = useState(1);
  const [strip, setStrip] = useState(false);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState<{ needed: boolean; wrong: boolean; value: string }>({ needed: false, wrong: false, value: "" });
  const [result, setResult] = useState<{ bytes: Uint8Array; report: CompressReport } | null>(null);

  const onFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!(f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"))) {
      setError("Please choose a PDF file.");
      return;
    }
    setError(null);
    setResult(null);
    setPassword({ needed: false, wrong: false, value: "" });
    setFile({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
  };

  const run = async (pw?: string) => {
    if (!file) return;
    setError(null);
    setResult(null);
    setBusy({ value: 0, label: "Starting" });
    const buf = file.data.slice().buffer;
    try {
      const res = await getPdfWorker().call<{ bytes: ArrayBuffer; report: CompressReport }>(
        "compress",
        {
          data: buf,
          password: pw,
          preset: preset === "custom" ? undefined : preset,
          custom: preset === "custom" ? { quality: quality / 100, maxDpi: dpi, stripMetadata: strip } : undefined,
          targetBytes: useTarget ? Math.round(targetMb * 1024 * 1024) : undefined,
          stripMetadata: strip,
        },
        { transfer: [buf], progress: (value, label) => setBusy({ value, label }) },
      );
      setResult({ bytes: new Uint8Array(res.bytes), report: res.report });
      setPassword((p) => ({ ...p, needed: false }));
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e.code === "password" || e.code === "password-wrong") setPassword({ needed: true, wrong: e.code === "password-wrong", value: "" });
      else if (e.code !== "cancelled") setError(e.message ?? "Compression failed.");
    } finally {
      setBusy(null);
    }
  };

  const startOver = () => {
    getPdfWorker().reset();
    setFile(null);
    setResult(null);
    setBusy(null);
    setError(null);
  };

  if (!file) {
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <DropZone accept="application/pdf,.pdf" onFiles={onFiles} title="Drop a PDF to compress" hint="Photos are recompressed and the file is repacked. Text stays real, selectable text, and fonts and colours don't change." />
      </div>
    );
  }

  const saved = result ? 1 - result.report.after / result.report.before : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="space-y-4">
        <div className="flex items-center gap-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <IconFile className="text-muted" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{file.name}</p>
            <p className="text-sm text-muted">{formatBytes(file.data.length)}</p>
          </div>
          <Button variant="ghost" onClick={startOver}>
            Start over
          </Button>
        </div>

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">Compression level</legend>
          {(Object.keys(PRESET_INFO) as Preset[]).map((p) => (
            <label key={p} className={`cursor-pointer rounded-xl border p-4 ${preset === p ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-accent/50"}`}>
              <input type="radio" name="preset" value={p} checked={preset === p} onChange={() => setPreset(p)} className="sr-only" />
              <span className="block font-medium">{PRESET_INFO[p].title}</span>
              <span className="mt-1 block text-sm text-muted">{PRESET_INFO[p].text}</span>
            </label>
          ))}
        </fieldset>

        {preset === "custom" && (
          <div className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2">
            <label className="block text-sm">
              Photo quality: {quality}%
              <input type="range" min={20} max={95} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="mt-2 w-full" />
            </label>
            <label className="block text-sm">
              Photo resolution
              <select value={dpi} onChange={(e) => setDpi(Number(e.target.value))} className="mt-2 w-full rounded-lg border border-line bg-bg px-2 py-1.5">
                <option value={0}>Keep original</option>
                <option value={300}>300 ppi (print)</option>
                <option value={200}>200 ppi</option>
                <option value={150}>150 ppi (screen and office print)</option>
                <option value={110}>110 ppi</option>
                <option value={72}>72 ppi (screen only)</option>
              </select>
            </label>
          </div>
        )}

        <div className="space-y-3 rounded-xl border border-line bg-surface p-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={useTarget} onChange={(e) => setUseTarget(e.target.checked)} />
            Aim for a target size (best effort)
          </label>
          {useTarget && (
            <label className="flex items-center gap-2 pl-6">
              <input type="number" min={0.05} step={0.05} value={targetMb} onChange={(e) => setTargetMb(Number(e.target.value) || 0.1)} className="w-24 rounded-lg border border-line bg-bg px-2 py-1" />
              MB
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} />
            Remove document properties and metadata (title, author, XMP)
          </label>
        </div>

        {password.needed && (
          <form
            className="space-y-2 rounded-xl border border-warn/40 bg-warn-soft p-4 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (password.value) run(password.value);
            }}
          >
            <p className="font-medium text-warn">{password.wrong ? "That password is not correct. Try again." : "This PDF is password-protected. Enter its password to compress it."}</p>
            <div className="flex gap-2">
              <input type="password" autoFocus value={password.value} onChange={(e) => setPassword({ ...password, value: e.target.value })} aria-label="PDF password" autoComplete="off" className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5" />
              <Button type="submit" variant="primary">
                Unlock and compress
              </Button>
            </div>
            <p className="text-xs text-muted">The password is only used in this tab. The compressed copy will not have a password.</p>
          </form>
        )}
      </section>

      <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
        <section className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          {busy ? (
            <ProgressBar value={busy.value} label={busy.label} />
          ) : (
            <Button variant="primary" className="w-full" onClick={() => run(password.value || undefined)}>
              Compress PDF
            </Button>
          )}
          {error && <Alert tone="error">{error}</Alert>}
          {result && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-lg bg-surface-2 p-3">
                  <p className="text-xs text-muted">Before</p>
                  <p className="font-semibold">{formatBytes(result.report.before)}</p>
                </div>
                <div className="rounded-lg bg-accent-soft p-3">
                  <p className="text-xs text-muted">After</p>
                  <p className="font-semibold">{formatBytes(result.report.after)}</p>
                </div>
              </div>
              <p className="text-center text-2xl font-semibold" aria-live="polite">
                {saved > 0 ? `${Math.round(saved * 100)}% smaller` : "No smaller"}
              </p>
              {saved < 0.05 && (
                <Alert tone="warning">
                  This file can&apos;t be compressed much. It is probably already optimised or mostly text, and Pick Docs never turns text into images to save space.
                </Alert>
              )}
              <p className="text-xs text-muted">
                {result.report.imagesRecompressed} photo{result.report.imagesRecompressed === 1 ? "" : "s"} recompressed
                {result.report.duplicatesRemoved ? `, ${result.report.duplicatesRemoved} duplicate${result.report.duplicatesRemoved === 1 ? "" : "s"} removed` : ""}.
              </p>
              {result.report.notes.map((n) => (
                <p key={n} className="text-xs text-muted">
                  {n}
                </p>
              ))}
              <Button variant="primary" className="w-full" onClick={() => downloadBytes(result.bytes, file.name.replace(/\.pdf$/i, "") + "-compressed.pdf")}>
                <IconDownload width={18} height={18} /> Download compressed PDF
              </Button>
            </div>
          )}
        </section>
        <p className="text-xs text-muted">Text, fonts, colours and vector graphics are kept exactly. Only photos are recompressed, and only when that makes them smaller.</p>
      </aside>
    </div>
  );
}
