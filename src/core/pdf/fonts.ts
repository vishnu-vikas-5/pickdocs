// Reads PDF font dictionaries: decodes shown strings into glyphs (code, Unicode,
// width), encodes new text back into the same font's codes, and checks whether
// the embedded (often subset) font program actually contains each glyph.
import fontkit from "@pdf-lib/fontkit";
import { Font as StdFont } from "@pdf-lib/standard-fonts";
import { PDFArray, PDFContext, PDFDict, PDFName, PDFNumber, PDFRef } from "pdf-lib";
import { CMap, identityCMap, parseCMap } from "./cmap";
import { ENCODINGS, glyphNameToUnicode, type CodeToName } from "./encodings";
import { get, getArr, getDict, getName, getNum, N, nums, resolve, streamBytes } from "./objects";

export interface Glyph {
  code: number;
  bytes: Uint8Array;
  unicode: string;
  /** Advance width in text space units per 1 unit of font size (glyph width / 1000). */
  width: number;
  /** True for the single-byte code 32, which receives word spacing. */
  wordSpace: boolean;
}

export type EmbedKind = "TrueType" | "Type1" | "CFF" | "OpenType" | "Type3" | null;

const STANDARD_14: Record<string, string> = {
  Helvetica: "Helvetica", "Helvetica-Bold": "Helvetica-Bold", "Helvetica-Oblique": "Helvetica-Oblique",
  "Helvetica-BoldOblique": "Helvetica-BoldOblique", "Times-Roman": "Times-Roman", "Times-Bold": "Times-Bold",
  "Times-Italic": "Times-Italic", "Times-BoldItalic": "Times-BoldItalic", Courier: "Courier",
  "Courier-Bold": "Courier-Bold", "Courier-Oblique": "Courier-Oblique", "Courier-BoldOblique": "Courier-BoldOblique",
  Symbol: "Symbol", ZapfDingbats: "ZapfDingbats", Arial: "Helvetica", ArialMT: "Helvetica",
  "Arial-BoldMT": "Helvetica-Bold", "Arial,Bold": "Helvetica-Bold", "Arial-ItalicMT": "Helvetica-Oblique",
  "Arial-BoldItalicMT": "Helvetica-BoldOblique", TimesNewRoman: "Times-Roman", TimesNewRomanPSMT: "Times-Roman",
  "TimesNewRomanPS-BoldMT": "Times-Bold", "TimesNewRomanPS-ItalicMT": "Times-Italic", CourierNew: "Courier",
  CourierNewPSMT: "Courier",
};

interface FkGlyph {
  id: number;
  path?: { commands: unknown[] };
  numberOfContours?: number;
}
interface FkFont {
  numGlyphs: number;
  getGlyph(id: number): FkGlyph;
  glyphForCodePoint(cp: number): FkGlyph;
  characterToGlyphIndex?: (cp: number) => number;
  _cmapProcessor?: { cmap?: unknown };
  "cmap"?: { tables: { platformID: number; encodingID: number; codeMap?: unknown }[] };
}

const WHITESPACE = /^[\s\u00a0\u2000-\u200b\u3000]$/;

export class PdfFont {
  readonly ref?: PDFRef;
  readonly subtype: string;
  readonly baseFont: string;
  readonly displayName: string;
  readonly isSubset: boolean;
  readonly isType0: boolean;
  readonly embed: EmbedKind;
  readonly ascent: number;
  readonly descent: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly serif: boolean;
  readonly monospace: boolean;
  readonly vertical: boolean = false;
  /** Why the font cannot be edited in place, if it cannot. */
  readonly notEditable?: string;

  private toUnicode?: CMap;
  private encodingCMap?: CMap;
  private codeToName: CodeToName = [];
  private widths = new Map<number, number>();
  private defaultWidth = 0;
  private std?: ReturnType<typeof StdFont.load>;
  private cidToGid?: Uint16Array | "identity";
  private program?: FkFont;
  private programBytes?: Uint8Array;
  private reverse?: Map<string, number>;
  /** Codes shown with this font anywhere in the document (filled by the document scan). */
  readonly usedCodes = new Set<number>();

  constructor(
    private ctx: PDFContext,
    readonly dict: PDFDict,
    ref?: PDFRef,
  ) {
    this.ref = ref;
    this.subtype = getName(ctx, dict, "Subtype") ?? "Type1";
    this.baseFont = getName(ctx, dict, "BaseFont") ?? "Unnamed";
    this.isSubset = /^[A-Z]{6}\+/.test(this.baseFont);
    this.displayName = this.baseFont.replace(/^[A-Z]{6}\+/, "");
    this.isType0 = this.subtype === "Type0";

    let fd: PDFDict | undefined;
    let descendant: PDFDict | undefined;
    if (this.isType0) {
      const desc = getArr(ctx, dict, "DescendantFonts");
      descendant = desc ? (resolve(ctx, desc.get(0)) as PDFDict | undefined) : undefined;
      fd = getDict(ctx, descendant, "FontDescriptor");
    } else fd = getDict(ctx, dict, "FontDescriptor");

    const flags = getNum(ctx, fd, "Flags") ?? 0;
    const lname = this.displayName.toLowerCase();
    this.bold = /bold|black|heavy|semibold|demi/.test(lname) || (getNum(ctx, fd, "FontWeight") ?? 400) >= 600 || !!(flags & (1 << 18));
    this.italic = /italic|oblique/.test(lname) || !!(flags & (1 << 6)) || (getNum(ctx, fd, "ItalicAngle") ?? 0) !== 0;
    this.serif = !!(flags & 2) || /times|serif|georgia|cambria|garamond|minion|roman|book/.test(lname);
    this.monospace = !!(flags & 1) || /courier|mono|consol/.test(lname);

    let ascent = getNum(ctx, fd, "Ascent");
    let descent = getNum(ctx, fd, "Descent");

    // Embedded font program.
    let embed: EmbedKind = null;
    let programObj = undefined;
    if (fd) {
      if (fd.has(N("FontFile2"))) {
        embed = "TrueType";
        programObj = fd.get(N("FontFile2"));
      } else if (fd.has(N("FontFile3"))) {
        const sub = getName(ctx, getDict(ctx, fd, "FontFile3"), "Subtype");
        embed = sub === "OpenType" ? "OpenType" : "CFF";
        programObj = fd.get(N("FontFile3"));
      } else if (fd.has(N("FontFile"))) {
        embed = "Type1";
        programObj = fd.get(N("FontFile"));
      }
    }
    if (this.subtype === "Type3") embed = "Type3";
    this.embed = embed;
    if (programObj && (embed === "TrueType" || embed === "OpenType")) {
      const bytes = streamBytes(ctx, programObj);
      if (bytes) {
        this.programBytes = bytes;
        try {
          this.program = fontkit.create(bytes) as unknown as FkFont;
        } catch {
          this.program = undefined;
        }
      }
    }

    // ToUnicode
    const tu = streamBytes(ctx, dict.get(N("ToUnicode")));
    if (tu) {
      try {
        this.toUnicode = parseCMap(tu);
      } catch {
        /* ignore broken ToUnicode */
      }
    }

    let notEditable: string | undefined;
    let vertical = false;
    if (this.isType0) {
      const encName = get(ctx, dict, "Encoding");
      if (encName instanceof PDFName) {
        const n = encName.decodeText();
        if (n === "Identity-H" || n === "Identity-V") this.encodingCMap = identityCMap();
        else notEditable = `uses the predefined CMap ${n}, which this editor cannot re-encode`;
        if (n.endsWith("-V")) vertical = true;
      } else {
        const data = streamBytes(ctx, dict.get(N("Encoding")));
        if (data) this.encodingCMap = parseCMap(data);
        else notEditable = "has an unreadable encoding";
      }
      this.defaultWidth = getNum(ctx, descendant, "DW") ?? 1000;
      this.parseW(getArr(ctx, descendant, "W"));
      const c2g = get(ctx, descendant, "CIDToGIDMap");
      if (c2g instanceof PDFName) this.cidToGid = "identity";
      else if (c2g) {
        const data = streamBytes(ctx, descendant!.get(N("CIDToGIDMap")));
        if (data) {
          const arr = new Uint16Array(data.length >> 1);
          for (let i = 0; i < arr.length; i++) arr[i] = (data[2 * i] << 8) | data[2 * i + 1];
          this.cidToGid = arr;
        }
      } else this.cidToGid = "identity";
    } else {
      // Simple font encoding
      const std = STANDARD_14[this.displayName.replace(/,.*$/, "")] ?? STANDARD_14[this.displayName];
      if (std && !embed) {
        try {
          this.std = StdFont.load(std as never);
        } catch {
          /* not standard */
        }
      }
      const isSymbolic = !!(flags & 4) && !(flags & 32);
      let base: CodeToName = isSymbolic && embed ? [] : ENCODINGS.StandardEncoding;
      if (this.std && (std === "Symbol" || std === "ZapfDingbats")) base = [];
      if (embed === "TrueType" && !isSymbolic) base = ENCODINGS.WinAnsiEncoding;
      const enc = get(ctx, dict, "Encoding");
      let diffs: PDFArray | undefined;
      if (enc instanceof PDFName) base = ENCODINGS[enc.decodeText()] ?? base;
      else if (enc instanceof PDFDict) {
        const be = getName(ctx, enc, "BaseEncoding");
        if (be) base = ENCODINGS[be] ?? base;
        diffs = getArr(ctx, enc, "Differences");
      }
      this.codeToName = base.slice();
      if (diffs) {
        let code = 0;
        for (let i = 0; i < diffs.size(); i++) {
          const v = resolve(ctx, diffs.get(i));
          if (v instanceof PDFNumber) code = v.asNumber();
          else if (v instanceof PDFName) this.codeToName[code++] = v.decodeText();
        }
      }
      const first = getNum(ctx, dict, "FirstChar") ?? 0;
      nums(ctx, getArr(ctx, dict, "Widths")).forEach((w, i) => this.widths.set(first + i, w));
      this.defaultWidth = getNum(ctx, fd, "MissingWidth") ?? 0;
      if (this.subtype === "Type3") notEditable = "is a Type 3 font (glyphs drawn as graphics)";
    }

    if (this.std) {
      ascent ??= (this.std as unknown as { Ascender: number }).Ascender;
      descent ??= (this.std as unknown as { Descender: number }).Descender;
    }
    this.ascent = (ascent && ascent > 0 ? ascent : 800) / 1000;
    this.descent = (descent && descent < 0 ? descent : -200) / 1000;
    this.vertical = vertical;
    if (vertical) notEditable = "uses vertical writing";
    this.notEditable = notEditable;
  }

  private parseW(w: PDFArray | undefined) {
    if (!w) return;
    const items: (number | number[])[] = [];
    for (let i = 0; i < w.size(); i++) {
      const v = resolve(this.ctx, w.get(i));
      if (v instanceof PDFNumber) items.push(v.asNumber());
      else if (v instanceof PDFArray) items.push(nums(this.ctx, v));
    }
    for (let i = 0; i < items.length; ) {
      const first = items[i] as number;
      const next = items[i + 1];
      if (Array.isArray(next)) {
        next.forEach((wd, k) => this.widths.set(first + k, wd));
        i += 2;
      } else {
        const last = next as number;
        const wd = items[i + 2] as number;
        for (let c = first; c <= last && c - first < 65536; c++) this.widths.set(c, wd);
        i += 3;
      }
    }
  }

  private cidOf(code: number): number {
    return this.encodingCMap?.lookupCid(code) ?? code;
  }

  widthOf(code: number): number {
    if (this.isType0) {
      const cid = this.cidOf(code);
      return (this.widths.get(cid) ?? this.defaultWidth) / 1000;
    }
    const w = this.widths.get(code);
    if (w !== undefined) return w / 1000;
    if (this.std) {
      const name = this.codeToName[code];
      if (name) {
        try {
          return Number(this.std.getWidthOfGlyph(name)) / 1000;
        } catch {
          /* unknown glyph */
        }
      }
    }
    return this.defaultWidth / 1000;
  }

  unicodeOf(code: number): string {
    const tu = this.toUnicode?.unicode.get(code);
    if (tu !== undefined) return tu;
    if (!this.isType0) {
      const name = this.codeToName[code];
      if (name) {
        const u = glyphNameToUnicode(name);
        if (u) return u;
      }
      if (code >= 32 && code < 127) return String.fromCharCode(code);
    }
    return "\ufffd";
  }

  decode(bytes: Uint8Array): Glyph[] {
    const out: Glyph[] = [];
    if (this.isType0) {
      const cmap = this.encodingCMap ?? identityCMap();
      for (let i = 0; i < bytes.length; ) {
        const { code, len } = cmap.readCode(bytes, i);
        out.push({ code, bytes: bytes.slice(i, i + len), unicode: this.unicodeOf(code), width: this.widthOf(code), wordSpace: len === 1 && code === 32 });
        i += len;
      }
    } else {
      for (let i = 0; i < bytes.length; i++) {
        const code = bytes[i];
        out.push({ code, bytes: bytes.slice(i, i + 1), unicode: this.unicodeOf(code), width: this.widthOf(code), wordSpace: code === 32 });
      }
    }
    return out;
  }

  private buildReverse(): Map<string, number> {
    if (this.reverse) return this.reverse;
    const rev = new Map<string, number>();
    const add = (u: string, code: number) => {
      if (!u || u === "\ufffd") return;
      const prev = rev.get(u);
      // Prefer codes that are already used in the document: they surely have a glyph.
      if (prev === undefined || (!this.usedCodes.has(prev) && this.usedCodes.has(code))) rev.set(u, code);
    };
    if (this.toUnicode) for (const [code, u] of this.toUnicode.unicode) add(u, code);
    if (!this.isType0) {
      for (let c = 0; c < 256; c++) {
        const name = this.codeToName[c];
        const u = name ? glyphNameToUnicode(name) : undefined;
        if (u && !rev.has(u)) add(u, c);
      }
    } else if (this.program && this.cidToGid === "identity" && this.encodingCMap?.cidRanges.length) {
      // Identity-H with CID = GID: the font's own cmap gives Unicode → GID → code.
      // Filled lazily in codeFor().
    }
    this.reverse = rev;
    return rev;
  }

  /** Does the font program contain a real glyph for this code? undefined = cannot tell. */
  private programHasGlyph(code: number, unicode: string): boolean | undefined {
    const p = this.program;
    if (!p) return undefined;
    let gid: number | undefined;
    if (this.isType0) {
      const cid = this.cidOf(code);
      if (this.cidToGid === "identity" || !this.cidToGid) gid = cid;
      else gid = this.cidToGid[cid];
    } else if (this.embed === "TrueType") {
      try {
        const tables = (p as unknown as { cmap?: { tables: { platformID: number; encodingID: number }[] } }).cmap?.tables ?? [];
        const has30 = tables.some((t) => t.platformID === 3 && t.encodingID === 0);
        if (has30) gid = p.glyphForCodePoint(0xf000 + code).id || p.glyphForCodePoint(code).id;
        else gid = p.glyphForCodePoint(unicode.codePointAt(0) ?? code).id || undefined;
      } catch {
        return undefined;
      }
    } else {
      try {
        gid = p.glyphForCodePoint(unicode.codePointAt(0) ?? code).id;
      } catch {
        return undefined;
      }
    }
    if (gid === undefined) return undefined;
    if (gid <= 0 || gid >= p.numGlyphs) return false;
    if (WHITESPACE.test(unicode)) return true;
    try {
      const g = p.getGlyph(gid);
      const cmds = g.path?.commands?.length ?? 0;
      return cmds > 0;
    } catch {
      return undefined;
    }
  }

  /** Whether a glyph for this code is present (true), absent (false). */
  hasGlyph(code: number, unicode: string): boolean {
    if (this.usedCodes.has(code)) return true;
    const p = this.programHasGlyph(code, unicode);
    if (p !== undefined) return p;
    // Without a readable font program: subsets only hold glyphs that are used;
    // full embedded fonts and non-embedded fonts are assumed complete.
    return !this.isSubset;
  }

  /**
   * Maps text to this font's codes. Returns the bytes for each character, and the
   * characters that have no code or no glyph in this font.
   */
  encode(text: string): { codes: Uint8Array[]; missing: string[] } {
    const rev = this.buildReverse();
    const codes: Uint8Array[] = [];
    const missing: string[] = [];
    for (const ch of Array.from(text)) {
      let code = rev.get(ch);
      if (code === undefined && this.isType0 && this.program && this.cidToGid === "identity") {
        try {
          const g = this.program.glyphForCodePoint(ch.codePointAt(0)!);
          if (g && g.id > 0) code = g.id;
        } catch {
          /* no glyph */
        }
      }
      if (code === undefined || !this.hasGlyph(code, ch)) {
        if (!missing.includes(ch)) missing.push(ch);
        continue;
      }
      const len = this.isType0 ? (this.encodingCMap?.codeLength(code) ?? 2) : 1;
      const b = new Uint8Array(len);
      for (let i = len - 1, c = code; i >= 0; i--, c >>= 8) b[i] = c & 0xff;
      codes.push(b);
    }
    return { codes, missing };
  }

  get fontProgram(): Uint8Array | undefined {
    return this.programBytes;
  }
}

const cache = new WeakMap<PDFDict, PdfFont>();
export function loadFont(ctx: PDFContext, obj: unknown): PdfFont | undefined {
  const ref = obj instanceof PDFRef ? obj : undefined;
  const d = resolve(ctx, obj as never);
  if (!(d instanceof PDFDict)) return undefined;
  let f = cache.get(d);
  if (!f) {
    f = new PdfFont(ctx, d, ref);
    cache.set(d, f);
  }
  return f;
}
