// Incremental-update writer. The original file bytes are kept exactly as they
// are; only objects that changed (or are new) are appended after them, followed
// by a cross-reference section that points back to the original one via /Prev.
// Viewers then use the new versions of those few objects and the untouched
// originals for everything else.
import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
} from "pdf-lib";

type Signature = { text: string; contents?: Uint8Array };

function signatureOf(obj: PDFObject): Signature {
  if (obj instanceof PDFRawStream) return { text: obj.dict.toString(), contents: obj.contents };
  return { text: obj.toString() };
}

export type Snapshot = Map<string, Signature>;

/**
 * pdf-lib doesn't count the numbers of object streams and cross-reference
 * streams it unpacked, so a new object could reuse one of them and hide part
 * of the original file. Reserve every number the original says it uses.
 */
export function reserveOriginalNumbers(ctx: PDFContext, original: Uint8Array) {
  let at: number;
  try {
    at = findStartXref(original);
  } catch {
    return;
  }
  if (at < 0 || at >= original.length) return;
  const tail = new TextDecoder("latin1").decode(original.subarray(at));
  const m = /\/Size\s+(\d+)/.exec(tail);
  if (m) ctx.largestObjectNumber = Math.max(ctx.largestObjectNumber, Number(m[1]) - 1);
}

export function snapshot(ctx: PDFContext, original?: Uint8Array): Snapshot {
  if (original) reserveOriginalNumbers(ctx, original);
  const snap: Snapshot = new Map();
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) snap.set(ref.tag, signatureOf(obj));
  return snap;
}

export function changedObjects(ctx: PDFContext, before: Snapshot): [PDFRef, PDFObject][] {
  const out: [PDFRef, PDFObject][] = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    const prev = before.get(ref.tag);
    if (!prev) {
      out.push([ref, obj]);
      continue;
    }
    const now = signatureOf(obj);
    if (now.text !== prev.text || now.contents !== prev.contents) out.push([ref, obj]);
  }
  return out.sort((a, b) => a[0].objectNumber - b[0].objectNumber);
}

const enc = new TextEncoder();

function serialize(obj: PDFObject): Uint8Array {
  const size = obj.sizeInBytes();
  const buf = new Uint8Array(size);
  obj.copyBytesInto(buf, 0);
  return buf;
}

export function findStartXref(bytes: Uint8Array): number {
  const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
  const i = tail.lastIndexOf("startxref");
  if (i < 0) throw new Error("This PDF has no startxref marker.");
  const m = /startxref\s+(\d+)/.exec(tail.slice(i));
  if (!m) throw new Error("This PDF's startxref marker is unreadable.");
  return Number(m[1]);
}

function usesXrefStream(bytes: Uint8Array, offset: number): boolean {
  let i = offset;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0x09)) i++;
  return !(bytes[i] === 0x78 && bytes[i + 1] === 0x72 && bytes[i + 2] === 0x65 && bytes[i + 3] === 0x66);
}

function randomId(): PDFHexString {
  const b = new Uint8Array(16);
  (globalThis.crypto ?? { getRandomValues: (x: Uint8Array) => x.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(b);
  return PDFHexString.of([...b].map((x) => x.toString(16).padStart(2, "0")).join(""));
}

export interface IncrementalResult {
  bytes: Uint8Array;
  changed: number[];
}

/** Appends an incremental update with every object that differs from the snapshot. */
export function writeIncremental(original: Uint8Array, ctx: PDFContext, before: Snapshot): IncrementalResult {
  const changed = changedObjects(ctx, before);
  if (changed.length === 0) return { bytes: original, changed: [] };
  const prev = findStartXref(original);
  const xrefStream = usesXrefStream(original, prev);

  const chunks: Uint8Array[] = [];
  let offset = original.length;
  const push = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };
  const last = original[original.length - 1];
  if (last !== 0x0a && last !== 0x0d) push(enc.encode("\n"));

  const entries: { num: number; gen: number; offset: number }[] = [];
  for (const [ref, obj] of changed) {
    entries.push({ num: ref.objectNumber, gen: ref.generationNumber, offset });
    push(enc.encode(`${ref.objectNumber} ${ref.generationNumber} obj\n`));
    push(serialize(obj));
    push(enc.encode("\nendobj\n"));
  }

  const info = ctx.trailerInfo;
  const idArr = info.ID instanceof PDFArray ? info.ID : undefined;
  const firstId = idArr?.get(0) ?? randomId();
  const ids = ctx.obj([firstId, randomId()]);

  let size = ctx.largestObjectNumber + 1;
  if (xrefStream) {
    const xrefNum = size;
    size += 1;
    entries.push({ num: xrefNum, gen: 0, offset });
    entries.sort((a, b) => a.num - b.num);
    const index: number[] = [];
    const rows: number[] = [];
    for (let i = 0; i < entries.length; ) {
      let j = i;
      while (j + 1 < entries.length && entries[j + 1].num === entries[j].num + 1) j++;
      index.push(entries[i].num, j - i + 1);
      for (let k = i; k <= j; k++) rows.push(entries[k].offset, entries[k].gen);
      i = j + 1;
    }
    const data = new Uint8Array((rows.length / 2) * 7);
    for (let r = 0; r < rows.length / 2; r++) {
      const off = rows[2 * r], gen = rows[2 * r + 1];
      data[r * 7] = 1;
      data[r * 7 + 1] = (off >>> 24) & 0xff;
      data[r * 7 + 2] = (off >>> 16) & 0xff;
      data[r * 7 + 3] = (off >>> 8) & 0xff;
      data[r * 7 + 4] = off & 0xff;
      data[r * 7 + 5] = (gen >>> 8) & 0xff;
      data[r * 7 + 6] = gen & 0xff;
    }
    const dict = ctx.obj({
      Type: "XRef",
      Size: size,
      W: [1, 4, 2],
      Index: index,
      Prev: prev,
      Length: data.length,
    }) as PDFDict;
    if (info.Root) dict.set(PDFName.of("Root"), info.Root);
    if (info.Info) dict.set(PDFName.of("Info"), info.Info);
    dict.set(PDFName.of("ID"), ids);
    const startxref = offset;
    push(enc.encode(`${xrefNum} 0 obj\n`));
    push(serialize(dict));
    push(enc.encode("\nstream\n"));
    push(data);
    push(enc.encode(`\nendstream\nendobj\nstartxref\n${startxref}\n%%EOF\n`));
  } else {
    const startxref = offset;
    let table = "xref\n";
    for (let i = 0; i < entries.length; ) {
      let j = i;
      while (j + 1 < entries.length && entries[j + 1].num === entries[j].num + 1) j++;
      table += `${entries[i].num} ${j - i + 1}\n`;
      for (let k = i; k <= j; k++)
        table += `${String(entries[k].offset).padStart(10, "0")} ${String(entries[k].gen).padStart(5, "0")} n\r\n`;
      i = j + 1;
    }
    push(enc.encode(table));
    const trailer = ctx.obj({ Size: size, Prev: prev }) as PDFDict;
    if (info.Root) trailer.set(PDFName.of("Root"), info.Root);
    if (info.Info) trailer.set(PDFName.of("Info"), info.Info);
    trailer.set(PDFName.of("ID"), ids);
    push(enc.encode("trailer\n"));
    push(serialize(trailer));
    push(enc.encode(`\nstartxref\n${startxref}\n%%EOF\n`));
  }

  const out = new Uint8Array(offset);
  out.set(original, 0);
  let o = original.length;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return { bytes: out, changed: changed.map(([r]) => r.objectNumber) };
}

export { PDFNumber };
