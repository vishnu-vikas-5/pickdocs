// A minimal, conservative TrueType subsetter: keeps every table and glyph slot,
// but empties the outlines of glyphs that are not needed. Glyph ids, metrics,
// hinting and cmap stay exactly as they were, so the font behaves like the
// original for the kept glyphs while the file shrinks a lot once compressed.

function u32(b: DataView, o: number) {
  return b.getUint32(o);
}

function tag(b: DataView, o: number) {
  return String.fromCharCode(b.getUint8(o), b.getUint8(o + 1), b.getUint8(o + 2), b.getUint8(o + 3));
}

function checksum(bytes: Uint8Array): number {
  const padded = new Uint8Array((bytes.length + 3) & ~3);
  padded.set(bytes);
  const v = new DataView(padded.buffer);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + v.getUint32(i)) >>> 0;
  return sum;
}

/** Returns a copy of a TrueType font where only `keep` glyphs (and their components) have outlines. */
export function emptyUnusedGlyphs(font: Uint8Array, keep: Iterable<number>): Uint8Array {
  const b = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const numTables = b.getUint16(4);
  const tables = new Map<string, Uint8Array>();
  const order: string[] = [];
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const t = tag(b, rec);
    const off = u32(b, rec + 8), len = u32(b, rec + 12);
    tables.set(t, font.slice(off, off + len));
    order.push(t);
  }
  const head = tables.get("head"), loca = tables.get("loca"), glyf = tables.get("glyf"), maxp = tables.get("maxp");
  if (!head || !loca || !glyf || !maxp) return font; // not a TrueType-outline font: keep as is
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const longLoca = hv.getInt16(50) === 1;
  const numGlyphs = new DataView(maxp.buffer, maxp.byteOffset).getUint16(4);
  const lv = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const offs = (g: number) => (longLoca ? lv.getUint32(g * 4) : lv.getUint16(g * 2) * 2);
  const gv = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength);

  const keepSet = new Set<number>([0]);
  const queue = [...keep];
  while (queue.length) {
    const g = queue.pop()!;
    if (g < 0 || g >= numGlyphs || keepSet.has(g)) continue;
    keepSet.add(g);
    const start = offs(g), end = offs(g + 1);
    if (end - start < 10) continue;
    if (gv.getInt16(start) >= 0) continue; // simple glyph
    // Composite glyph: queue its components.
    let p = start + 10;
    for (let guard = 0; guard < 64 && p + 4 <= end; guard++) {
      const flags = gv.getUint16(p);
      queue.push(gv.getUint16(p + 2));
      p += 4 + (flags & 1 ? 4 : 2);
      if (flags & 8) p += 2;
      else if (flags & 0x40) p += 4;
      else if (flags & 0x80) p += 8;
      if (!(flags & 0x20)) break;
    }
  }
  // Rebuild glyf and a long-format loca.
  const parts: Uint8Array[] = [];
  const newLoca = new Uint8Array((numGlyphs + 1) * 4);
  const nl = new DataView(newLoca.buffer);
  let pos = 0;
  for (let g = 0; g < numGlyphs; g++) {
    nl.setUint32(g * 4, pos);
    if (keepSet.has(g)) {
      const data = glyf.subarray(offs(g), offs(g + 1));
      const padded = new Uint8Array((data.length + 3) & ~3);
      padded.set(data);
      parts.push(padded);
      pos += padded.length;
    }
  }
  nl.setUint32(numGlyphs * 4, pos);
  const newGlyf = new Uint8Array(pos);
  let o = 0;
  for (const p of parts) {
    newGlyf.set(p, o);
    o += p.length;
  }
  const newHead = head.slice();
  const nh = new DataView(newHead.buffer);
  nh.setInt16(50, 1);
  nh.setUint32(8, 0);
  tables.set("glyf", newGlyf);
  tables.set("loca", newLoca);
  tables.set("head", newHead);

  // Write the font back out with a fresh table directory and checksums.
  const sorted = [...order].sort();
  let size = 12 + 16 * numTables;
  for (const t of sorted) size += (tables.get(t)!.length + 3) & ~3;
  const out = new Uint8Array(size);
  const ov = new DataView(out.buffer);
  out.set(font.subarray(0, 12), 0);
  let dataOff = 12 + 16 * numTables;
  let headOff = 0;
  sorted.forEach((t, i) => {
    const data = tables.get(t)!;
    const rec = 12 + i * 16;
    for (let k = 0; k < 4; k++) ov.setUint8(rec + k, t.charCodeAt(k));
    ov.setUint32(rec + 4, checksum(data));
    ov.setUint32(rec + 8, dataOff);
    ov.setUint32(rec + 12, data.length);
    out.set(data, dataOff);
    if (t === "head") headOff = dataOff;
    dataOff += (data.length + 3) & ~3;
  });
  ov.setUint32(headOff + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}
