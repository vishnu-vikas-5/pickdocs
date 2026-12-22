// Helpers for reading pdf-lib objects without fuss.
import {
  decodePDFRawStream,
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from "pdf-lib";

export const N = (s: string) => PDFName.of(s);

export function resolve(ctx: PDFContext, o: PDFObject | undefined): PDFObject | undefined {
  let cur = o;
  for (let i = 0; i < 32 && cur instanceof PDFRef; i++) cur = ctx.lookup(cur);
  return cur instanceof PDFRef ? undefined : cur;
}

export function dictOf(ctx: PDFContext, o: PDFObject | undefined): PDFDict | undefined {
  const r = resolve(ctx, o);
  if (r instanceof PDFDict) return r;
  if (r instanceof PDFStream) return r.dict;
  return undefined;
}

export function get(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFObject | undefined {
  return d ? resolve(ctx, d.get(N(key))) : undefined;
}

export function getDict(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFDict | undefined {
  const v = get(ctx, d, key);
  if (v instanceof PDFDict) return v;
  if (v instanceof PDFStream) return v.dict;
  return undefined;
}

export function getArr(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFArray | undefined {
  const v = get(ctx, d, key);
  return v instanceof PDFArray ? v : undefined;
}

export function getName(ctx: PDFContext, d: PDFDict | undefined, key: string): string | undefined {
  const v = get(ctx, d, key);
  return v instanceof PDFName ? v.decodeText() : undefined;
}

export function getNum(ctx: PDFContext, d: PDFDict | undefined, key: string): number | undefined {
  const v = get(ctx, d, key);
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

export function getBool(ctx: PDFContext, d: PDFDict | undefined, key: string): boolean | undefined {
  const v = get(ctx, d, key);
  return v instanceof PDFBool ? v.asBoolean() : undefined;
}

export function getText(ctx: PDFContext, d: PDFDict | undefined, key: string): string | undefined {
  const v = get(ctx, d, key);
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  return undefined;
}

export function nums(ctx: PDFContext, a: PDFArray | undefined): number[] {
  if (!a) return [];
  const out: number[] = [];
  for (let i = 0; i < a.size(); i++) {
    const v = resolve(ctx, a.get(i));
    out.push(v instanceof PDFNumber ? v.asNumber() : 0);
  }
  return out;
}

/** Returns decoded stream bytes, or undefined if the filter is unsupported. */
export function streamBytes(ctx: PDFContext, o: PDFObject | undefined): Uint8Array | undefined {
  const s = resolve(ctx, o);
  if (s instanceof PDFRawStream) {
    try {
      return decodePDFRawStream(s).decode();
    } catch {
      return undefined;
    }
  }
  if (s instanceof PDFStream) {
    try {
      return (s as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function concatBytes(parts: Uint8Array[], sep?: Uint8Array): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0) + (sep ? sep.length * Math.max(0, parts.length - 1) : 0);
  const out = new Uint8Array(total);
  let o = 0;
  parts.forEach((p, i) => {
    if (i > 0 && sep) {
      out.set(sep, o);
      o += sep.length;
    }
    out.set(p, o);
    o += p.length;
  });
  return out;
}
