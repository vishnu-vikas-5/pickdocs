// Unicode text for new PDF content: picks a bundled open-source font for each
// part of the text, so ₹, Tamil and Hindi come out right, shaped by fontkit.
import "regenerator-runtime/runtime.js"; // fontkit's Indic shaper expects it
import fontkit from "@pdf-lib/fontkit";
import type { PDFDocument, PDFFont } from "pdf-lib";
import { emptyUnusedGlyphs } from "./edit/ttsubset";

export type Family = "sans" | "serif" | "mono";
export type FontLoader = (file: string) => Promise<Uint8Array>;

export const browserFontLoader: FontLoader = async (file) => {
  const res = await fetch(`/vendor/fonts/${file}`);
  if (!res.ok) throw new Error(`Couldn't load the font ${file}.`);
  return new Uint8Array(await res.arrayBuffer());
};

const LATIN: Record<Family, string> = { sans: "arimo", serif: "tinos", mono: "cousine" };
type Script = "latin" | "tamil" | "devanagari";

function scriptOf(cp: number): Script | null {
  if (cp >= 0x0b80 && cp <= 0x0bff) return "tamil";
  if ((cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff)) return "devanagari";
  // Joiners and combining marks stay with whatever came before them.
  if (cp === 0x200c || cp === 0x200d || (cp >= 0x0300 && cp <= 0x036f)) return null;
  return "latin";
}

interface FontkitFont {
  ascent: number;
  descent: number;
  unitsPerEm: number;
  hasGlyphForCodePoint(cp: number): boolean;
  layout(text: string): { glyphs: { id: number }[] };
}
interface Embedded {
  bytes: Uint8Array;
  file: string;
  pdf: PDFFont;
  check: FontkitFont;
  used: Set<number>;
}

const SHAPED = /^noto-sans-(tamil|devanagari)/;

export class MissingCharacters extends Error {
  constructor(public chars: string[]) {
    super(`These characters can't be shown with the bundled fonts: ${chars.join(" ")}`);
  }
}

export interface Run {
  text: string;
  font: PDFFont;
}

/** The fonts embedded in one PDF, shared by every FontSet that writes to it. */
export class FontLibrary {
  private embedded = new Map<string, Promise<Embedded>>();
  constructor(
    private doc: PDFDocument,
    private load: FontLoader,
  ) {
    doc.registerFontkit(fontkit);
  }

  get(file: string) {
    let p = this.embedded.get(file);
    if (!p) {
      // fontkit's own subsetter damages some fonts (Arimo comes out blank), so
      // embed the whole font and empty the unused glyphs ourselves in finish().
      p = this.load(file).then(async (raw) => {
        // fontkit reads a few bytes past an empty last glyph; when the glyph
        // table ends the file (Carlito, Cousine) that throws, so add padding.
        const bytes = new Uint8Array(raw.length + 16);
        bytes.set(raw);
        return {
          bytes,
          file,
          // pdf-lib's whole-font path breaks shaped scripts (Hindi half forms),
          // while its subsetter breaks some Latin fonts; use each where it works.
          pdf: await this.doc.embedFont(bytes, { subset: SHAPED.test(file) }),
          check: fontkit.create(bytes) as unknown as FontkitFont,
          used: new Set<number>([0]),
        };
      });
      this.embedded.set(file, p);
    }
    return p;
  }

  /** Shrinks each embedded font to the glyphs used. Call before doc.flush(). */
  async finish() {
    for (const p of this.embedded.values()) {
      const e = await p;
      const embedder = (e.pdf as unknown as { embedder?: { fontData?: Uint8Array } }).embedder;
      if (!SHAPED.test(e.file) && embedder && embedder.fontData) embedder.fontData = emptyUnusedGlyphs(e.bytes, e.used);
    }
  }
}

/** Splits text into runs that each use one embedded font. */
export class FontSet {
  readonly lib: FontLibrary;
  private latin: string;
  constructor(doc: PDFDocument, load: FontLoader, family: Family | { file: string } = "sans", private bold = false, lib?: FontLibrary) {
    this.lib = lib ?? new FontLibrary(doc, load);
    this.latin = typeof family === "string" ? `${LATIN[family]}-${bold ? "bold" : "regular"}.ttf` : family.file;
  }

  private file(script: Script) {
    const weight = this.bold ? "bold" : "regular";
    if (script === "tamil") return `noto-sans-tamil-${weight}.ttf`;
    if (script === "devanagari") return `noto-sans-devanagari-${weight}.ttf`;
    return this.latin;
  }

  private get(file: string) {
    return this.lib.get(file);
  }

  /** Ascent and descent of the Latin font, as fractions of the font size. */
  async metrics() {
    const f = (await this.get(this.latin)).check;
    return { ascent: f.ascent / f.unitsPerEm, descent: -f.descent / f.unitsPerEm };
  }

  async runs(text: string): Promise<Run[]> {
    const out: { text: string; file: string }[] = [];
    const missing = new Set<string>();
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      const s = scriptOf(cp);
      const last = out[out.length - 1];
      if (s === null && last) {
        last.text += ch;
        continue;
      }
      let file = this.file(s ?? "latin");
      if (s === "latin" || s === null) {
        if (!(await this.get(file)).check.hasGlyphForCodePoint(cp)) {
          // Try the other bundled fonts before giving up on a character.
          const alt = [this.file("tamil"), this.file("devanagari")];
          let found = false;
          for (const a of alt) {
            if ((await this.get(a)).check.hasGlyphForCodePoint(cp)) {
              file = a;
              found = true;
              break;
            }
          }
          if (!found && !/\s/.test(ch)) missing.add(ch);
        }
      }
      if (last && last.file === file) last.text += ch;
      else out.push({ text: ch, file });
    }
    if (missing.size) throw new MissingCharacters([...missing]);
    return Promise.all(
      out.map(async (r) => {
        const e = await this.get(r.file);
        for (const g of e.check.layout(r.text).glyphs) e.used.add(g.id);
        return { text: r.text, font: e.pdf };
      }),
    );
  }

  finish() {
    return this.lib.finish();
  }
}

export const widthOf = (runs: Run[], size: number) => runs.reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);
