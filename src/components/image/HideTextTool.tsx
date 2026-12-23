"use client";

import { useEffect, useMemo, useState } from "react";
import { DropZone } from "@/components/DropZone";
import { IconLock } from "@/components/icons";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getImageWorker } from "@/lib/worker-client";
import { payloadSize } from "@/core/image/stego";
import { baseName, IMAGE_ACCEPT, isImageFile } from "./BeforeAfter";

type Mode = "hide" | "reveal";
interface Opened {
  id: string;
  name: string;
  url: string;
  width: number;
  height: number;
  size: number;
  capacity: number;
  hidden: { encrypted: boolean; bytes: number } | null;
}

let nextId = 1;

export function HideTextTool() {
  const [mode, setMode] = useState<Mode>("hide");
  const [img, setImg] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);

  useEffect(() => () => {
    if (img) URL.revokeObjectURL(img.url);
  }, [img]);

  const open = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (!isImageFile(f)) return setError("Please choose a picture: PNG, JPEG or WebP.");
    setError(null);
    setBusy({ value: 0.4, label: "Opening the picture" });
    try {
      const id = `st${nextId++}`;
      const buf = await f.arrayBuffer();
      const res = await getImageWorker().call<{ width: number; height: number; capacity: number; hidden: Opened["hidden"] }>("stegoOpen", { id, data: buf, type: f.type }, { transfer: [buf] });
      setImg({ id, name: f.name, url: URL.createObjectURL(f), size: f.size, ...res });
    } catch (err) {
      const e = err as { message?: string; code?: string };
      setError(e.code === "too-large" ? e.message! : "This browser couldn't open that picture. Try a PNG or JPEG.");
    } finally {
      setBusy(null);
    }
  };

  const startOver = () => {
    if (img) getImageWorker().call("release", { id: img.id }).catch(() => {});
    setImg(null);
    setError(null);
  };

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Hide or reveal" className="inline-flex rounded-full border border-line bg-surface p-1 shadow-soft">
        {(["hide", "reveal"] as Mode[]).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`rounded-full px-5 py-2 text-sm font-medium transition-colors ${mode === m ? "bg-ink text-bg" : "text-muted hover:text-ink"}`}
          >
            {m === "hide" ? "Hide a message" : "Reveal a message"}
          </button>
        ))}
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {!img ? (
        busy ? (
          <ProgressBar value={busy.value} label={busy.label} />
        ) : (
          <DropZone
            accept={IMAGE_ACCEPT}
            onFiles={open}
            title={mode === "hide" ? "Drop a photo to hide text in" : "Drop a photo with a hidden message"}
            hint={mode === "hide" ? "The text goes into tiny changes in the colours that nobody can see. You get back a PNG that looks the same." : "Open a PNG made with Pick Docs to read the message inside it."}
          />
        )
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 truncate text-sm text-muted">
                <span className="font-medium text-ink">{img.name}</span> · {img.width} × {img.height} · {formatBytes(img.size)}
              </p>
              <Button variant="ghost" onClick={startOver}>
                Start over
              </Button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.url} alt="The opened picture" className="max-h-[60vh] w-full rounded-3xl bg-surface-2 object-contain shadow-soft ring-1 ring-line" />
          </section>
          <aside>{mode === "hide" ? <HidePanel img={img} onSwitch={() => setMode("reveal")} /> : <RevealPanel img={img} onSwitch={() => setMode("hide")} />}</aside>
        </div>
      )}
    </div>
  );
}

function HidePanel({ img, onSwitch }: { img: Opened; onSwitch: () => void }) {
  const [text, setText] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<{ value: number; label?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const used = useMemo(() => (text ? payloadSize(text, !!password) : 0), [text, password]);
  const over = used > img.capacity;
  const pct = img.capacity ? Math.min(1, used / img.capacity) : 1;
  // Roughly how many plain letters fit in an empty picture.
  const letters = Math.max(0, img.capacity - (password ? 44 : 4));

  const run = async () => {
    setError(null);
    setDone(null);
    setBusy({ value: 0, label: "Starting" });
    try {
      const res = await getImageWorker().call<{ bytes: ArrayBuffer }>("stegoHide", { id: img.id, text, password: password || undefined }, { progress: (value, label) => setBusy({ value, label }) });
      const name = `${baseName(img.name)}-hidden.png`;
      downloadBytes(res.bytes, name, "image/png");
      setDone(name);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
      <h2 className="font-display text-2xl font-medium">Your message</h2>
      {img.hidden && (
        <Alert tone="info">
          This picture already holds a hidden message.{" "}
          <button className="font-medium underline" onClick={onSwitch}>
            Reveal it
          </button>{" "}
          or hide a new one, which replaces it.
        </Alert>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder="Type the text to hide" aria-label="Text to hide" className="w-full rounded-2xl border border-line bg-bg px-4 py-3 text-ink" />
      <div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div className={`h-full rounded-full transition-[width] ${over ? "bg-danger" : "bg-gradient-to-r from-accent to-warm"}`} style={{ width: `${pct * 100}%` }} />
        </div>
        <p className={`mt-1.5 text-xs ${over ? "text-danger" : "text-muted"}`}>
          {over ? `Too long by ${used - img.capacity} bytes. Shorten the text or use a bigger picture.` : `This picture can hold about ${img.capacity.toLocaleString()} bytes. ${text ? `${(img.capacity - used).toLocaleString()} left.` : `That's roughly ${letters.toLocaleString()} English letters.`}`}
        </p>
      </div>
      <label className="block text-sm">
        <span className="flex items-center gap-1.5">
          <IconLock width={14} height={14} /> Password (optional)
        </span>
        <div className="mt-1 flex gap-2">
          <input type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className="w-full rounded-xl border border-line bg-bg px-3 py-2" />
          <Button variant="ghost" onClick={() => setShow((s) => !s)}>
            {show ? "Hide" : "Show"}
          </Button>
        </div>
        <span className="mt-1 block text-xs text-muted">
          {password ? "The message is encrypted with AES-256 before it's hidden. Without this password nobody can read it, including you, so keep it safe." : "Without a password, anyone who opens the picture in a tool like this can read the message."}
        </span>
      </label>
      {busy ? (
        <ProgressBar value={busy.value} label={busy.label} />
      ) : (
        <Button variant="primary" className="w-full" onClick={run} disabled={!text || over}>
          Hide message and download PNG
        </Button>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {done && <Alert tone="success" title="Saved">{done} looks just like the original. Send it as a file. Chat apps shrink photos, and that wipes the message.</Alert>}
      <p className="text-xs leading-relaxed text-muted">The result is always a PNG, because JPEG and WebP compression would destroy the hidden text. This hides text from people looking at the picture; forensic tools can still tell that something is hidden, so use a password for anything private.</p>
    </div>
  );
}

function RevealPanel({ img, onSwitch }: { img: Opened; onSwitch: () => void }) {
  const [password, setPassword] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);

  const reveal = async () => {
    setError(null);
    setWorking(true);
    try {
      const res = await getImageWorker().call<{ text: string }>("stegoReveal", { id: img.id, password: password || undefined });
      setText(res.text);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setWorking(false);
    }
  };

  // A message without a password is shown straight away.
  useEffect(() => {
    if (!img.hidden || img.hidden.encrypted) return;
    let alive = true;
    getImageWorker()
      .call<{ text: string }>("stegoReveal", { id: img.id })
      .then((r) => alive && setText(r.text))
      .catch((err) => alive && setError((err as Error).message));
    return () => {
      alive = false;
    };
  }, [img]);

  if (!img.hidden)
    return (
      <div className="space-y-3 rounded-3xl border border-line bg-surface p-5 shadow-soft">
        <h2 className="font-display text-2xl font-medium">Nothing hidden here</h2>
        <p className="text-sm text-muted">This picture has no message from Pick Docs. If one was hidden, the picture may have been resized or recompressed on the way, for example by a chat app, which wipes it.</p>
        <Button onClick={onSwitch}>Hide a message in it</Button>
      </div>
    );

  return (
    <div className="space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-soft">
      <h2 className="font-display text-2xl font-medium">Hidden message found</h2>
      {img.hidden.encrypted && text === null && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            reveal();
          }}
        >
          <p className="flex items-center gap-1.5 text-sm text-muted">
            <IconLock width={14} height={14} /> It&apos;s locked with a password.
          </p>
          <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" className="w-full rounded-xl border border-line bg-bg px-3 py-2" />
          <Button type="submit" variant="primary" className="w-full" disabled={!password || working}>
            {working ? "Unlocking…" : "Unlock and reveal"}
          </Button>
        </form>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {text !== null && (
        <div className="rise space-y-3">
          <div className="max-h-80 overflow-auto rounded-2xl border border-line bg-bg px-4 py-3 whitespace-pre-wrap text-ink">{text}</div>
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy text"}
          </Button>
        </div>
      )}
    </div>
  );
}
