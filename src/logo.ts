import { crc32 } from "node:zlib";

// A logo file's format and size, read from its structure. Nothing here decodes pixels:
// apps show logos through their own image proxy, which re-encodes them. Only PNG and WebP
// are taken. SVG is a program as much as a picture, and an SVG renderer is one more parser
// for a stranger's file to reach.

export const LOGO_MIN = 64;
export const LOGO_MAX = 512;
export const LOGO_BYTES = 100 * 1024;

export interface ImageInfo {
  format: "png" | "webp";
  width: number;
  height: number;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ascii(b: Uint8Array, at: number, len: number): string {
  return String.fromCharCode(...b.subarray(at, at + len));
}

function u32be(b: Uint8Array, at: number): number {
  return ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
}

function u32le(b: Uint8Array, at: number): number {
  return (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
}

function u24le(b: Uint8Array, at: number): number {
  return b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
}

/** Every PNG chunk, in order, or null when the chunks don't tile the file exactly or a CRC is
 *  wrong: nothing hides after IEND, and no chunk is cut short. */
function pngChunks(b: Uint8Array): string[] | null {
  const types: string[] = [];
  let at = 8;
  while (at < b.length) {
    if (at + 12 > b.length) return null;
    const len = u32be(b, at);
    const end = at + 12 + len;
    if (len > b.length || end > b.length) return null;
    if (crc32(b.subarray(at + 4, at + 8 + len)) !== u32be(b, at + 8 + len)) return null;
    types.push(ascii(b, at + 4, 4));
    at = end;
  }
  return types;
}

/** The image's format and size, or null when the bytes aren't a still PNG or WebP this can read
 *  through. Animated images are refused: a later frame could show something else. */
export function imageInfo(b: Uint8Array): ImageInfo | null {
  if (b.length >= 24 && PNG_SIG.every((v, i) => b[i] === v)) {
    if (u32be(b, 8) !== 13 || ascii(b, 12, 4) !== "IHDR") return null;
    const chunks = pngChunks(b);
    if (!chunks || chunks[0] !== "IHDR" || chunks.at(-1) !== "IEND" || !chunks.includes("IDAT")) return null;
    if (chunks.includes("acTL") || chunks.includes("fcTL")) return null;
    return { format: "png", width: u32be(b, 16), height: u32be(b, 20) };
  }
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    // The RIFF size covers the whole file: nothing rides along after it.
    if (u32le(b, 4) + 8 !== b.length) return null;
    const chunk = ascii(b, 12, 4);
    if (chunk === "VP8 ") {
      // Lossy: a 3-byte frame tag, the start code 9d 01 2a, then 14-bit width and height.
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
      return { format: "webp", width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff };
    }
    if (chunk === "VP8L") {
      // Lossless: the signature 0x2f, then width-1 and height-1 in 14 bits each.
      if (b[20] !== 0x2f) return null;
      const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") {
      // Extended: flags (bit 1 is animation), then canvas width-1 and height-1 in 24 bits each.
      if (b[20]! & 0x02) return null;
      return { format: "webp", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
    }
  }
  return null;
}

/** Why a logo file can't be listed, or null when it can. */
export function logoProblem(name: string, b: Uint8Array): string | null {
  if (b.length > LOGO_BYTES) return `${name}: ${b.length} bytes; at most ${LOGO_BYTES}`;
  const info = imageInfo(b);
  if (!info) return `${name}: not a still PNG or WebP that reads through to its end`;
  const ext = name.endsWith(".png") ? "png" : name.endsWith(".webp") ? "webp" : null;
  if (ext !== info.format) return `${name}: the file is a ${info.format.toUpperCase()}; name it .${info.format}`;
  if (info.width !== info.height) return `${name}: ${info.width}×${info.height}; a logo is square`;
  if (info.width < LOGO_MIN || info.width > LOGO_MAX) {
    return `${name}: ${info.width}px; a logo is ${LOGO_MIN} to ${LOGO_MAX}px a side`;
  }
  return null;
}
