import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import exifr from "exifr";
import piexif from "piexifjs";
import { editJpegExif, kindOf, pngText, setPngText, stripJpeg, stripPng } from "@/core/image/metadata";
import { applyAdjustments, autoEnhance, cleanDocument, NO_ADJUSTMENTS, warpQuad, type Img } from "@/core/image/pixels";

const bin = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join("");
const unbin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function jpegWithGps(): Uint8Array {
  const c = createCanvas(64, 48);
  const g = c.getContext("2d");
  g.fillStyle = "#3a7";
  g.fillRect(0, 0, 64, 48);
  const jpeg = new Uint8Array(c.toBuffer("image/jpeg", 90));
  const exif = piexif.dump({
    "0th": { [piexif.ImageIFD.Make]: "TestCam", [piexif.ImageIFD.Orientation]: 6, [piexif.ImageIFD.Artist]: "Asha" },
    Exif: { [piexif.ExifIFD.DateTimeOriginal]: "2024:05:01 10:00:00" },
    GPS: { [piexif.GPSIFD.GPSLatitudeRef]: "N", [piexif.GPSIFD.GPSLatitude]: [[11, 1], [0, 1], [0, 1]], [piexif.GPSIFD.GPSLongitudeRef]: "E", [piexif.GPSIFD.GPSLongitude]: [[76, 1], [57, 1], [0, 1]] },
  });
  return unbin(piexif.insert(exif, bin(jpeg)));
}

const scanData = (b: Uint8Array) => {
  // bytes from the SOS marker on: the compressed image itself
  for (let i = 2; i < b.length - 1; i++) if (b[i] === 0xff && b[i + 1] === 0xda) return Buffer.from(b.subarray(i)).toString("hex");
  return "";
};

describe("Image metadata", () => {
  it("detects GPS, removes it, and keeps the image data byte for byte", async () => {
    const jpeg = jpegWithGps();
    expect(kindOf(jpeg)).toBe("jpeg");
    const gps = await exifr.gps(jpeg);
    expect(gps?.latitude).toBeCloseTo(11, 3);
    const out = editJpegExif(jpeg, { removeGps: true });
    expect(await exifr.gps(out)).toBeFalsy();
    const meta = await exifr.parse(out);
    expect(meta.Make).toBe("TestCam");
    expect(scanData(out)).toBe(scanData(jpeg));
  });

  it("edits date and artist", async () => {
    const out = editJpegExif(jpegWithGps(), { dateTaken: "2020:01:02 03:04:05", artist: "Pick Docs" });
    const meta = await exifr.parse(out);
    expect(meta.Artist).toBe("Pick Docs");
    expect(meta.DateTimeOriginal.getFullYear()).toBe(2020);
  });

  it("privacy clean removes everything except orientation, pixels untouched", async () => {
    const jpeg = jpegWithGps();
    const out = stripJpeg(jpeg);
    const meta = (await exifr.parse(out, { tiff: true, exif: true, gps: true, iptc: true, xmp: true })) ?? {};
    expect(meta.Make).toBeUndefined();
    expect(meta.latitude).toBeUndefined();
    expect(meta.Orientation === 6 || meta.Orientation === "Rotate 90 CW").toBe(true);
    expect(scanData(out)).toBe(scanData(jpeg));
  });

  it("PNG text keywords can be set and stripped", () => {
    const png = new Uint8Array(createCanvas(10, 10).toBuffer("image/png"));
    const withText = setPngText(png, { Title: "Holiday", Author: "Asha ✓" });
    expect(pngText(withText)).toMatchObject({ Title: "Holiday", Author: "Asha ✓" });
    expect(pngText(stripPng(withText))).toEqual({});
  });
});

function gradient(w: number, h: number, lo: number, hi: number): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = lo + ((hi - lo) * x) / (w - 1);
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v * 0.9;
      data[i + 2] = v * 0.8;
      data[i + 3] = 255;
    }
  return { data, width: w, height: h };
}

describe("Enhance image", () => {
  it("auto enhance stretches a dull image to the full range", () => {
    const out = autoEnhance(gradient(100, 10, 80, 160));
    let min = 255, max = 0;
    for (let i = 0; i < out.data.length; i += 4) {
      min = Math.min(min, out.data[i]);
      max = Math.max(max, out.data[i]);
    }
    // The range is stretched (white balance may scale a channel slightly).
    expect(max - min).toBeGreaterThan(200);
  });

  it("no adjustments leave the pixels unchanged", () => {
    const img = gradient(20, 5, 10, 200);
    expect(Array.from(applyAdjustments(img, NO_ADJUSTMENTS).data)).toEqual(Array.from(img.data));
  });

  it("brightness raises the average", () => {
    const img = gradient(20, 5, 10, 200);
    const mean = (x: Img) => x.data.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0);
    expect(mean(applyAdjustments(img, { ...NO_ADJUSTMENTS, brightness: 40 }))).toBeGreaterThan(mean(img));
  });

  it("straightening maps a tilted quad to an upright rectangle", () => {
    const img = gradient(200, 100, 0, 255);
    const out = warpQuad(img, [[0, 0], [199, 0], [199, 99], [0, 99]], 100, 50);
    expect(out.width).toBe(100);
    expect(out.height).toBe(50);
    expect(out.data[0]).toBeLessThan(10);
    expect(out.data[(49 * 100 + 99) * 4]).toBeGreaterThan(200);
  });

  it("document mode gives black text on white", () => {
    const img = gradient(60, 60, 120, 200);
    for (let y = 25; y < 35; y++) for (let x = 10; x < 50; x++) img.data.fill(20, (y * 60 + x) * 4, (y * 60 + x) * 4 + 3);
    const out = cleanDocument(img, "bw");
    expect(out.data[(30 * 60 + 30) * 4]).toBe(0);
    expect(out.data[(5 * 60 + 5) * 4]).toBe(255);
  });
});

describe("JPEG XMP removal", () => {
  it("drops the XMP packet and keeps the image data", async () => {
    const { removeJpegXmp, jpegHasXmp } = await import("@/core/image/metadata");
    const enc = new TextEncoder();
    const xmp = enc.encode("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS</x:xmpmeta>");
    const app1 = new Uint8Array(4 + xmp.length);
    app1.set([0xff, 0xe1, ((xmp.length + 2) >> 8) & 0xff, (xmp.length + 2) & 0xff]);
    app1.set(xmp, 4);
    const sos = Uint8Array.of(0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9);
    const jpeg = new Uint8Array([0xff, 0xd8, ...app1, ...sos]);
    expect(jpegHasXmp(jpeg)).toBe(true);
    const out = removeJpegXmp(jpeg);
    expect(jpegHasXmp(out)).toBe(false);
    expect(Array.from(out)).toEqual([0xff, 0xd8, ...sos]);
  });
});
