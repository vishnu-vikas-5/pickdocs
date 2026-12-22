// Embeds a complete TrueType/OpenType font file into a PDF as a Type0 font
// (Identity-H) without re-encoding the font program: the original file goes in
// as-is, so browsers and viewers draw it exactly as the font designer made it.
// Only the cmap, hmtx, head, hhea, OS/2 and post tables are read.
import { PDFContext, PDFHexString, PDFName, PDFRef } from "pdf-lib";
import { emptyUnusedGlyphs } from "./ttsubset";

interface Tables {
  [tag: string]: { offset: number; length: number };
}

export interface EmbeddedFont {
  ref: PDFRef;
  name: string;
  /** Hex string operand for the text, or the characters the font cannot show. */
  encode(text: string): { hex: string; missing: string[] };
  /** Advance of the text in 1/1000 em. */
  widthOf(text: string): number;
}

export class FontFileError extends Error {}

function readTables(b: DataView): Tables {
  const tag = (o: number) => String.fromCharCode(b.getUint8(o), b.getUint8(o + 1), b.getUint8(o + 2), b.getUint8(o + 3));
  const sfnt = tag(0);
  if (sfnt === "wOFF" || sfnt === "wOF2") throw new FontFileError("WOFF fonts are not supported here. Use a .ttf or .otf file.");
  if (sfnt === "ttcf") throw new FontFileError("Font collections (.ttc) are not supported. Use a single .ttf or .otf file.");
  const n = b.getUint16(4);
  const tables: Tables = {};
  for (let i = 0; i < n; i++) {
    const rec = 12 + i * 16;
    tables[tag(rec)] = { offset: b.getUint32(rec + 8), length: b.getUint32(rec + 12) };
  }
  return tables;
}

function parseCmap(b: DataView, t: Tables): Map<number, number> {
  const map = new Map<number, number>();
  const cmap = t["cmap"];
  if (!cmap) return map;
  const base = cmap.offset;
  const n = b.getUint16(base + 2);
  let best = -1;
  let bestScore = -1;
  for (let i = 0; i < n; i++) {
    const pid = b.getUint16(base + 4 + i * 8);
    const eid = b.getUint16(base + 6 + i * 8);
    const off = b.getUint32(base + 8 + i * 8);
    const fmt = b.getUint16(base + off);
    const score = pid === 3 && eid === 10 && fmt === 12 ? 4 : pid === 0 && fmt === 12 ? 3 : pid === 3 && eid === 1 && fmt === 4 ? 2 : pid === 0 && fmt === 4 ? 1 : -1;
    if (score > bestScore) {
      bestScore = score;
      best = base + off;
    }
  }
  if (best < 0) return map;
  const fmt = b.getUint16(best);
  if (fmt === 4) {
    const segX2 = b.getUint16(best + 6);
    const ends = best + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let s = 0; s < segX2 / 2; s++) {
      const end = b.getUint16(ends + s * 2);
      const start = b.getUint16(starts + s * 2);
      const delta = b.getInt16(deltas + s * 2);
      const ro = b.getUint16(ranges + s * 2);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let g: number;
        if (ro === 0) g = (c + delta) & 0xffff;
        else {
          const addr = ranges + s * 2 + ro + (c - start) * 2;
          g = b.getUint16(addr);
          if (g) g = (g + delta) & 0xffff;
        }
        if (g) map.set(c, g);
      }
    }
  } else if (fmt === 12) {
    const groups = b.getUint32(best + 12);
    for (let i = 0; i < groups; i++) {
      const o = best + 16 + i * 12;
      const sc = b.getUint32(o), ec = b.getUint32(o + 4), sg = b.getUint32(o + 8);
      for (let c = sc; c <= ec && c - sc < 0x10000; c++) map.set(c, sg + (c - sc));
    }
  }
  return map;
}

/**
 * With subset: true (used for Pick Docs' own fonts), glyphs that are not used are
 * emptied but every table stays as it was. With subset: false (a font the user
 * supplied as "embed the full font"), the file goes in untouched.
 */
export function embedFullFont(ctx: PDFContext, bytes: Uint8Array, baseName = "PickDocsFont", opts: { subset?: boolean } = {}): EmbeddedFont {
  const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = readTables(b);
  if (!t["head"] || !t["hhea"] || !t["hmtx"] || !t["cmap"]) throw new FontFileError("This font file is missing required tables.");
  const unitsPerEm = b.getUint16(t.head.offset + 18) || 1000;
  const scale = 1000 / unitsPerEm;
  const bbox = [b.getInt16(t.head.offset + 36), b.getInt16(t.head.offset + 38), b.getInt16(t.head.offset + 40), b.getInt16(t.head.offset + 42)].map((v) => Math.round(v * scale));
  const ascent = Math.round(b.getInt16(t.hhea.offset + 4) * scale);
  const descent = Math.round(b.getInt16(t.hhea.offset + 6) * scale);
  const numHMetrics = b.getUint16(t.hhea.offset + 34);
  let capHeight = ascent;
  let weight = 400;
  if (t["OS/2"] && t["OS/2"].length >= 90) {
    weight = b.getUint16(t["OS/2"].offset + 4);
    capHeight = Math.round(b.getInt16(t["OS/2"].offset + 88) * scale) || ascent;
  }
  let italicAngle = 0;
  if (t["post"]) italicAngle = b.getInt32(t.post.offset + 4) / 65536;
  const isCff = !!t["CFF "] || !!t["CFF2"];
  const cmap = parseCmap(b, t);
  const advance = (gid: number) => {
    const i = Math.min(gid, numHMetrics - 1);
    return Math.round(b.getUint16(t.hmtx.offset + i * 4) * scale);
  };

  const used = new Map<number, string>();
  const subset = !!opts.subset && !isCff;
  const prefix = subset ? Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("") + "+" : "";
  const name = prefix + baseName.replace(/[^A-Za-z0-9-]/g, "");

  const fontFileRef = ctx.register(ctx.flateStream(bytes, isCff ? { Subtype: "OpenType" } : { Length1: bytes.length }));
  const descriptor = ctx.obj({
    Type: "FontDescriptor",
    FontName: name,
    Flags: 32 | (italicAngle ? 64 : 0),
    FontBBox: bbox,
    ItalicAngle: italicAngle,
    Ascent: ascent,
    Descent: descent,
    CapHeight: capHeight,
    StemV: weight >= 600 ? 140 : 80,
  });
  descriptor.set(PDFName.of(isCff ? "FontFile3" : "FontFile2"), fontFileRef);
  const descriptorRef = ctx.register(descriptor);
  const cidFont = ctx.obj({
    Type: "Font",
    Subtype: isCff ? "CIDFontType0" : "CIDFontType2",
    BaseFont: name,
    CIDSystemInfo: { Registry: PDFHexString.fromText("Adobe"), Ordering: PDFHexString.fromText("Identity"), Supplement: 0 },
    FontDescriptor: descriptorRef,
    DW: 1000,
  });
  if (!isCff) cidFont.set(PDFName.of("CIDToGIDMap"), PDFName.of("Identity"));
  const cidRef = ctx.register(cidFont);
  const toUnicodeRef = ctx.nextRef();
  const font = ctx.obj({ Type: "Font", Subtype: "Type0", BaseFont: name, Encoding: "Identity-H", DescendantFonts: [cidRef], ToUnicode: toUnicodeRef });
  const ref = ctx.register(font);

  // Widths, ToUnicode and the (subset) font file are rewritten as text is encoded.
  const finalize = () => {
    if (subset) {
      const program = emptyUnusedGlyphs(bytes, used.keys());
      ctx.assign(fontFileRef, ctx.flateStream(program, { Length1: program.length }));
    }
    const gids = [...used.keys()].sort((a, b2) => a - b2);
    const w: (number | number[])[] = [];
    for (const g of gids) w.push(g, [advance(g)]);
    cidFont.set(PDFName.of("W"), ctx.obj(w));
    const hex4 = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();
    const utf16 = (s: string) => [...s].map((ch) => {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x10000) return hex4(cp);
      const v = cp - 0x10000;
      return hex4(0xd800 + (v >> 10)) + hex4(0xdc00 + (v & 0x3ff));
    }).join("");
    const lines: string[] = [];
    for (let i = 0; i < gids.length; i += 100) {
      const chunk = gids.slice(i, i + 100);
      lines.push(`${chunk.length} beginbfchar`, ...chunk.map((g) => `<${hex4(g)}> <${utf16(used.get(g)!)}>`), "endbfchar");
    }
    const cmapText = [
      "/CIDInit /ProcSet findresource begin",
      "12 dict begin",
      "begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /Adobe-Identity-UCS def",
      "/CMapType 2 def",
      "1 begincodespacerange",
      "<0000> <FFFF>",
      "endcodespacerange",
      ...lines,
      "endcmap",
      "CMapName currentdict /CMap defineresource pop",
      "end",
      "end",
    ].join("\n");
    ctx.assign(toUnicodeRef, ctx.flateStream(cmapText));
  };
  finalize();

  return {
    ref,
    name,
    encode(text: string) {
      let hex = "";
      const missing: string[] = [];
      for (const ch of Array.from(text)) {
        const g = cmap.get(ch.codePointAt(0)!);
        if (!g) {
          if (!missing.includes(ch)) missing.push(ch);
          continue;
        }
        if (!used.has(g)) used.set(g, ch);
        hex += g.toString(16).padStart(4, "0");
      }
      finalize();
      return { hex: `<${hex}>`, missing };
    },
    widthOf(text: string) {
      let w = 0;
      for (const ch of Array.from(text)) {
        const g = cmap.get(ch.codePointAt(0)!);
        if (g) w += advance(g);
      }
      return w;
    },
  };
}
