// Parser for embedded CMaps: ToUnicode maps and CID encoding CMaps.
import { ContentLexer, type Operand } from "./lexer";

export interface CodespaceRange {
  bytes: number;
  low: number;
  high: number;
}

export class CMap {
  codespace: CodespaceRange[] = [];
  /** code → Unicode text (ToUnicode) */
  unicode = new Map<number, string>();
  /** code → CID (encoding CMaps) */
  cid = new Map<number, number>();
  cidRanges: { low: number; high: number; cid: number; bytes: number }[] = [];
  useCMap?: string;

  /** Reads one character code starting at pos, following the codespace ranges. */
  readCode(bytes: Uint8Array, pos: number): { code: number; len: number } {
    if (this.codespace.length === 0) {
      return pos + 1 < bytes.length || bytes.length % 2 === 0
        ? { code: (bytes[pos] << 8) | (bytes[pos + 1] ?? 0), len: 2 }
        : { code: bytes[pos], len: 1 };
    }
    let code = 0;
    for (let n = 1; n <= 4 && pos + n <= bytes.length; n++) {
      code = (code << 8) | bytes[pos + n - 1];
      for (const r of this.codespace) if (r.bytes === n && code >= r.low && code <= r.high) return { code, len: n };
    }
    // Not in any range: consume the shortest valid length.
    const minLen = Math.min(...this.codespace.map((r) => r.bytes));
    let c = 0;
    for (let n = 0; n < minLen && pos + n < bytes.length; n++) c = (c << 8) | bytes[pos + n];
    return { code: c, len: Math.max(1, minLen) };
  }

  codeLength(code: number): number {
    for (const r of this.codespace) if (code >= r.low && code <= r.high) return r.bytes;
    return code > 0xff ? 2 : 1;
  }

  lookupCid(code: number): number | undefined {
    const direct = this.cid.get(code);
    if (direct !== undefined) return direct;
    for (const r of this.cidRanges) if (code >= r.low && code <= r.high) return r.cid + (code - r.low);
    return undefined;
  }
}

const bytesToNum = (b: Uint8Array) => b.reduce((acc, x) => acc * 256 + x, 0);

function utf16be(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  if (b.length % 2) s += String.fromCharCode(b[b.length - 1]);
  return s;
}

export function parseCMap(data: Uint8Array): CMap {
  const cmap = new CMap();
  const lx = new ContentLexer(data);
  const stack: Operand[] = [];
  let mode: string | null = null;
  const take = (): Operand[] => stack.splice(0, stack.length);
  for (;;) {
    const tok = lx.next();
    if (!tok) break;
    if (tok.kind === "operand") {
      stack.push(tok.value);
      continue;
    }
    if (tok.kind !== "op") continue;
    const kw = tok.value;
    if (kw.startsWith("begin")) {
      mode = kw;
      stack.length = 0;
      continue;
    }
    if (kw.startsWith("end") && mode) {
      const items = take();
      if (mode === "begincodespacerange") {
        for (let i = 0; i + 1 < items.length; i += 2) {
          const a = items[i], b = items[i + 1];
          if (a.t === "str" && b.t === "str") cmap.codespace.push({ bytes: a.v.length, low: bytesToNum(a.v), high: bytesToNum(b.v) });
        }
      } else if (mode === "beginbfchar") {
        for (let i = 0; i + 1 < items.length; i += 2) {
          const a = items[i], b = items[i + 1];
          if (a.t !== "str") continue;
          if (b.t === "str") cmap.unicode.set(bytesToNum(a.v), utf16be(b.v));
          else if (b.t === "name") cmap.unicode.set(bytesToNum(a.v), b.v);
        }
      } else if (mode === "beginbfrange") {
        for (let i = 0; i + 2 < items.length; i += 3) {
          const a = items[i], b = items[i + 1], c = items[i + 2];
          if (a.t !== "str" || b.t !== "str") continue;
          const lo = bytesToNum(a.v), hi = bytesToNum(b.v);
          if (hi - lo > 0xffff) continue;
          if (c.t === "str") {
            const base = utf16be(c.v);
            for (let code = lo; code <= hi; code++) {
              // Increment the last UTF-16 unit for each code.
              const last = base.charCodeAt(base.length - 1) + (code - lo);
              cmap.unicode.set(code, base.slice(0, -1) + String.fromCharCode(last));
            }
          } else if (c.t === "arr") {
            c.v.forEach((d, k) => d.t === "str" && cmap.unicode.set(lo + k, utf16be(d.v)));
          }
        }
      } else if (mode === "begincidchar") {
        for (let i = 0; i + 1 < items.length; i += 2) {
          const a = items[i], b = items[i + 1];
          if (a.t === "str" && b.t === "num") cmap.cid.set(bytesToNum(a.v), b.v);
        }
      } else if (mode === "begincidrange") {
        for (let i = 0; i + 2 < items.length; i += 3) {
          const a = items[i], b = items[i + 1], c = items[i + 2];
          if (a.t === "str" && b.t === "str" && c.t === "num")
            cmap.cidRanges.push({ low: bytesToNum(a.v), high: bytesToNum(b.v), cid: c.v, bytes: a.v.length });
        }
      }
      mode = null;
      continue;
    }
    if (kw === "usecmap") {
      const n = stack.pop();
      if (n?.t === "name") cmap.useCMap = n.v;
    }
    stack.length = 0;
  }
  return cmap;
}

/** The predefined Identity-H / Identity-V CMap: two-byte codes, CID = code. */
export function identityCMap(): CMap {
  const c = new CMap();
  c.codespace.push({ bytes: 2, low: 0, high: 0xffff });
  c.cidRanges.push({ low: 0, high: 0xffff, cid: 0, bytes: 2 });
  return c;
}
