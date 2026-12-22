// A small, loss-free tokenizer and operator parser for PDF content streams.
// Every operator keeps its byte range in the decoded stream, so an edit can
// splice new bytes into exactly that range and leave the rest untouched.

export type Operand =
  | { t: "num"; v: number; raw: string }
  | { t: "name"; v: string }
  | { t: "str"; v: Uint8Array; hex: boolean }
  | { t: "arr"; v: Operand[] }
  | { t: "dict"; v: Map<string, Operand> }
  | { t: "bool"; v: boolean }
  | { t: "null" };

export interface Op {
  op: string;
  args: Operand[];
  /** Byte offset of the first operand (or the operator when it has none). */
  start: number;
  /** Byte offset just past the operator keyword (or past EI for inline images). */
  end: number;
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const isWs = (c: number) => WS.has(c);
const isRegular = (c: number) => !WS.has(c) && !DELIM.has(c);

export class ContentLexer {
  pos = 0;
  constructor(private b: Uint8Array) {}

  private skipWs() {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (isWs(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }

  /** Returns the next token: an operand, an operator keyword, or a structural marker. */
  next(): { kind: "operand"; value: Operand; start: number } | { kind: "op"; value: string; start: number } | { kind: "close"; value: string; start: number } | null {
    this.skipWs();
    const b = this.b;
    if (this.pos >= b.length) return null;
    const start = this.pos;
    const c = b[this.pos];
    if (c === 0x28) return { kind: "operand", value: this.literalString(), start };
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return { kind: "operand", value: this.dict(), start };
      }
      return { kind: "operand", value: this.hexString(), start };
    }
    if (c === 0x3e && b[this.pos + 1] === 0x3e) {
      this.pos += 2;
      return { kind: "close", value: ">>", start };
    }
    if (c === 0x5b) {
      this.pos++;
      return { kind: "operand", value: this.array(), start };
    }
    if (c === 0x5d) {
      this.pos++;
      return { kind: "close", value: "]", start };
    }
    if (c === 0x2f) return { kind: "operand", value: this.name(), start };
    if (c === 0x7b || c === 0x7d || c === 0x29 || c === 0x3e) {
      this.pos++;
      return { kind: "op", value: String.fromCharCode(c), start };
    }
    // number or keyword
    let s = "";
    while (this.pos < b.length && isRegular(b[this.pos])) s += String.fromCharCode(b[this.pos++]);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) || /^[+-]?\d*\.?\d+$/.test(s)) return { kind: "operand", value: { t: "num", v: parseFloat(s), raw: s }, start };
    if (s === "true" || s === "false") return { kind: "operand", value: { t: "bool", v: s === "true" }, start };
    if (s === "null") return { kind: "operand", value: { t: "null" }, start };
    if (/^[+-]?[\d.]+$/.test(s)) return { kind: "operand", value: { t: "num", v: parseFloat(s) || 0, raw: s }, start };
    return { kind: "op", value: s, start };
  }

  private name(): Operand {
    const b = this.b;
    this.pos++; // '/'
    let s = "";
    while (this.pos < b.length && isRegular(b[this.pos])) {
      const c = b[this.pos];
      if (c === 0x23 && this.pos + 2 < b.length) {
        const hex = String.fromCharCode(b[this.pos + 1], b[this.pos + 2]);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          s += String.fromCharCode(parseInt(hex, 16));
          this.pos += 3;
          continue;
        }
      }
      s += String.fromCharCode(c);
      this.pos++;
    }
    return { t: "name", v: s };
  }

  private literalString(): Operand {
    const b = this.b;
    this.pos++; // '('
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 0x5c) {
        const n = b[this.pos++];
        switch (n) {
          case 0x6e: out.push(0x0a); break;
          case 0x72: out.push(0x0d); break;
          case 0x74: out.push(0x09); break;
          case 0x62: out.push(0x08); break;
          case 0x66: out.push(0x0c); break;
          case 0x28: out.push(0x28); break;
          case 0x29: out.push(0x29); break;
          case 0x5c: out.push(0x5c); break;
          case 0x0d:
            if (b[this.pos] === 0x0a) this.pos++;
            break;
          case 0x0a: break;
          default:
            if (n >= 0x30 && n <= 0x37) {
              let v = n - 0x30;
              for (let i = 0; i < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; i++) v = v * 8 + (b[this.pos++] - 0x30);
              out.push(v & 0xff);
            } else if (n !== undefined) out.push(n);
        }
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        depth--;
        if (depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return { t: "str", v: Uint8Array.from(out), hex: false };
  }

  private hexString(): Operand {
    const b = this.b;
    this.pos++; // '<'
    let digits = "";
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const ch = String.fromCharCode(b[this.pos++]);
      if (/[0-9a-fA-F]/.test(ch)) digits += ch;
    }
    this.pos++; // '>'
    if (digits.length % 2) digits += "0";
    const out = new Uint8Array(digits.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(digits.substr(i * 2, 2), 16);
    return { t: "str", v: out, hex: true };
  }

  private array(): Operand {
    const items: Operand[] = [];
    for (;;) {
      const tok = this.next();
      if (!tok || (tok.kind === "close" && tok.value === "]")) break;
      if (tok.kind === "operand") items.push(tok.value);
      // Stray keywords inside arrays are ignored, as viewers do.
    }
    return { t: "arr", v: items };
  }

  private dict(): Operand {
    const map = new Map<string, Operand>();
    let key: string | null = null;
    for (;;) {
      const tok = this.next();
      if (!tok || (tok.kind === "close" && tok.value === ">>")) break;
      if (tok.kind !== "operand") continue;
      if (key === null) {
        if (tok.value.t === "name") key = tok.value.v;
      } else {
        map.set(key, tok.value);
        key = null;
      }
    }
    return { t: "dict", v: map };
  }

  /** After a BI operator: reads the inline image dictionary and data, returns the end offset. */
  skipInlineImage(): number {
    const b = this.b;
    let length = -1;
    let filterSeen = false;
    let key: string | null = null;
    for (;;) {
      const tok = this.next();
      if (!tok) return b.length;
      if (tok.kind === "op" && tok.value === "ID") break;
      if (tok.kind === "operand") {
        if (key === null && tok.value.t === "name") key = tok.value.v;
        else if (key !== null) {
          if ((key === "L" || key === "Length") && tok.value.t === "num") length = tok.value.v;
          if (key === "F" || key === "Filter") filterSeen = true;
          key = null;
        }
      }
    }
    this.pos++; // single whitespace after ID
    if (length >= 0 && !filterSeen) {
      // Uncompressed data with a declared length: trust it, then find EI.
      this.pos += length;
    }
    // Find "EI" surrounded by whitespace (or end of data).
    for (let i = this.pos; i < b.length - 1; i++) {
      if (b[i] === 0x45 && b[i + 1] === 0x49 && (i === 0 || isWs(b[i - 1])) && (i + 2 >= b.length || isWs(b[i + 2]) || DELIM.has(b[i + 2]))) {
        this.pos = i + 2;
        return this.pos;
      }
    }
    this.pos = b.length;
    return b.length;
  }
}

export function parseContent(bytes: Uint8Array): Op[] {
  const lx = new ContentLexer(bytes);
  const ops: Op[] = [];
  let args: Operand[] = [];
  let argStart = -1;
  for (;;) {
    const tok = lx.next();
    if (!tok) break;
    if (tok.kind === "operand") {
      if (argStart < 0) argStart = tok.start;
      args.push(tok.value);
      continue;
    }
    if (tok.kind === "close") continue;
    const start = argStart >= 0 ? argStart : tok.start;
    if (tok.value === "BI") {
      const end = lx.skipInlineImage();
      ops.push({ op: "BI", args: [], start, end });
    } else {
      ops.push({ op: tok.value, args, start, end: lx.pos });
    }
    args = [];
    argStart = -1;
  }
  return ops;
}

// ---- serialisation helpers -------------------------------------------------

export function fmtNum(n: number): string {
  if (!isFinite(n)) return "0";
  if (Number.isInteger(n)) return String(n);
  let s = n.toFixed(5);
  s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}

export function hexOf(bytes: Uint8Array): string {
  let s = "<";
  for (const x of bytes) s += x.toString(16).padStart(2, "0");
  return s + ">";
}

export function literalOf(bytes: Uint8Array): string {
  let s = "(";
  for (const x of bytes) {
    if (x === 0x28 || x === 0x29 || x === 0x5c) s += "\\" + String.fromCharCode(x);
    else if (x < 0x20 || x > 0x7e) s += "\\" + x.toString(8).padStart(3, "0");
    else s += String.fromCharCode(x);
  }
  return s + ")";
}

export function latin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}
