import { describe, expect, it } from "vitest";
import { capacityBytes, hideText, inspect, payloadSize, revealText, StegoError } from "@/core/image/stego";

function picture(w = 120, h = 80, alpha = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i * 7) & 255;
    data[i + 1] = (i * 13) & 255;
    data[i + 2] = (i * 29) & 255;
    data[i + 3] = alpha;
  }
  return { data, width: w, height: h };
}

describe("hide text in a photo", () => {
  it("hides and reveals a message, changing each value by at most 1", async () => {
    const p = picture();
    const msg = "Meet at the café at 7 🙂";
    const out = await hideText(p, msg);
    for (let i = 0; i < out.length; i++) expect(Math.abs(out[i] - p.data[i])).toBeLessThanOrEqual(1);
    for (let i = 3; i < out.length; i += 4) expect(out[i]).toBe(255);
    const q = { ...p, data: out };
    expect(inspect(q)).toEqual({ encrypted: false, bytes: payloadSize(msg, false) });
    expect(await revealText(q)).toBe(msg);
  });

  it("encrypts with a password and refuses a wrong one", async () => {
    const p = picture();
    const out = await hideText(p, "secret plan", "correct horse");
    const q = { ...p, data: out };
    expect(inspect(q)?.encrypted).toBe(true);
    await expect(revealText(q)).rejects.toMatchObject({ code: "password" });
    await expect(revealText(q, "wrong")).rejects.toMatchObject({ code: "wrong-password" });
    expect(await revealText(q, "correct horse")).toBe("secret plan");
  }, 20000);

  it("says when the message is too long and when there is nothing hidden", async () => {
    const small = picture(10, 10);
    expect(capacityBytes(small)).toBe(Math.floor((10 * 10 * 3) / 8) - 9);
    await expect(hideText(small, "x".repeat(200))).rejects.toBeInstanceOf(StegoError);
    await expect(revealText(picture())).rejects.toMatchObject({ code: "none" });
  });

  it("skips see-through pixels so saving can't damage the message", async () => {
    const p = picture(40, 40);
    for (let i = 0; i < p.data.length / 2; i += 4) p.data[i + 3] = 128;
    const out = await hideText(p, "hello");
    for (let i = 0; i < p.data.length / 2; i += 4) {
      expect(out[i]).toBe(p.data[i]);
      expect(out[i + 3]).toBe(128);
    }
    expect(await revealText({ ...p, data: out })).toBe("hello");
  });

  it("detects a damaged message", async () => {
    const p = picture();
    const out = await hideText(p, "integrity matters");
    out[200] ^= 1; // flip a bit inside the text
    await expect(revealText({ ...p, data: out })).rejects.toMatchObject({ code: "damaged" });
  });
});
