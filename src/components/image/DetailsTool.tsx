"use client";

import { useState } from "react";
import { DropZone } from "@/components/DropZone";
import { Alert, Button, formatBytes, ProgressBar } from "@/components/ui";
import { downloadBytes } from "@/lib/pdfjs";
import { getImageWorker, getPdfWorker } from "@/lib/worker-client";
import { editJpegExif, exifForReencode, insertJpegExif, jpegExif, jpegHasXmp, kindOf, pngChunks, pngText, removeJpegXmp, setPngText, stripJpeg, stripPng } from "@/core/image/metadata";
import { INFO_FIELDS, type InfoField, type PdfInfo } from "@/core/pdfinfo";
import { baseName, IMAGE_ACCEPT, isImageFile, MIME } from "./BeforeAfter";

type Dict = Record<string, unknown>;
// Loaded on demand so the metadata reader only downloads when a file is opened.
const loadExifr = () => import("exifr").then((m) => m.default);
interface Parsed {
  blocks: Record<string, Dict>;
  gps: { latitude: number; longitude: number } | null;
  xmpGps: boolean;
  width: number;
  height: number;
  profile?: string;
  pngText: Record<string, string>;
}

interface ImageDoc {
  kind: "jpeg" | "png" | "webp" | "other";
  name: string;
  type: string;
  bytes: Uint8Array;
  originalSize: number;
  parsed: Parsed;
  changed: boolean;
}

interface PdfDoc {
  name: string;
  bytes: Uint8Array;
  password?: string;
  info: PdfInfo & { decrypted: boolean };
  changed: boolean;
}

function fmtValue(v: unknown): string {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toLocaleString();
  if (v instanceof Uint8Array) return `${v.length} bytes of binary data`;
  if (Array.isArray(v)) return v.map(fmtValue).join(", ");
  if (v && typeof v === "object") return Object.entries(v as Dict).map(([k, x]) => `${k}: ${fmtValue(x)}`).join("; ");
  return String(v ?? "");
}

function toLocalInput(d: unknown): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function hasGpsKey(o: Dict | undefined) {
  return !!o && Object.keys(o).some((k) => /gps|latitude|longitude/i.test(k));
}

async function parseImage(bytes: Uint8Array, type: string): Promise<Parsed> {
  const exifr = await loadExifr();
  let blocks: Record<string, Dict> = {};
  try {
    const out = (await exifr.parse(bytes, {
      tiff: true,
      exif: true,
      gps: true,
      iptc: true,
      xmp: true,
      icc: true,
      ihdr: true,
      interop: false,
      ifd1: false,
      makerNote: false,
      userComment: true,
      mergeOutput: false,
      reviveValues: true,
      translateValues: true,
    })) as Record<string, Dict> | undefined;
    blocks = out ?? {};
  } catch {
    blocks = {};
  }
  let gps: Parsed["gps"] = null;
  try {
    const g = await exifr.gps(bytes);
    if (g && Number.isFinite(g.latitude) && Number.isFinite(g.longitude)) gps = { latitude: g.latitude, longitude: g.longitude };
  } catch {
    /* none */
  }
  let width = 0,
    height = 0;
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
    width = bmp.width;
    height = bmp.height;
    bmp.close();
  } catch {
    /* can't decode here */
  }
  const icc = blocks.icc as Dict | undefined;
  return {
    blocks,
    gps,
    xmpGps: hasGpsKey(blocks.xmp as Dict | undefined),
    width,
    height,
    profile: (icc?.ProfileDescription as string) ?? undefined,
    pngText: kindOf(bytes) === "png" ? pngText(bytes) : {},
  };
}

const GROUPS: { title: string; keys: [string, string][] }[] = [
  { title: "Camera", keys: [["Make", "Make"], ["Model", "Model"], ["LensModel", "Lens"], ["FNumber", "Aperture (f/)"], ["ExposureTime", "Exposure (s)"], ["ISO", "ISO"], ["FocalLength", "Focal length (mm)"], ["Flash", "Flash"]] },
  { title: "Dates", keys: [["DateTimeOriginal", "Taken"], ["CreateDate", "Digitised"], ["ModifyDate", "Modified"]] },
  { title: "Author", keys: [["Artist", "Artist"], ["Copyright", "Copyright"], ["ImageDescription", "Description"], ["Software", "Software"]] },
];

export function DetailsTool() {
  const [img, setImg] = useState<ImageDoc | null>(null);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [needPassword, setNeedPassword] = useState<{ file: File; wrong: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const openPdf = async (file: File, password?: string) => {
    setBusy("Reading the document");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const buf = bytes.slice().buffer;
      const info = await getPdfWorker().call<PdfInfo & { decrypted: boolean }>("pdfInfo", { data: buf, password }, { transfer: [buf] });
      setPdf({ name: file.name, bytes, password, info, changed: false });
      setNeedPassword(null);
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e.code === "password" || e.code === "password-wrong") setNeedPassword({ file, wrong: e.code === "password-wrong" });
      else setError(e.message ?? "This PDF couldn't be read.");
    } finally {
      setBusy(null);
    }
  };

  const onFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setError(null);
    setMessage(null);
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return openPdf(f);
    if (!isImageFile(f)) {
      setError("Please choose a JPEG, PNG or WebP image, or a PDF.");
      return;
    }
    setBusy("Reading the details");
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const parsed = await parseImage(bytes, f.type);
      setImg({ kind: kindOf(bytes), name: f.name, type: f.type || "image/jpeg", bytes, originalSize: bytes.length, parsed, changed: false });
    } finally {
      setBusy(null);
    }
  };

  const startOver = () => {
    setImg(null);
    setPdf(null);
    setNeedPassword(null);
    setError(null);
    setMessage(null);
  };

  if (!img && !pdf) {
    return (
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {needPassword ? (
          <PasswordForm wrong={needPassword.wrong} onSubmit={(pw) => openPdf(needPassword.file, pw)} onCancel={startOver} />
        ) : busy ? (
          <ProgressBar value={0.5} label={busy} />
        ) : (
          <DropZone accept={`${IMAGE_ACCEPT},application/pdf,.pdf`} onFiles={onFiles} title="Drop a photo or a PDF" hint="See camera details, dates and location, edit them, or strip them all before you share." />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="ghost" onClick={startOver}>
          Start over
        </Button>
      </div>
      {message && <Alert tone="success">{message}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      {img && <ImageDetails doc={img} setDoc={setImg} setError={setError} setMessage={setMessage} />}
      {pdf && <PdfDetails doc={pdf} setDoc={setPdf} setError={setError} setMessage={setMessage} />}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}
const inputCls = "w-full rounded-lg border border-line bg-surface px-3 py-2";

function ImageDetails({
  doc,
  setDoc,
  setError,
  setMessage,
}: {
  doc: ImageDoc;
  setDoc: (d: ImageDoc) => void;
  setError: (s: string | null) => void;
  setMessage: (s: string | null) => void;
}) {
  const p = doc.parsed;
  const all: Dict = Object.assign({}, ...Object.values(p.blocks));
  const editable = doc.kind === "jpeg" || doc.kind === "png";
  const [name, setName] = useState(baseName(doc.name));
  const [date, setDate] = useState(toLocalInput(all.DateTimeOriginal ?? all.CreateDate));
  const [artist, setArtist] = useState(String(doc.kind === "png" ? (p.pngText.Author ?? "") : (all.Artist ?? "")));
  const [copyright, setCopyright] = useState(String(doc.kind === "png" ? (p.pngText.Copyright ?? "") : (all.Copyright ?? "")));
  const [description, setDescription] = useState(String(doc.kind === "png" ? (p.pngText.Description ?? "") : (all.ImageDescription ?? "")));
  const [resizeTo, setResizeTo] = useState(0);
  const [working, setWorking] = useState(false);
  const hasLocation = !!p.gps || p.xmpGps;
  const ext = doc.name.match(/\.[^.]+$/)?.[0] ?? (doc.kind === "png" ? ".png" : ".jpg");

  const finish = async (bytes: Uint8Array, msg: string) => {
    const parsed = await parseImage(bytes, doc.type);
    setDoc({ ...doc, bytes, parsed, changed: true });
    setMessage(msg);
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setMessage(null);
    setWorking(true);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message || "That didn't work on this file.");
    } finally {
      setWorking(false);
    }
  };

  const removeLocation = () =>
    run(async () => {
      let b: Uint8Array = doc.bytes;
      if (doc.kind === "jpeg") {
        b = editJpegExif(b, { removeGps: true });
        if (jpegHasXmp(b)) b = removeJpegXmp(b);
      } else if (doc.kind === "png") b = setPngText(b, { "XML:com.adobe.xmp": null }, { removeExif: true });
      const check = await (await loadExifr()).gps(b).catch(() => undefined);
      if (check) throw new Error("The location is still in the file, so I didn't change it. Try Privacy clean instead.");
      await finish(b, "The location was removed. Nothing else in the picture changed.");
    });

  const privacyClean = () =>
    run(async () => {
      const b = doc.kind === "jpeg" ? stripJpeg(doc.bytes) : stripPng(doc.bytes);
      await finish(b, doc.kind === "jpeg" ? "All metadata was removed. The colour profile and rotation were kept so the photo looks the same." : "All text, EXIF and date metadata was removed.");
    });

  const save = () =>
    run(async () => {
      let b: Uint8Array = doc.bytes;
      if (doc.kind === "jpeg") {
        const dt = date ? `${date.replace("T", " ").replace(/-/g, ":")}:00`.slice(0, 19) : undefined;
        b = editJpegExif(b, { dateTaken: dt, artist, copyright, description });
      } else {
        const created = date ? new Date(date).toISOString() : null;
        b = setPngText(b, { Author: artist || null, Copyright: copyright || null, Description: description || null, "Creation Time": created });
      }
      if (resizeTo > 0 && Math.max(p.width, p.height) > resizeTo) {
        const exif = doc.kind === "jpeg" ? jpegExif(b) : null;
        const fmt = doc.kind === "png" ? "png" : "jpeg";
        const buf = b.slice().buffer;
        const res = await getImageWorker().call<{ bytes: ArrayBuffer; width: number; height: number }>("compressImage", { data: buf, type: doc.type, format: fmt, quality: 92, maxEdge: resizeTo }, { transfer: [buf] });
        let out: Uint8Array = new Uint8Array(res.bytes);
        if (exif) out = insertJpegExif(out, exifForReencode(exif, res.width, res.height));
        if (doc.kind === "png") {
          const text = pngText(b);
          out = setPngText(out, text);
        }
        b = out;
      }
      await finish(b, resizeTo > 0 ? "Saved. The picture was resized, which re-encodes it once." : "Saved. Only the metadata changed; the picture itself is untouched.");
    });

  const pngChunkNames = doc.kind === "png" ? Array.from(new Set(pngChunks(doc.bytes).map((c) => c.type))) : [];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="min-w-0 space-y-4">
        {hasLocation ? (
          <div role="alert" className="rounded-2xl border-2 border-warn bg-warn-soft p-4 text-warn">
            <p className="text-lg font-semibold">This photo shows where it was taken.</p>
            <p className="mt-1 text-sm">
              {p.gps ? `GPS location: ${p.gps.latitude.toFixed(5)}, ${p.gps.longitude.toFixed(5)}. ` : "The XMP data has location fields. "}
              Anyone you send it to can see this place.
            </p>
            {editable && (
              <Button variant="primary" className="mt-3" onClick={removeLocation} disabled={working}>
                Remove location
              </Button>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-ok/40 bg-ok-soft p-4 text-ok">
            <p className="font-semibold">No GPS location in this file.</p>
          </div>
        )}

        <div className="rounded-3xl border border-line bg-surface shadow-soft p-4">
          <h2 className="font-semibold">{doc.name}</h2>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Size</dt>
            <dd>
              {formatBytes(doc.bytes.length)}
              {doc.changed && doc.bytes.length !== doc.originalSize && ` (was ${formatBytes(doc.originalSize)})`}
            </dd>
            <dt className="text-muted">Dimensions</dt>
            <dd>{p.width ? `${p.width} × ${p.height} pixels` : "Unknown"}</dd>
            <dt className="text-muted">Format</dt>
            <dd>{doc.kind.toUpperCase()}</dd>
            <dt className="text-muted">Colour profile</dt>
            <dd>{p.profile ?? "None (treated as sRGB)"}</dd>
            {all.Orientation !== undefined && (
              <>
                <dt className="text-muted">Orientation</dt>
                <dd>{fmtValue(all.Orientation)}</dd>
              </>
            )}
          </dl>
        </div>

        {GROUPS.map((g) => {
          const rows = g.keys.filter(([k]) => all[k] !== undefined && fmtValue(all[k]) !== "");
          if (!rows.length) return null;
          return (
            <div key={g.title} className="rounded-3xl border border-line bg-surface shadow-soft p-4">
              <h3 className="font-semibold">{g.title}</h3>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                {rows.map(([k, label]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted">{label}</dt>
                    <dd className="break-words">{fmtValue(all[k])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        })}

        {Object.keys(p.pngText).length > 0 && (
          <RawBlock title="PNG text" data={p.pngText} />
        )}
        {(["ifd0", "exif", "gps", "iptc", "xmp", "icc"] as const).map((k) =>
          p.blocks[k] && Object.keys(p.blocks[k]).length ? <RawBlock key={k} title={{ ifd0: "Image (TIFF)", exif: "EXIF", gps: "GPS", iptc: "IPTC", xmp: "XMP", icc: "Colour profile (ICC)" }[k]} data={p.blocks[k]} /> : null,
        )}
        {doc.kind === "png" && <p className="text-xs text-muted">PNG chunks: {pngChunkNames.join(", ")}</p>}
      </section>

      <aside className="space-y-4">
        {!editable && <Alert tone="info">Editing works for JPEG and PNG. For {doc.kind.toUpperCase()} files, use Compress image to make a copy without metadata.</Alert>}
        {editable && (
          <div className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
            <h2 className="font-semibold">Edit details</h2>
            <Field label="Date taken">
              <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Artist / author">
              <input value={artist} onChange={(e) => setArtist(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Copyright">
              <input value={copyright} onChange={(e) => setCopyright(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Description">
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={inputCls} />
            </Field>
            <Field label="Resize (longest side in pixels, 0 keeps the size)">
              <input type="number" min={0} step={100} value={resizeTo} onChange={(e) => setResizeTo(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
            </Field>
            <Button variant="primary" className="w-full" onClick={save} disabled={working}>
              Save changes
            </Button>
            <Button variant="danger" className="w-full" onClick={privacyClean} disabled={working}>
              Privacy clean (remove all metadata)
            </Button>
          </div>
        )}
        <div className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <Field label="File name">
            <div className="flex items-center gap-1">
              <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
              <span className="text-sm text-muted">{ext}</span>
            </div>
          </Field>
          <Button className="w-full" onClick={() => downloadBytes(doc.bytes, `${name.trim() || "image"}${ext}`, MIME[doc.kind === "png" ? "png" : doc.kind === "webp" ? "webp" : "jpeg"])}>
            Download {doc.changed ? "changed" : ""} file
          </Button>
        </div>
      </aside>
    </div>
  );
}

function RawBlock({ title, data }: { title: string; data: Dict }) {
  return (
    <details className="rounded-3xl border border-line bg-surface shadow-soft p-4">
      <summary className="cursor-pointer font-semibold">
        {title} ({Object.keys(data).length} fields)
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {Object.entries(data).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words">{fmtValue(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function PasswordForm({ wrong, onSubmit, onCancel }: { wrong: boolean; onSubmit: (pw: string) => void; onCancel: () => void }) {
  const [pw, setPw] = useState("");
  return (
    <form
      className="max-w-md space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(pw);
      }}
    >
      <p className="font-semibold">This PDF is protected with a password.</p>
      {wrong && <Alert tone="error">That password didn&apos;t work. Please try again.</Alert>}
      <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className={inputCls} aria-label="PDF password" />
      <p className="text-xs text-muted">The password is used only in this browser tab.</p>
      <div className="flex gap-2">
        <Button type="submit" variant="primary">
          Open
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

const FIELD_LABEL: Record<InfoField, string> = { Title: "Title", Author: "Author", Subject: "Subject", Keywords: "Keywords (comma separated)", Creator: "Created with", Producer: "PDF producer" };

function PdfDetails({ doc, setDoc, setError, setMessage }: { doc: PdfDoc; setDoc: (d: PdfDoc) => void; setError: (s: string | null) => void; setMessage: (s: string | null) => void }) {
  const [fields, setFields] = useState(doc.info.fields);
  const [created, setCreated] = useState(doc.info.created ? toLocalInput(new Date(doc.info.created)) : "");
  const [name, setName] = useState(baseName(doc.name));
  const [working, setWorking] = useState(false);

  const apply = async (edits: object, msg: string) => {
    setError(null);
    setMessage(null);
    setWorking(true);
    try {
      const buf = doc.bytes.slice().buffer;
      const res = await getPdfWorker().call<{ bytes: ArrayBuffer }>("pdfSetInfo", { data: buf, password: doc.password, edits }, { transfer: [buf] });
      const bytes = new Uint8Array(res.bytes);
      const b2 = bytes.slice().buffer;
      const info = await getPdfWorker().call<PdfInfo & { decrypted: boolean }>("pdfInfo", { data: b2 }, { transfer: [b2] });
      setDoc({ ...doc, bytes, password: undefined, info, changed: true });
      setFields(info.fields);
      setMessage(msg);
    } catch (err) {
      setError((err as Error).message || "The properties couldn't be saved.");
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="space-y-4">
        <div className="rounded-3xl border border-line bg-surface shadow-soft p-4">
          <h2 className="font-semibold">{doc.name}</h2>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Size</dt>
            <dd>{formatBytes(doc.bytes.length)}</dd>
            <dt className="text-muted">Pages</dt>
            <dd>{doc.info.pages}</dd>
            <dt className="text-muted">PDF version</dt>
            <dd>{doc.info.version || "Unknown"}</dd>
            <dt className="text-muted">Created</dt>
            <dd>{doc.info.created ? new Date(doc.info.created).toLocaleString() : "Not set"}</dd>
            <dt className="text-muted">Modified</dt>
            <dd>{doc.info.modified ? new Date(doc.info.modified).toLocaleString() : "Not set"}</dd>
            <dt className="text-muted">XMP metadata</dt>
            <dd>{doc.info.hasXmp ? "Yes" : "No"}</dd>
          </dl>
        </div>
        {doc.info.decrypted && <Alert tone="warning">The password protection is removed in the saved copy, because the file had to be unlocked to change it.</Alert>}
        {doc.info.hasXmp && <Alert tone="info">This PDF also has an XMP metadata packet. Some apps show that instead of the fields here. Remove all properties clears both.</Alert>}
      </section>
      <aside className="space-y-4">
        <div className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <h2 className="font-semibold">Document properties</h2>
          {INFO_FIELDS.map((k) => (
            <Field key={k} label={FIELD_LABEL[k]}>
              <input value={fields[k]} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} className={inputCls} />
            </Field>
          ))}
          <Field label="Creation date">
            <input type="datetime-local" value={created} onChange={(e) => setCreated(e.target.value)} className={inputCls} />
          </Field>
          <Button variant="primary" className="w-full" disabled={working} onClick={() => apply({ fields, created: created ? new Date(created).toISOString() : null }, "Saved. Pages and content are byte-for-byte the same; only the properties changed. Older values stay in the file's history; use Remove all properties to wipe them.")}>
            Save properties
          </Button>
          <Button variant="danger" className="w-full" disabled={working} onClick={() => apply({ clearAll: true }, "All document properties were removed. The file was rewritten so no older copy of them stays inside it.")}>
            Remove all properties
          </Button>
        </div>
        <div className="space-y-3 rounded-3xl border border-line bg-surface shadow-soft p-4">
          <Field label="File name">
            <div className="flex items-center gap-1">
              <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
              <span className="text-sm text-muted">.pdf</span>
            </div>
          </Field>
          <Button className="w-full" onClick={() => downloadBytes(doc.bytes, `${name.trim() || "document"}.pdf`)}>
            Download {doc.changed ? "changed" : ""} PDF
          </Button>
        </div>
      </aside>
    </div>
  );
}
