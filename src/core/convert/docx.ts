// A small, dependency-free .docx writer (WordprocessingML in a ZIP made by fflate).
import { strToU8, zipSync } from "fflate";

export interface DocxRun {
  text: string; // "\t" becomes a tab
  font?: string;
  size?: number; // points
  bold?: boolean;
  italic?: boolean;
  color?: string; // RRGGBB
}

export interface DocxParagraph {
  kind: "p";
  runs: DocxRun[];
  align?: "left" | "center" | "right" | "both";
  indentLeft?: number; // points
  indentFirst?: number; // points, negative for hanging
  spaceBefore?: number; // points
  spaceAfter?: number; // points
  lineAtLeast?: number; // points
  pageBreakBefore?: boolean;
  /** Pictures placed at an exact spot on the page, with text wrapping around them. */
  anchors?: DocxAnchor[];
}

export interface DocxAnchor {
  bytes: Uint8Array;
  ext: "png" | "jpeg";
  x: number; // from the page's left edge, points
  y: number; // from the page's top edge, points
  width: number;
  height: number;
}

export interface DocxImage {
  kind: "img";
  bytes: Uint8Array;
  ext: "png" | "jpeg";
  width: number; // points
  height: number; // points
  indentLeft?: number;
  spaceBefore?: number;
}

export interface DocxSection {
  width: number; // points
  height: number;
  margins: { top: number; right: number; bottom: number; left: number };
  blocks: (DocxParagraph | DocxImage)[];
}

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 doesn't allow.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const tw = (pt: number) => Math.round(pt * 20);
const EMU = 12700;

function runXml(r: DocxRun) {
  const p: string[] = [];
  if (r.font) p.push(`<w:rFonts w:ascii="${esc(r.font)}" w:hAnsi="${esc(r.font)}" w:cs="${esc(r.font)}" w:eastAsia="${esc(r.font)}"/>`);
  if (r.bold) p.push("<w:b/><w:bCs/>");
  if (r.italic) p.push("<w:i/><w:iCs/>");
  if (r.color && r.color !== "000000") p.push(`<w:color w:val="${r.color}"/>`);
  if (r.size) p.push(`<w:sz w:val="${Math.max(2, Math.round(r.size * 2))}"/><w:szCs w:val="${Math.max(2, Math.round(r.size * 2))}"/>`);
  const rPr = p.length ? `<w:rPr>${p.join("")}</w:rPr>` : "";
  const parts = r.text.split("\t");
  const body = parts.map((t, i) => (i ? "<w:tab/>" : "") + (t ? `<w:t xml:space="preserve">${esc(t)}</w:t>` : "")).join("");
  return `<w:r>${rPr}${body}</w:r>`;
}

function pPr(o: { align?: string; indentLeft?: number; indentFirst?: number; spaceBefore?: number; spaceAfter?: number; lineAtLeast?: number; pageBreakBefore?: boolean }, extra = "") {
  const p: string[] = [];
  if (o.pageBreakBefore) p.push("<w:pageBreakBefore/>");
  const sp = [`w:before="${tw(o.spaceBefore ?? 0)}"`, `w:after="${tw(o.spaceAfter ?? 0)}"`];
  if (o.lineAtLeast) sp.push(`w:line="${tw(o.lineAtLeast)}" w:lineRule="atLeast"`);
  p.push(`<w:spacing ${sp.join(" ")}/>`);
  if (o.indentLeft || o.indentFirst) {
    const first = o.indentFirst ?? 0;
    p.push(`<w:ind w:left="${tw(Math.max(0, o.indentLeft ?? 0))}"${first > 0 ? ` w:firstLine="${tw(first)}"` : first < 0 ? ` w:hanging="${tw(-first)}"` : ""}/>`);
  }
  if (o.align && o.align !== "left") p.push(`<w:jc w:val="${o.align}"/>`);
  return `<w:pPr>${p.join("")}${extra}</w:pPr>`;
}

function sectPr(s: DocxSection) {
  const m = s.margins;
  const orient = s.width > s.height ? ` w:orient="landscape"` : "";
  return `<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="${tw(s.width)}" w:h="${tw(s.height)}"${orient}/><w:pgMar w:top="${tw(m.top)}" w:right="${tw(m.right)}" w:bottom="${tw(m.bottom)}" w:left="${tw(m.left)}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

const graphic = (id: number, name: string, rid: string, cx: number, cy: number) =>
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;

export function buildDocx(sections: DocxSection[], meta: { title?: string } = {}): Uint8Array {
  const media: Record<string, Uint8Array> = {};
  const rels: string[] = [`<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`];
  let imgN = 0;
  const body: string[] = [];

  sections.forEach((s, si) => {
    const last = si === sections.length - 1;
    const blocks = s.blocks.length ? s.blocks : [{ kind: "p", runs: [] } as DocxParagraph];
    blocks.forEach((b, bi) => {
      // Every section but the last ends with a paragraph that carries its page settings.
      const closing = !last && bi === blocks.length - 1 ? sectPr(s) : "";
      if (b.kind === "p") {
        const anchors = (b.anchors ?? []).map((a) => {
          imgN++;
          const name = `image${imgN}.${a.ext === "jpeg" ? "jpg" : "png"}`;
          media[`word/media/${name}`] = a.bytes;
          const rid = `rIdImg${imgN}`;
          rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
          const cx = Math.round(a.width * EMU);
          const cy = Math.round(a.height * EMU);
          return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${imgN}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${Math.round(a.x * EMU)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${Math.round(a.y * EMU)}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="${imgN}" name="Picture ${imgN}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphic(imgN, name, rid, cx, cy)}</wp:anchor></w:drawing></w:r>`;
        });
        body.push(`<w:p>${pPr(b, closing)}${anchors.join("")}${b.runs.map(runXml).join("")}</w:p>`);
      } else {
        imgN++;
        const name = `image${imgN}.${b.ext === "jpeg" ? "jpg" : "png"}`;
        media[`word/media/${name}`] = b.bytes;
        const rid = `rIdImg${imgN}`;
        rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
        const cx = Math.round(b.width * EMU);
        const cy = Math.round(b.height * EMU);
        body.push(
          `<w:p>${pPr({ indentLeft: b.indentLeft, spaceBefore: b.spaceBefore }, closing)}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${imgN}" name="Picture ${imgN}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphic(imgN, name, rid, cx, cy)}</wp:inline></w:drawing></w:r></w:p>`,
        );
      }
    });
  });
  const finalSect = sectPr(sections[sections.length - 1] ?? { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 }, blocks: [] });

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join("")}${finalSect}</w:body></w:document>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`;

  const exts = new Set(Object.keys(media).map((m) => m.split(".").pop()));
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.has("png") ? '<Default Extension="png" ContentType="image/png"/>' : ""}${exts.has("jpg") ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : ""}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;

  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title ?? "")}</dc:title><dc:creator>Pick Docs</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;

  return zipSync({
    "[Content_Types].xml": strToU8(types),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    "docProps/core.xml": strToU8(core),
    "word/document.xml": strToU8(document),
    "word/styles.xml": strToU8(styles),
    "word/_rels/document.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`),
    ...media,
  });
}
