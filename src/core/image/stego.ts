// Hides a short message in the lowest bit of each colour channel of a picture
// (steganography). Only fully opaque pixels are used, because browsers change
// the colour of see-through pixels when saving. With a password the message is
// encrypted first with AES-GCM, using a key derived by PBKDF2-SHA-256.
//
// Layout of the hidden bytes:
//   "PKD" | version (1) | flags (1) | payload length (uint32 BE) | payload
//   flags bit 0: encrypted. Plain payload: UTF-8 text + CRC-32 (4 bytes).
//   Encrypted payload: salt (16) | iv (12) | AES-GCM ciphertext and tag.

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

const MAGIC = [0x50, 0x4b, 0x44]; // "PKD"
const VERSION = 1;
const HEADER = 9;
const PBKDF2_ITERATIONS = 250_000;

export class StegoError extends Error {
  constructor(
    message: string,
    public code: "too-long" | "none" | "password" | "wrong-password" | "damaged",
  ) {
    super(message);
  }
}

/** Positions of the usable channel values (R, G, B of opaque pixels). */
function* slots(p: Pixels) {
  const d = p.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] !== 255) continue;
    yield i;
    yield i + 1;
    yield i + 2;
  }
}

function countSlots(p: Pixels) {
  let n = 0;
  for (let i = 3; i < p.data.length; i += 4) if (p.data[i] === 255) n += 3;
  return n;
}

/** How many bytes of payload fit (after the header). */
export function capacityBytes(p: Pixels): number {
  return Math.max(0, Math.floor(countSlots(p) / 8) - HEADER);
}

/** Bytes of payload a message needs, with or without a password. */
export function payloadSize(text: string, encrypted: boolean): number {
  const n = new TextEncoder().encode(text).length;
  return encrypted ? 16 + 12 + n + 16 : n + 4;
}

const CRC = (() => {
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
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deriveKey(password: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function makePayload(text: string, password?: string): Promise<{ payload: Uint8Array; flags: number }> {
  const bytes = new TextEncoder().encode(text);
  if (!password) {
    const out = new Uint8Array(bytes.length + 4);
    out.set(bytes);
    new DataView(out.buffer).setUint32(bytes.length, crc32(bytes));
    return { payload: out, flags: 0 };
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(28 + ct.length);
  out.set(salt, 0);
  out.set(iv, 16);
  out.set(ct, 28);
  return { payload: out, flags: 1 };
}

/** Returns a copy of the pixels with the message hidden in them. */
export async function hideText(p: Pixels, text: string, password?: string): Promise<Uint8ClampedArray> {
  const { payload, flags } = await makePayload(text, password || undefined);
  const cap = capacityBytes(p);
  if (payload.length > cap) throw new StegoError(`The message is too long for this picture: it needs ${payload.length} bytes and the picture holds ${cap}.`, "too-long");
  const msg = new Uint8Array(HEADER + payload.length);
  msg.set(MAGIC, 0);
  msg[3] = VERSION;
  msg[4] = flags;
  new DataView(msg.buffer).setUint32(5, payload.length);
  msg.set(payload, HEADER);

  const out = new Uint8ClampedArray(p.data);
  const it = slots(p);
  for (let i = 0; i < msg.length; i++) {
    for (let b = 7; b >= 0; b--) {
      const idx = it.next().value as number;
      out[idx] = (out[idx] & 0xfe) | ((msg[i] >> b) & 1);
    }
  }
  return out;
}

function readBytes(it: Generator<number>, d: Pixels["data"], n: number): Uint8Array | null {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) {
      const r = it.next();
      if (r.done) return null;
      v = (v << 1) | (d[r.value] & 1);
    }
    out[i] = v;
  }
  return out;
}

export interface HiddenInfo {
  encrypted: boolean;
  bytes: number;
}

/** Looks for a hidden message without decrypting it. */
export function inspect(p: Pixels): HiddenInfo | null {
  const head = readBytes(slots(p), p.data, HEADER);
  if (!head || head[0] !== MAGIC[0] || head[1] !== MAGIC[1] || head[2] !== MAGIC[2] || head[3] !== VERSION) return null;
  const len = new DataView(head.buffer).getUint32(5);
  if (len > capacityBytes(p)) return null;
  return { encrypted: (head[4] & 1) === 1, bytes: len };
}

/** Reads the hidden message; a password is needed when one was used to hide it. */
export async function revealText(p: Pixels, password?: string): Promise<string> {
  const it = slots(p);
  const head = readBytes(it, p.data, HEADER);
  if (!head || head[0] !== MAGIC[0] || head[1] !== MAGIC[1] || head[2] !== MAGIC[2]) throw new StegoError("No hidden message was found in this picture.", "none");
  if (head[3] !== VERSION) throw new StegoError("This picture holds a message in a format this version can't read.", "damaged");
  const len = new DataView(head.buffer).getUint32(5);
  if (len > capacityBytes(p)) throw new StegoError("No hidden message was found in this picture.", "none");
  const payload = readBytes(it, p.data, len);
  if (!payload) throw new StegoError("The hidden message is cut off. The picture may have been resized or recompressed.", "damaged");
  if (head[4] & 1) {
    if (!password) throw new StegoError("This message is locked with a password.", "password");
    if (payload.length < 28 + 16) throw new StegoError("The hidden message is damaged.", "damaged");
    const key = await deriveKey(password, payload.subarray(0, 16));
    try {
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: payload.subarray(16, 28) as BufferSource }, key, payload.subarray(28) as BufferSource);
      return new TextDecoder().decode(pt);
    } catch {
      throw new StegoError("That password doesn't open this message, or the picture was changed after the message was hidden.", "wrong-password");
    }
  }
  const text = payload.subarray(0, len - 4);
  const crc = new DataView(payload.buffer, payload.byteOffset).getUint32(len - 4);
  if (crc32(text) !== crc) throw new StegoError("The hidden message is damaged. The picture may have been edited or recompressed.", "damaged");
  return new TextDecoder("utf-8", { fatal: false }).decode(text);
}
