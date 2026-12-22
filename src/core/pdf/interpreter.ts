// Walks a page's content streams with a PDF graphics/text state machine and
// records every text-showing operator with its exact position, font and colour,
// plus image placements. Nothing is rendered here: this is the map the editor
// uses to find, show and rewrite text without touching anything else.
import { PDFArray, PDFContext, PDFDict, PDFName, PDFNumber, PDFPage, PDFRef, PDFStream } from "pdf-lib";
import { parseContent, type Op, type Operand } from "./lexer";
import { apply, IDENTITY, mul, type Mat } from "./matrix";
import { loadFont, type Glyph, type PdfFont } from "./fonts";
import { concatBytes, getDict, getName, N, nums, resolve, streamBytes } from "./objects";

export interface ContentSegment {
  ref?: PDFRef;
  start: number;
  end: number;
}

export interface TextState {
  font?: PdfFont;
  fontRes?: string;
  size: number;
  Tc: number;
  Tw: number;
  Th: number;
  TL: number;
  Ts: number;
  Tr: number;
}

export interface PlacedGlyph extends Glyph {
  /** Start and end along the baseline, in text-space units (Tm units). */
  x0: number;
  x1: number;
  /** Kerning adjustment (TJ number) that preceded this glyph. */
  kernBefore: number;
}

export interface TextRun {
  id: string;
  opIndex: number;
  op: string;
  start: number;
  end: number;
  inForm: boolean;
  btIndex: number;
  text: string;
  glyphs: PlacedGlyph[];
  state: TextState;
  fill: [number, number, number];
  /** Text matrix when the operator starts (after T* for ' and "). */
  tm: Mat;
  /** Text line matrix at the operator. */
  tlm: Mat;
  ctm: Mat;
  /** Advance of the whole operator in text space. */
  advance: number;
  /** Offset of the operator's start from the line matrix origin, in text space. */
  offsetFromLine: number;
  /** User-space quad: [x0,y0, x1,y1, x2,y2, x3,y3] (bottom-left, bottom-right, top-right, top-left). */
  quad: number[];
  editable: boolean;
  reason?: string;
}

export interface ImagePlacement {
  opIndex: number;
  name: string;
  inline: boolean;
  ctm: Mat;
  quad: number[];
  inForm: boolean;
}

export interface PageAnalysis {
  content: Uint8Array;
  segments: ContentSegment[];
  ops: Op[];
  runs: TextRun[];
  images: ImagePlacement[];
  /** Fonts in the order Tf operators are executed (pdf.js setFont order). */
  tfSequence: (PdfFont | undefined)[];
  textOps: number;
}

function cmyk2rgb(c: number, m: number, y: number, k: number): [number, number, number] {
  return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
}

interface GState {
  ctm: Mat;
  fill: [number, number, number];
  fillSpaceN: number;
  ts: TextState;
}

const numArgs = (args: Operand[]) => args.map((a) => (a.t === "num" ? a.v : 0));

export function pageContent(ctx: PDFContext, page: PDFPage): { content: Uint8Array; segments: ContentSegment[] } {
  const contents = page.node.get(N("Contents"));
  const parts: { ref?: PDFRef; bytes: Uint8Array }[] = [];
  const resolved = resolve(ctx, contents);
  if (resolved instanceof PDFArray) {
    for (let i = 0; i < resolved.size(); i++) {
      const item = resolved.get(i);
      const b = streamBytes(ctx, item);
      if (b) parts.push({ ref: item instanceof PDFRef ? item : undefined, bytes: b });
    }
  } else if (resolved instanceof PDFStream) {
    const b = streamBytes(ctx, contents);
    if (b) parts.push({ ref: contents instanceof PDFRef ? contents : undefined, bytes: b });
  }
  const sep = Uint8Array.of(0x0a);
  const segments: ContentSegment[] = [];
  let o = 0;
  for (const p of parts) {
    segments.push({ ref: p.ref, start: o, end: o + p.bytes.length });
    o += p.bytes.length + 1;
  }
  return { content: concatBytes(parts.map((p) => p.bytes), sep), segments };
}

export function analyzeContent(
  ctx: PDFContext,
  content: Uint8Array,
  resources: PDFDict | undefined,
  segments: ContentSegment[],
  opts: { recordFormRuns?: boolean } = {},
): PageAnalysis {
  const ops = parseContent(content);
  const runs: TextRun[] = [];
  const images: ImagePlacement[] = [];
  const tfSequence: (PdfFont | undefined)[] = [];
  let textOps = 0;

  const segmentOf = (start: number, end: number) => segments.findIndex((s) => start >= s.start && end <= s.end);

  const walk = (list: Op[], res: PDFDict | undefined, initial: GState, inForm: boolean, depth: number) => {
    let gs: GState = { ...initial, ts: { ...initial.ts } };
    const stack: GState[] = [];
    let tm: Mat = IDENTITY;
    let tlm: Mat = IDENTITY;
    let inText = false;
    let btIndex = -1;
    let lineOffset = 0; // advance since the line matrix was set
    const fonts = getDict(ctx, res, "Font");
    const xobjs = getDict(ctx, res, "XObject");
    const extg = getDict(ctx, res, "ExtGState");

    const setLine = (m: Mat) => {
      tlm = m;
      tm = m;
      lineOffset = 0;
    };

    const show = (opIndex: number, op: Op, elements: Operand[]) => {
      textOps++;
      const ts = gs.ts;
      const font = ts.font;
      const startTm = tm;
      const startOffset = lineOffset;
      const glyphs: PlacedGlyph[] = [];
      let x = 0;
      let kern = 0;
      for (const el of elements) {
        if (el.t === "num") {
          const dx = (-el.v / 1000) * ts.size * ts.Th;
          x += dx;
          kern += el.v;
          continue;
        }
        if (el.t !== "str" || !font) continue;
        for (const g of font.decode(el.v)) {
          const adv = (g.width * ts.size + ts.Tc + (g.wordSpace ? ts.Tw : 0)) * ts.Th;
          glyphs.push({ ...g, x0: x, x1: x + adv, kernBefore: kern });
          kern = 0;
          x += adv;
          font.usedCodes.add(g.code);
        }
      }
      const advance = x;
      // Advance the text matrix: Tm = translate(advance, 0) × Tm
      tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + advance * tm[0], tm[5] + advance * tm[1]];
      lineOffset += advance;

      if (inForm && !opts.recordFormRuns) return;
      const m = mul(startTm, gs.ctm);
      const asc = (font?.ascent ?? 0.8) * ts.size + ts.Ts;
      const desc = (font?.descent ?? -0.2) * ts.size + ts.Ts;
      const left = Math.min(0, advance), right = Math.max(0, advance);
      const quad = [
        ...apply(m, left, desc),
        ...apply(m, right, desc),
        ...apply(m, right, asc),
        ...apply(m, left, asc),
      ];
      let reason: string | undefined;
      if (inForm) reason = "This text is inside a reusable graphic (form XObject) and is not edited in place.";
      else if (!font) reason = "The text's font could not be read.";
      else if (font.notEditable) reason = `Its font ${font.notEditable}.`;
      else if (ts.size === 0) reason = "The text has a zero font size.";
      else if (segmentOf(op.start, op.end) < 0) reason = "The text operator is split across content streams.";
      else if (ts.Tr === 7 || ts.Tr === 3) reason = "This text is invisible (for example an OCR layer).";
      runs.push({
        id: `${opIndex}`,
        opIndex,
        op: op.op,
        start: op.start,
        end: op.end,
        inForm,
        btIndex,
        text: glyphs.map((g) => g.unicode).join(""),
        glyphs,
        state: { ...ts },
        fill: gs.fill,
        tm: startTm,
        tlm,
        ctm: gs.ctm,
        advance,
        offsetFromLine: startOffset,
        quad,
        editable: !reason,
        reason,
      });
    };

    list.forEach((op, opIndex) => {
      const a = op.args;
      switch (op.op) {
        case "q":
          stack.push({ ...gs, ts: { ...gs.ts } });
          break;
        case "Q":
          if (stack.length) gs = stack.pop()!;
          break;
        case "cm": {
          const m = numArgs(a) as Mat;
          if (m.length === 6) gs = { ...gs, ctm: mul(m, gs.ctm) };
          break;
        }
        case "g":
          gs = { ...gs, fill: [a[0]?.t === "num" ? a[0].v : 0, a[0]?.t === "num" ? a[0].v : 0, a[0]?.t === "num" ? a[0].v : 0], fillSpaceN: 1 };
          break;
        case "rg": {
          const [r, g, b] = numArgs(a);
          gs = { ...gs, fill: [r, g, b], fillSpaceN: 3 };
          break;
        }
        case "k": {
          const [c, m, y, k] = numArgs(a);
          gs = { ...gs, fill: cmyk2rgb(c, m, y, k), fillSpaceN: 4 };
          break;
        }
        case "cs": {
          const name = a[0]?.t === "name" ? a[0].v : "";
          let n = name === "DeviceRGB" ? 3 : name === "DeviceCMYK" ? 4 : name === "DeviceGray" ? 1 : 0;
          if (!n) {
            const csd = getDict(ctx, res, "ColorSpace");
            const cs = csd ? resolve(ctx, csd.get(N(name))) : undefined;
            if (cs instanceof PDFArray) {
              const kind = resolve(ctx, cs.get(0));
              if (kind instanceof PDFName && kind.decodeText() === "ICCBased") {
                const s = resolve(ctx, cs.get(1));
                const nn = s instanceof PDFStream ? s.dict.get(N("N")) : undefined;
                n = nn instanceof PDFNumber ? nn.asNumber() : 0;
              }
            }
          }
          gs = { ...gs, fill: [0, 0, 0], fillSpaceN: n };
          break;
        }
        case "sc":
        case "scn": {
          const v = a.filter((x) => x.t === "num").map((x) => (x as { v: number }).v);
          if (gs.fillSpaceN === 1 && v.length >= 1) gs = { ...gs, fill: [v[0], v[0], v[0]] };
          else if (gs.fillSpaceN === 3 && v.length >= 3) gs = { ...gs, fill: [v[0], v[1], v[2]] };
          else if (gs.fillSpaceN === 4 && v.length >= 4) gs = { ...gs, fill: cmyk2rgb(v[0], v[1], v[2], v[3]) };
          break;
        }
        case "gs": {
          const name = a[0]?.t === "name" ? a[0].v : "";
          const d = extg ? (resolve(ctx, extg.get(N(name))) as PDFDict | undefined) : undefined;
          const fontArr = d instanceof PDFDict ? resolve(ctx, d.get(N("Font"))) : undefined;
          if (fontArr instanceof PDFArray) {
            const f = loadFont(ctx, fontArr.get(0));
            const sz = resolve(ctx, fontArr.get(1));
            gs = { ...gs, ts: { ...gs.ts, font: f, fontRes: undefined, size: sz instanceof PDFNumber ? sz.asNumber() : gs.ts.size } };
          }
          break;
        }
        case "BT":
          inText = true;
          btIndex = opIndex;
          setLine(IDENTITY);
          break;
        case "ET":
          inText = false;
          break;
        case "Tf": {
          const name = a[0]?.t === "name" ? a[0].v : "";
          const size = a[1]?.t === "num" ? a[1].v : gs.ts.size;
          const f = fonts ? loadFont(ctx, fonts.get(N(name))) : undefined;
          tfSequence.push(f);
          gs = { ...gs, ts: { ...gs.ts, font: f, fontRes: name, size } };
          break;
        }
        case "Tc":
          gs = { ...gs, ts: { ...gs.ts, Tc: a[0]?.t === "num" ? a[0].v : 0 } };
          break;
        case "Tw":
          gs = { ...gs, ts: { ...gs.ts, Tw: a[0]?.t === "num" ? a[0].v : 0 } };
          break;
        case "Tz":
          gs = { ...gs, ts: { ...gs.ts, Th: (a[0]?.t === "num" ? a[0].v : 100) / 100 } };
          break;
        case "TL":
          gs = { ...gs, ts: { ...gs.ts, TL: a[0]?.t === "num" ? a[0].v : 0 } };
          break;
        case "Ts":
          gs = { ...gs, ts: { ...gs.ts, Ts: a[0]?.t === "num" ? a[0].v : 0 } };
          break;
        case "Tr":
          gs = { ...gs, ts: { ...gs.ts, Tr: a[0]?.t === "num" ? a[0].v : 0 } };
          break;
        case "Td": {
          const [tx, ty] = numArgs(a);
          setLine(mul([1, 0, 0, 1, tx, ty], tlm));
          break;
        }
        case "TD": {
          const [tx, ty] = numArgs(a);
          gs = { ...gs, ts: { ...gs.ts, TL: -ty } };
          setLine(mul([1, 0, 0, 1, tx, ty], tlm));
          break;
        }
        case "Tm": {
          const m = numArgs(a) as Mat;
          if (m.length === 6) setLine(m);
          break;
        }
        case "T*":
          setLine(mul([1, 0, 0, 1, 0, -gs.ts.TL], tlm));
          break;
        case "Tj":
          if (inText && a[0]) show(opIndex, op, [a[0]]);
          break;
        case "TJ":
          if (inText && a[0]?.t === "arr") show(opIndex, op, a[0].v);
          break;
        case "'":
          if (inText) {
            setLine(mul([1, 0, 0, 1, 0, -gs.ts.TL], tlm));
            if (a[0]) show(opIndex, op, [a[0]]);
          }
          break;
        case '"':
          if (inText) {
            gs = { ...gs, ts: { ...gs.ts, Tw: a[0]?.t === "num" ? a[0].v : 0, Tc: a[1]?.t === "num" ? a[1].v : 0 } };
            setLine(mul([1, 0, 0, 1, 0, -gs.ts.TL], tlm));
            if (a[2]) show(opIndex, op, [a[2]]);
          }
          break;
        case "BI":
          images.push({ opIndex, name: "", inline: true, ctm: gs.ctm, quad: unitQuad(gs.ctm), inForm });
          break;
        case "Do": {
          const name = a[0]?.t === "name" ? a[0].v : "";
          const xo = xobjs ? resolve(ctx, xobjs.get(N(name))) : undefined;
          if (!(xo instanceof PDFStream)) break;
          const sub = getName(ctx, xo.dict, "Subtype");
          if (sub === "Image") images.push({ opIndex, name, inline: false, ctm: gs.ctm, quad: unitQuad(gs.ctm), inForm });
          else if (sub === "Form" && depth < 8) {
            const bytes = streamBytes(ctx, xo);
            if (!bytes) break;
            const fm = nums(ctx, resolve(ctx, xo.dict.get(N("Matrix"))) as PDFArray | undefined);
            const formRes = getDict(ctx, xo.dict, "Resources") ?? res;
            const ctm = fm.length === 6 ? mul(fm as Mat, gs.ctm) : gs.ctm;
            walk(parseContent(bytes), formRes, { ...gs, ctm }, true, depth + 1);
          }
          break;
        }
      }
    });
  };

  walk(
    ops,
    resources,
    { ctm: IDENTITY, fill: [0, 0, 0], fillSpaceN: 1, ts: { size: 0, Tc: 0, Tw: 0, Th: 1, TL: 0, Ts: 0, Tr: 0 } },
    false,
    0,
  );
  return { content, segments, ops, runs, images, tfSequence, textOps };
}

function unitQuad(ctm: Mat): number[] {
  return [...apply(ctm, 0, 0), ...apply(ctm, 1, 0), ...apply(ctm, 1, 1), ...apply(ctm, 0, 1)];
}

export function pageResources(ctx: PDFContext, page: PDFPage): PDFDict | undefined {
  // Resources may be inherited from an ancestor Pages node.
  let node: PDFDict | undefined = page.node;
  for (let i = 0; node && i < 32; i++) {
    const r = getDict(ctx, node, "Resources");
    if (r) return r;
    node = getDict(ctx, node, "Parent");
  }
  return undefined;
}

export function analyzePage(ctx: PDFContext, page: PDFPage, opts?: { recordFormRuns?: boolean }): PageAnalysis {
  const { content, segments } = pageContent(ctx, page);
  return analyzeContent(ctx, content, pageResources(ctx, page), segments, opts);
}
