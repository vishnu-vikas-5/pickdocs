// Character encodings for simple (single-byte) PDF fonts and glyph-name lookup.
import { Encodings } from "@pdf-lib/standard-fonts";

export type CodeToName = (string | undefined)[];

const winAnsi: CodeToName = new Array(256);
const nameToUnicode = new Map<string, string>();

for (const [cp, [code, name]] of Object.entries(
  (Encodings.WinAnsi as unknown as { unicodeMappings: Record<string, [number, string]> }).unicodeMappings,
)) {
  if (winAnsi[code] === undefined) winAnsi[code] = name;
  if (!nameToUnicode.has(name)) nameToUnicode.set(name, String.fromCodePoint(Number(cp)));
}
// WinAnsi maps some unused codes to bullet in practice; keep them undefined.

// StandardEncoding (Adobe), differing from ASCII in 39/96 and the high range.
const standard: CodeToName = new Array(256);
for (let c = 32; c < 127; c++) standard[c] = winAnsi[c];
standard[39] = "quoteright";
standard[96] = "quoteleft";
const stdHigh: Record<number, string> = {
  161: "exclamdown", 162: "cent", 163: "sterling", 164: "fraction", 165: "yen", 166: "florin", 167: "section",
  168: "currency", 169: "quotesingle", 170: "quotedblleft", 171: "guillemotleft", 172: "guilsinglleft",
  173: "guilsinglright", 174: "fi", 175: "fl", 177: "endash", 178: "dagger", 179: "daggerdbl", 180: "periodcentered",
  182: "paragraph", 183: "bullet", 184: "quotesinglbase", 185: "quotedblbase", 186: "quotedblright",
  187: "guillemotright", 188: "ellipsis", 189: "perthousand", 191: "questiondown", 193: "grave", 194: "acute",
  195: "circumflex", 196: "tilde", 197: "macron", 198: "breve", 199: "dotaccent", 200: "dieresis", 202: "ring",
  203: "cedilla", 205: "hungarumlaut", 206: "ogonek", 207: "caron", 208: "emdash", 225: "AE", 227: "ordfeminine",
  232: "Lslash", 233: "Oslash", 234: "OE", 235: "ordmasculine", 241: "ae", 245: "dotlessi", 248: "lslash",
  249: "oslash", 250: "oe", 251: "germandbls",
};
for (const [k, v] of Object.entries(stdHigh)) standard[Number(k)] = v;

// MacRomanEncoding via glyph names of the Unicode characters it maps to.
const macRoman: CodeToName = new Array(256);
const unicodeToName = new Map<string, string>();
for (const [n, u] of nameToUnicode) if (!unicodeToName.has(u)) unicodeToName.set(u, n);

const EXTRA_NAMES: Record<string, string> = {
  fi: "\ufb01", fl: "\ufb02", ff: "\ufb00", ffi: "\ufb03", ffl: "\ufb04", dotlessi: "\u0131", fraction: "\u2044",
  Lslash: "\u0141", lslash: "\u0142", quoteright: "\u2019", quoteleft: "\u2018", minus: "\u2212", nbspace: "\u00a0",
  nonbreakingspace: "\u00a0", sfthyphen: "\u00ad", Delta: "\u2206", Omega: "\u2126", mu: "\u00b5", pi: "\u03c0",
  infinity: "\u221e", notequal: "\u2260", lessequal: "\u2264", greaterequal: "\u2265", partialdiff: "\u2202",
  summation: "\u2211", product: "\u220f", integral: "\u222b", radical: "\u221a", approxequal: "\u2248",
  lozenge: "\u25ca", apple: "\uf8ff", ring: "\u02da", hungarumlaut: "\u02dd", ogonek: "\u02db", caron: "\u02c7",
  breve: "\u02d8", dotaccent: "\u02d9", rupee: "\u20b9", rupeeindian: "\u20b9", uni20B9: "\u20b9",
  Euro: "\u20ac", euro: "\u20ac", periodcentered: "\u00b7", bullet: "\u2022", ellipsis: "\u2026",
  arrowright: "\u2192", arrowleft: "\u2190", checkmark: "\u2713", trademark: "\u2122", copyright: "\u00a9",
  registered: "\u00ae", degree: "\u00b0", space: " ",
};
for (const [n, u] of Object.entries(EXTRA_NAMES)) if (!nameToUnicode.has(n)) nameToUnicode.set(n, u);

// Latin Extended-A letters: Abreve, abreve, Aogonek, ... built from base + accent names.
const ACCENTS: Record<string, string> = {
  breve: "\u0306", ogonek: "\u0328", acute: "\u0301", caron: "\u030c", circumflex: "\u0302", dotaccent: "\u0307",
  macron: "\u0304", grave: "\u0300", dieresis: "\u0308", tilde: "\u0303", cedilla: "\u0327", ring: "\u030a",
  hungarumlaut: "\u030b", commaaccent: "\u0326",
};
for (const base of "AaCcDdEeGgHhIiJjKkLlNnOoRrSsTtUuWwYyZz") {
  for (const [acc, comb] of Object.entries(ACCENTS)) {
    const composed = (base + comb).normalize("NFC");
    if (composed.length === 1 && !nameToUnicode.has(base + acc)) nameToUnicode.set(base + acc, composed);
  }
}
for (const [n, u] of nameToUnicode) if (!unicodeToName.has(u)) unicodeToName.set(u, n);

try {
  const dec = new TextDecoder("macintosh");
  for (let c = 32; c < 256; c++) {
    if (c === 127) continue;
    const u = dec.decode(Uint8Array.of(c));
    macRoman[c] = unicodeToName.get(u);
  }
} catch {
  for (let c = 32; c < 127; c++) macRoman[c] = winAnsi[c];
}

export const ENCODINGS: Record<string, CodeToName> = {
  WinAnsiEncoding: winAnsi,
  StandardEncoding: standard,
  MacRomanEncoding: macRoman,
  // PDFDocEncoding is close to WinAnsi for printable characters.
  PDFDocEncoding: winAnsi,
};

/** Maps a glyph name to Unicode, following the Adobe Glyph List conventions. */
export function glyphNameToUnicode(name: string): string | undefined {
  const direct = nameToUnicode.get(name);
  if (direct) return direct;
  const base = name.split(".")[0].split("_");
  if (base.length > 1) {
    const parts = base.map(glyphNameToUnicode);
    return parts.every(Boolean) ? parts.join("") : undefined;
  }
  const n = base[0];
  if (n !== name) return glyphNameToUnicode(n);
  let m = /^uni([0-9A-Fa-f]{4})+$/.exec(n);
  if (m) {
    let s = "";
    for (let i = 3; i < n.length; i += 4) s += String.fromCharCode(parseInt(n.substr(i, 4), 16));
    return s;
  }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(n);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  if (/^[A-Za-z]$/.test(n)) return n;
  return undefined;
}

export function unicodeToGlyphName(ch: string): string {
  return unicodeToName.get(ch) ?? `uni${[...ch].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")).join("")}`;
}
