// Open-source fonts bundled with Pick Docs, used only when the user chooses
// them: as a close match for characters missing from an embedded subset font,
// or for new text. All are licensed under the SIL Open Font License 1.1.

export type Style = "regular" | "bold" | "italic" | "bolditalic";

export interface BundledFamily {
  key: string;
  label: string;
  matches: string;
  serif: boolean;
  mono: boolean;
}

export const BUNDLED_FONTS: BundledFamily[] = [
  { key: "arimo", label: "Arimo", matches: "Arial and Helvetica (same widths)", serif: false, mono: false },
  { key: "tinos", label: "Tinos", matches: "Times New Roman (same widths)", serif: true, mono: false },
  { key: "cousine", label: "Cousine", matches: "Courier New (same widths)", serif: false, mono: true },
  { key: "carlito", label: "Carlito", matches: "Calibri (same widths)", serif: false, mono: false },
  { key: "caladea", label: "Caladea", matches: "Cambria (same widths)", serif: true, mono: false },
  { key: "gelasio", label: "Gelasio", matches: "Georgia (same widths)", serif: true, mono: false },
];

export function fontFileName(key: string, style: Style) {
  return `${key}-${style}.ttf`;
}

/** Picks the closest bundled family and style for a PDF font. */
export function matchFont(info: { name: string; bold: boolean; italic: boolean; serif: boolean; monospace: boolean }): {
  key: string;
  style: Style;
  reason: string;
} {
  const n = info.name.toLowerCase().replace(/[^a-z]/g, "");
  const style: Style = info.bold && info.italic ? "bolditalic" : info.bold ? "bold" : info.italic ? "italic" : "regular";
  const pick = (key: string) => {
    const fam = BUNDLED_FONTS.find((f) => f.key === key)!;
    return { key, style, reason: `${fam.label} matches ${fam.matches}` };
  };
  if (/calibri|carlito/.test(n)) return pick("carlito");
  if (/cambria|caladea/.test(n)) return pick("caladea");
  if (/georgia|gelasio/.test(n)) return pick("gelasio");
  if (/arimo|liberationsans|arial|helvetica/.test(n)) return pick("arimo");
  if (/tinos|liberationserif/.test(n)) return pick("tinos");
  if (/courier|mono|consol|menlo|cousine/.test(n) || info.monospace) return pick("cousine");
  if (/times|roman|serif|garamond|minion|book|palatino/.test(n) || info.serif) return pick("tinos");
  return pick("arimo");
}
