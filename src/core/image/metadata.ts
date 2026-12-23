// Image metadata editing for JPEG and PNG, done by rewriting only the metadata
// segments/chunks. Pixel data is copied as-is, so editing or removing metadata
// never re-compresses the image.
import piexif, { type ExifObj } from "piexifjs";

const toBinary = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const fromBinary = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
};

export type ImageKind = "jpeg" | "png" | "webp" | "other";

export function kindOf(b: Uint8Array): ImageKind {
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "webp";
  return "other";
}

// ---- JPEG --------------------------------------------------------------------

interface Segment {
  marker: number;
  start: number;
  end: number;
}

function jpegSegments(b: Uint8Array): { segments: Segment[]; dataStart: number } {
  const segments: Segment[] = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) break;
    const marker = b[i + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    segments.push({ marker, start: i, end: i + 2 + len });
    if (marker === 0xda) return { segments, dataStart: i };
    i += 2 + len;
  }
  return { segments, dataStart: i };
}

const ascii = (b: Uint8Array, s: number, n: number) => String.fromCharCode(...b.subarray(s, s + n));

function isIcc(b: Uint8Array, seg: Segment) {
  return seg.marker === 0xe2 && ascii(b, seg.start + 4, 11) === "ICC_PROFILE";
}

/** Removes all metadata except the colour profile and the orientation, so the photo still looks the same. */
export function stripJpeg(b: Uint8Array): Uint8Array {
  let orientation: number | undefined;
  try {
    const ex = piexif.load(toBinary(b));
    orientation = ex["0th"]?.[piexif.ImageIFD.Orientation] as number | undefined;
  } catch {
    /* no EXIF */
  }
  const { segments } = jpegSegments(b);
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  for (const seg of segments) {
    const keep = seg.marker === 0xda || !((seg.marker >= 0xe1 && seg.marker <= 0xef) || seg.marker === 0xfe) || isIcc(b, seg);
    if (seg.marker === 0xda) {
      parts.push(b.subarray(seg.start));
      break;
    }
    if (keep) parts.push(b.subarray(seg.start, seg.end));
  }
  let out = concat(parts);
  if (orientation && orientation !== 1) {
    const exif = piexif.dump({ "0th": { [piexif.ImageIFD.Orientation]: orientation } });
    out = fromBinary(piexif.insert(exif, toBinary(out)));
  }
  return out;
}

export interface ExifEdits {
  dateTaken?: string; // "YYYY:MM:DD HH:MM:SS"
  artist?: string;
  copyright?: string;
  description?: string;
  removeGps?: boolean;
}

const XMP_HEADER = "http://ns.adobe.com/xap/1.0/";

/** True if the JPEG has an XMP packet (which can repeat GPS and other details). */
export function jpegHasXmp(b: Uint8Array): boolean {
  return jpegSegments(b).segments.some((s) => s.marker === 0xe1 && ascii(b, s.start + 4, XMP_HEADER.length) === XMP_HEADER);
}

/** Removes XMP packets from a JPEG, leaving everything else as it is. */
export function removeJpegXmp(b: Uint8Array): Uint8Array {
  const { segments } = jpegSegments(b);
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  for (const seg of segments) {
    if (seg.marker === 0xda) {
      parts.push(b.subarray(seg.start));
      break;
    }
    const xmp = seg.marker === 0xe1 && (ascii(b, seg.start + 4, XMP_HEADER.length) === XMP_HEADER || ascii(b, seg.start + 4, 34) === "http://ns.adobe.com/xmp/extension/");
    if (!xmp) parts.push(b.subarray(seg.start, seg.end));
  }
  return concat(parts);
}

/** Changes EXIF fields of a JPEG, leaving the image data untouched. */
export function editJpegExif(b: Uint8Array, edits: ExifEdits): Uint8Array {
  const bin = toBinary(b);
  let ex: ExifObj;
  try {
    ex = piexif.load(bin);
  } catch {
    ex = {};
  }
  ex["0th"] ??= {};
  ex.Exif ??= {};
  if (edits.removeGps) {
    delete ex.GPS;
    delete ex["0th"][piexif.ImageIFD.GPSTag];
  }
  if (edits.dateTaken !== undefined) {
    ex.Exif[piexif.ExifIFD.DateTimeOriginal] = edits.dateTaken;
    ex.Exif[piexif.ExifIFD.DateTimeDigitized] = edits.dateTaken;
    ex["0th"][piexif.ImageIFD.DateTime] = edits.dateTaken;
  }
  if (edits.artist !== undefined) ex["0th"][piexif.ImageIFD.Artist] = edits.artist;
  if (edits.copyright !== undefined) ex["0th"][piexif.ImageIFD.Copyright] = edits.copyright;
  if (edits.description !== undefined) ex["0th"][piexif.ImageIFD.ImageDescription] = edits.description;
  // Thumbnails can carry the old picture; drop them when editing.
  delete ex["1st"];
  ex.thumbnail = null;
  return fromBinary(piexif.insert(piexif.dump(ex), bin));
}

/** Reads the raw EXIF of a JPEG (used to carry metadata over after a resize). */
export function jpegExif(b: Uint8Array): string | null {
  try {
    const ex = piexif.load(toBinary(b));
    if (!ex["0th"] && !ex.Exif && !ex.GPS) return null;
    delete ex["1st"];
    ex.thumbnail = null;
    return piexif.dump(ex);
  } catch {
    return null;
  }
}

export function insertJpegExif(b: Uint8Array, exif: string): Uint8Array {
  return fromBinary(piexif.insert(exif, toBinary(b)));
}

// ---- PNG -----------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface PngChunk {
  type: string;
  data: Uint8Array;
}

export function pngChunks(b: Uint8Array): PngChunk[] {
  const chunks: PngChunk[] = [];
  let i = 8;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (i + 8 <= b.length) {
    const len = v.getUint32(i);
    const type = ascii(b, i + 4, 4);
    chunks.push({ type, data: b.subarray(i + 8, i + 8 + len) });
    i += 12 + len;
    if (type === "IEND") break;
  }
  return chunks;
}

export function writePng(chunks: PngChunk[]): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)];
  for (const c of chunks) {
    const head = new Uint8Array(8);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, c.data.length);
    for (let k = 0; k < 4; k++) head[4 + k] = c.type.charCodeAt(k);
    const crcIn = concat([head.subarray(4), c.data]);
    const crc = new Uint8Array(4);
    new DataView(crc.buffer).setUint32(0, crc32(crcIn));
    parts.push(head, c.data, crc);
  }
  return concat(parts);
}

const METADATA_CHUNKS = new Set(["tEXt", "iTXt", "zTXt", "eXIf", "tIME"]);

export function stripPng(b: Uint8Array): Uint8Array {
  return writePng(pngChunks(b).filter((c) => !METADATA_CHUNKS.has(c.type)));
}

/** Reads tEXt and (uncompressed) iTXt keywords. */
export function pngText(b: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const dec = new TextDecoder("latin1");
  const utf8 = new TextDecoder();
  for (const c of pngChunks(b)) {
    if (c.type === "tEXt") {
      const z = c.data.indexOf(0);
      if (z > 0) out[dec.decode(c.data.subarray(0, z))] = dec.decode(c.data.subarray(z + 1));
    } else if (c.type === "iTXt") {
      const z = c.data.indexOf(0);
      if (z <= 0 || c.data[z + 1] !== 0) continue; // compressed iTXt: skipped
      let p = z + 3;
      p = c.data.indexOf(0, p) + 1; // language tag
      p = c.data.indexOf(0, p) + 1; // translated keyword
      out[dec.decode(c.data.subarray(0, z))] = utf8.decode(c.data.subarray(p));
    }
  }
  return out;
}

/** Sets or removes text keywords (stored as UTF-8 iTXt), keeping image data untouched. */
export function setPngText(b: Uint8Array, values: Record<string, string | null>, opts: { removeExif?: boolean } = {}): Uint8Array {
  const enc = new TextEncoder();
  const chunks = pngChunks(b).filter((c) => {
    if (opts.removeExif && c.type === "eXIf") return false;
    if (c.type !== "tEXt" && c.type !== "iTXt" && c.type !== "zTXt") return true;
    const z = c.data.indexOf(0);
    const key = new TextDecoder("latin1").decode(c.data.subarray(0, z));
    return !(key in values);
  });
  const added: PngChunk[] = [];
  for (const [key, val] of Object.entries(values)) {
    if (val === null || val === "") continue;
    added.push({ type: "iTXt", data: concat([enc.encode(key), Uint8Array.of(0, 0, 0, 0, 0), enc.encode(val)]) });
  }
  const iend = chunks.findIndex((c) => c.type === "IEND");
  chunks.splice(iend < 0 ? chunks.length : iend, 0, ...added);
  return writePng(chunks);
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * Prepares EXIF taken from a JPEG for re-insertion after the picture was decoded
 * and encoded again (resize): browsers already applied the rotation, so the
 * orientation flag goes back to 1, and the stored pixel size is updated.
 */
export function exifForReencode(exif: string, width: number, height: number): string {
  try {
    const ex = piexif.load(exif) as ExifObj;
    ex["0th"] ??= {};
    ex.Exif ??= {};
    ex["0th"][piexif.ImageIFD.Orientation] = 1;
    ex.Exif[piexif.ExifIFD.PixelXDimension] = width;
    ex.Exif[piexif.ExifIFD.PixelYDimension] = height;
    delete ex["1st"];
    ex.thumbnail = null;
    return piexif.dump(ex);
  } catch {
    return exif;
  }
}
