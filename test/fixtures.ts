// Small, well-formed images for the tests: real chunk structure, real CRCs.

import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A grey `w`×`h` PNG. `extra` chunks go between IHDR and IDAT (an `acTL` makes it an APNG). */
export function png(w: number, h: number, extra: [string, Uint8Array][] = []): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale, deflate, no filter method, no interlace
  // Each scanline: filter byte 0, then `w` grey bytes.
  const raw = new Uint8Array(h * (w + 1)).fill(0x80);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    ...extra.map(([t, d]) => chunk(t, d)),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/** A WebP container around one chunk whose first bytes are `body`, its RIFF size exact. */
export function webp(kind: "VP8 " | "VP8L" | "VP8X", body: number[]): Uint8Array {
  const payload = new Uint8Array(Math.max(body.length, 10) + (body.length % 2));
  payload.set(body);
  const b = new Uint8Array(20 + payload.length);
  const v = new DataView(b.buffer);
  b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  v.setUint32(4, b.length - 8, true);
  b.set([..."WEBP"].map((c) => c.charCodeAt(0)), 8);
  b.set([...kind].map((c) => c.charCodeAt(0)), 12);
  v.setUint32(16, payload.length, true);
  b.set(payload, 20);
  return b;
}
