import assert from "node:assert/strict";
import { test } from "node:test";

import { checkList, type LogoFile, type SourceFile } from "../src/list.ts";
import { imageInfo, logoProblem } from "../src/logo.ts";
import { canonical } from "../src/token.ts";
import { png, webp } from "./fixtures.ts";

const file = (slug: string, o: Record<string, unknown>): SourceFile => ({ slug, text: canonical(o) });

const USDT = {
  tier: "verified",
  symbol: "USDT",
  name: "Tether USD",
  decimals: 6,
  forms: { bank: "peggy0xdAC17F958D2ee523a2206206994597C13D831ec7", evm: "0x88f7F2b685F9692caf8c478f5BADF09eE9B1Cc13" },
};

test("a sound list passes", () => {
  const c = checkList("mainnet", [file("usdt", USDT), file("inj", { tier: "verified", symbol: "INJ", name: "Injective", decimals: 18, forms: { bank: "inj" } })], []);
  assert.deepEqual(c.errors, []);
  assert.deepEqual(c.reformat, []);
  assert.deepEqual(
    c.tokens.map((t) => [t.slug, t.id, t.origin]),
    [
      ["inj", "inj", "bank"],
      ["usdt", "peggy0xdAC17F958D2ee523a2206206994597C13D831ec7", "bank"],
    ],
  );
});

test("unknown fields, bad names and missing pieces are errors", () => {
  const c = checkList("mainnet", [file("usdt", { ...USDT, colour: "green", name: "Tether 🟢" }), file("x", { tier: "verified", symbol: "X Y", forms: { bank: "inj" } })], []);
  const text = c.errors.join("\n");
  assert.match(text, /usdt: unknown field "colour"/);
  assert.match(text, /usdt: name: letters/);
  assert.match(text, /x: symbol: 1-20 of A-Z a-z 0-9/);
  assert.match(text, /x: name: a verified token has a name/);
  assert.match(text, /x: decimals: a verified token says its decimals/);
});

test("invisible characters and non-ASCII symbols are refused", () => {
  assert.match(checkList("mainnet", [file("usdt", { ...USDT, symbol: "UЅDT" })], []).errors.join("\n"), /symbol: 1-20 of A-Z a-z 0-9/);
  assert.match(checkList("mainnet", [file("usdt", { ...USDT, symbol: "US<b>" })], []).errors.join("\n"), /symbol: 1-20 of A-Z a-z 0-9/);
  const c = checkList("mainnet", [file("usdt", { ...USDT, description: "Tether‮ USD" })], []);
  assert.match(c.errors.join("\n"), /description: no control or invisible characters/);
});

test("two files can't claim one form", () => {
  const c = checkList("mainnet", [file("usdt", USDT), file("usdt-2", { ...USDT, symbol: "TETHER" })], []);
  assert.match(c.errors.join("\n"), /usdt-2: peggy0xdAC17F958D2ee523a2206206994597C13D831ec7 is also usdt's/);
});

test("verified tokens that read alike must name each other", () => {
  const other = { tier: "verified", symbol: "U5DT", name: "Other Dollar", decimals: 6, forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/USDT" } };
  const bad = checkList("mainnet", [file("usdt", USDT), file("usdt-other", other)], []);
  assert.match(bad.errors.join("\n"), /usdt: alike: list exactly usdt-other \(same symbol\) \(has none\)/);
  assert.match(bad.errors.join("\n"), /usdt-other: alike: list exactly usdt \(same symbol\)/);
  const ok = checkList("mainnet", [file("usdt", { ...USDT, alike: ["usdt-other"] }), file("usdt-other", { ...other, alike: ["usdt"] })], []);
  assert.deepEqual(ok.errors, []);
});

test("alike: a name that reads the same, or one CoinGecko id, counts too", () => {
  const byName = { tier: "verified", symbol: "TUSD", name: "TETHER-USD", decimals: 6, forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/TUSD" } };
  assert.match(checkList("mainnet", [file("usdt", USDT), file("tusd", byName)], []).errors.join("\n"), /usdt: alike: list exactly tusd \(same name\)/);
  const a = { ...USDT, coingeckoId: "tether" };
  const b = { tier: "verified", symbol: "USDTKV", name: "Tether (Kava)", decimals: 6, forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/USDTKV" }, coingeckoId: "tether" };
  const text = checkList("mainnet", [file("usdt", a), file("usdtkv", b)], []).errors.join("\n");
  assert.match(text, /usdt: alike: list exactly usdtkv \(same coingecko\)/);
  assert.match(text, /usdtkv: alike: list exactly usdt \(same coingecko\)/);
  // Naming a token that reads nothing like it is an error too: the list stays exact.
  const lone = checkList("mainnet", [file("usdt", { ...USDT, alike: ["inj"] }), file("inj", { tier: "verified", symbol: "INJ", name: "Injective", decimals: 18, forms: { bank: "inj" } })], []);
  assert.match(lone.errors.join("\n"), /usdt: alike: no other verified token reads like this one; remove it/);
});

test("a flagged token reading like a verified one needs no alike", () => {
  const flagged = { tier: "flagged", symbol: "USDT", forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/USDT" }, impersonates: "usdt", reason: "Named like USDT." };
  assert.deepEqual(checkList("mainnet", [file("usdt", USDT), file("fake-usdt", flagged)], []).errors, []);
});

test("testnet tokens stay unpriced", () => {
  const t = { tier: "verified", symbol: "INJ", name: "Injective", decimals: 18, forms: { bank: "inj" }, coingeckoId: "injective-protocol" };
  assert.match(checkList("testnet", [file("inj", t)], []).errors.join("\n"), /testnet\/inj: coingeckoId: none on testnet/);
  assert.deepEqual(checkList("mainnet", [file("inj", t)], []).errors, []);
});

test("a CW20's adapter denom is its form, not another token's", () => {
  const cw20 = "inj1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm8";
  const ad = `factory/inj14ejqjyq8um4p3xfqj74yld5waqljf88f9eneuk/${cw20}`;
  const t = { tier: "verified", symbol: "ABC", name: "Abc", decimals: 6, forms: { cw20 } };
  const c = checkList("mainnet", [file("abc", t), file("abc-bank", { ...t, symbol: "ABCB", name: "Abc Bank", forms: { bank: ad } })], []);
  assert.match(c.errors.join("\n"), /abc-bank: forms\.cw20: .* list cw20:/);
  // Testnet's adapter is another contract: there, mainnet's adapter denom is an ordinary factory denom.
  assert.deepEqual(checkList("testnet", [file("abc-bank", { ...t, forms: { bank: ad } })], []).errors, []);
});

test("a flagged token names what it passes for, and carries nothing that dresses it up", () => {
  const flagged = {
    tier: "flagged",
    symbol: "USDT",
    forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/USDT" },
    impersonates: "usdt",
    reason: "Named like USDT.",
  };
  assert.deepEqual(checkList("mainnet", [file("usdt", USDT), file("fake-usdt", flagged)], []).errors, []);
  const c = checkList("mainnet", [file("usdt", USDT), file("fake-usdt", { ...flagged, logo: "fake-usdt.png", reason: undefined, impersonates: "nope" })], []);
  const text = c.errors.join("\n");
  assert.match(text, /fake-usdt: reason: say why/);
  assert.match(text, /fake-usdt: logo: a flagged token has none/);
});

test("impersonates and wraps point at verified tokens", () => {
  const c = checkList(
    "mainnet",
    [file("usdt", USDT), file("fake", { tier: "flagged", symbol: "USDT", forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/USDT" }, impersonates: "nope", reason: "x" })],
    [],
  );
  assert.match(c.errors.join("\n"), /fake: impersonates: nope isn't a verified token here/);
});

test("logos: present, named for their token, square PNG or WebP of a sane size", () => {
  const logos: LogoFile[] = [
    { name: "usdt.png", bytes: png(256, 256) },
    { name: "stray.png", bytes: png(256, 256) },
  ];
  const c = checkList("mainnet", [file("usdt", { ...USDT, logo: "usdt.png" }), file("inj", { tier: "verified", symbol: "INJ", name: "Injective", decimals: 18, forms: { bank: "inj" }, logo: "inj.png" })], logos);
  const text = c.errors.join("\n");
  assert.match(text, /inj: logo: logos\/mainnet\/inj.png is missing/);
  assert.match(text, /logos\/mainnet\/stray.png: no token names it/);
  assert.doesNotMatch(text, /usdt/);

  assert.deepEqual(imageInfo(png(300, 300)), { format: "png", width: 300, height: 300 });
  assert.match(logoProblem("a.png", png(256, 128))!, /square/);
  assert.match(logoProblem("a.png", png(1024, 1024))!, /64 to 512px/);
  assert.match(logoProblem("a.webp", png(256, 256))!, /name it .png/);
  assert.match(logoProblem("a.png", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))!, /not a still PNG or WebP/);
  assert.equal(logoProblem("a.png", png(128, 128)), null);
});

test("PNG: read through to IEND, CRCs sound, nothing after, no animation", () => {
  const good = png(128, 128);
  assert.deepEqual(imageInfo(good), { format: "png", width: 128, height: 128 });
  // Bytes after IEND: something riding along.
  assert.equal(imageInfo(new Uint8Array([...good, 0x3c, 0x73, 0x76, 0x67])), null);
  // A flipped byte inside IDAT breaks its CRC.
  const flipped = good.slice();
  flipped[45] = flipped[45]! ^ 0xff;
  assert.equal(imageInfo(flipped), null);
  // Cut short.
  assert.equal(imageInfo(good.subarray(0, good.length - 4)), null);
  // An APNG: acTL says it has frames.
  assert.equal(imageInfo(png(128, 128, [["acTL", new Uint8Array(8)]])), null);
  // Ancillary chunks are fine.
  assert.deepEqual(imageInfo(png(128, 128, [["tEXt", new TextEncoder().encode("Comment\0hi")]])), { format: "png", width: 128, height: 128 });
});

test("WebP: lossy, lossless and extended; RIFF size exact; no animation", () => {
  // VP8: frame tag (3 bytes), 9d 01 2a, width 200, height 200.
  assert.deepEqual(imageInfo(webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, 200, 0, 200, 0])), { format: "webp", width: 200, height: 200 });
  // VP8L: 0x2f, then (w-1) | (h-1) << 14 in little-endian bits: 128x128.
  const bits = 127 | (127 << 14);
  assert.deepEqual(imageInfo(webp("VP8L", [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff])), { format: "webp", width: 128, height: 128 });
  // VP8X: flags (4 bytes), then (w-1) and (h-1) in 24 bits each: 256x256.
  const still = webp("VP8X", [0, 0, 0, 0, 255, 0, 0, 255, 0, 0]);
  assert.deepEqual(imageInfo(still), { format: "webp", width: 256, height: 256 });
  // The animation flag (bit 1).
  assert.equal(imageInfo(webp("VP8X", [0x02, 0, 0, 0, 255, 0, 0, 255, 0, 0])), null);
  // A RIFF size short of the file: bytes after it.
  assert.equal(imageInfo(new Uint8Array([...still, 0, 0])), null);
});

test("canonical form orders fields and sorts lists", () => {
  const text = canonical({ forms: { evm: USDT.forms.evm, bank: USDT.forms.bank }, symbol: "USDT", tier: "verified", tags: ["stablecoin", "bridged"] });
  assert.equal(
    text,
    `{
  "tier": "verified",
  "symbol": "USDT",
  "forms": {
    "bank": "${USDT.forms.bank}",
    "evm": "${USDT.forms.evm}"
  },
  "tags": [
    "bridged",
    "stablecoin"
  ]
}
`,
  );
  const c = checkList("mainnet", [{ slug: "usdt", text: JSON.stringify(USDT) }], []);
  assert.equal(c.reformat.length, 1);
});
