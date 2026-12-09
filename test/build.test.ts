import assert from "node:assert/strict";
import { test } from "node:test";

import { buildChoiceList, buildTokenList, bumped, bumpFor, describeChanges, type ChoiceList } from "../src/build.ts";
import { checkList } from "../src/list.ts";
import { canonical } from "../src/token.ts";
import { png } from "./fixtures.ts";

const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const LOGO = png(128, 128);

const FILES = {
  inj: { tier: "verified", symbol: "INJ", name: "Injective", decimals: 18, forms: { bank: "inj" }, logo: "inj.png" },
  winj: {
    tier: "verified",
    symbol: "WINJ",
    name: "Wrapped INJ",
    decimals: 18,
    forms: { bank: "erc20:0x0000000088827d2d103ee2d9A6b781773AE03FfB", evm: "0x0000000088827d2d103ee2d9A6b781773AE03FfB" },
    wraps: "inj",
    tags: ["wrapped"],
  },
  fake: { tier: "flagged", symbol: "WINJ", forms: { evm: "0x82f96a0154fc9AdaE67E982310d63d0a7828FEef" }, impersonates: "winj", reason: "Named like WINJ." },
};

function list(files: Record<string, object>, version = { major: 1, minor: 0, patch: 0 }, ref = SHA): ChoiceList {
  const c = checkList(
    "mainnet",
    Object.entries(files).map(([slug, o]) => ({ slug, text: canonical(o as Record<string, unknown>) })),
    [{ name: "inj.png", bytes: LOGO }],
  );
  assert.deepEqual(c.errors, []);
  return buildChoiceList({
    network: "mainnet",
    tokens: c.tokens,
    logos: new Map([["inj.png", LOGO]]),
    version,
    timestamp: "2026-12-09T00:00:00Z",
    logoBase: `https://raw.githubusercontent.com/choice-exchange/token-list/${ref}`,
  });
}

test("Choice's list: ids, forms, logo URIs and hashes, slugs resolved to ids", () => {
  const l = list(FILES);
  assert.equal(l.chainId, "injective-1");
  assert.equal(l.evmChainId, 1776);
  const inj = l.tokens.find((t) => t.slug === "inj")!;
  assert.equal(inj.logoURI, `https://raw.githubusercontent.com/choice-exchange/token-list/${SHA}/logos/mainnet/inj.png`);
  assert.match(inj.logoSha256!, /^[0-9a-f]{64}$/);
  const winj = l.tokens.find((t) => t.slug === "winj")!;
  assert.equal(winj.id, "0x0000000088827d2d103ee2d9a6b781773ae03ffb");
  assert.equal(winj.wraps, "inj");
  assert.equal(l.tokens.find((t) => t.slug === "fake")!.impersonates, "0x0000000088827d2d103ee2d9a6b781773ae03ffb");
});

test("Token Lists file: verified ERC20s only, on Injective EVM's chain id", () => {
  const tl = buildTokenList(list(FILES)) as { tokens: { address: string; chainId: number; tags?: string[]; extensions?: Record<string, string> }[]; tags: object };
  assert.deepEqual(
    tl.tokens.map((t) => [t.address, t.chainId]),
    [["0x0000000088827d2d103ee2d9A6b781773AE03FfB", 1776]],
  );
  assert.deepEqual(tl.tokens[0]!.tags, ["wrapped"]);
  assert.equal(tl.tokens[0]!.extensions!["bankDenom"], "erc20:0x0000000088827d2d103ee2d9A6b781773AE03FfB");
  assert.ok("wrapped" in tl.tags);
});

test("version bumps: removal or a changed identity is major, an addition minor, the rest a patch", () => {
  const base = list(FILES);
  assert.equal(bumpFor(base, list(FILES)), null);
  assert.equal(bumpFor(null, base), "major");
  const { fake: _fake, ...noFake } = FILES;
  assert.equal(bumpFor(base, list(noFake)), "major");
  assert.equal(bumpFor(list(noFake), base), "minor");
  assert.equal(bumpFor(base, list({ ...FILES, inj: { ...FILES.inj, name: "Injective Protocol" } })), "patch");
  assert.equal(bumpFor(base, list({ ...FILES, inj: { ...FILES.inj, decimals: 6 } })), "major");
  // A new release's logo URI alone isn't a change.
  assert.equal(bumpFor(base, list(FILES, { major: 1, minor: 1, patch: 0 }, "0".repeat(40))), null);
  // A new logo is.
  assert.equal(bumpFor({ ...base, tokens: base.tokens.map((t) => (t.slug === "inj" ? { ...t, logoSha256: "0".repeat(64) } : t)) }, base), "patch");
  // The list's own identity is major.
  assert.equal(bumpFor(base, { ...base, chainId: "injective-888" }), "major");
  assert.equal(bumpFor(base, { ...base, evmChainId: 1439 }), "major");
  assert.equal(bumpFor(base, { ...base, name: "Other" }), "major");
  assert.deepEqual(bumped({ major: 1, minor: 2, patch: 3 }, "minor"), { major: 1, minor: 3, patch: 0 });
});

test("release notes name tokens in code spans", () => {
  const base = list(FILES);
  const { fake: _fake, ...noFake } = FILES;
  assert.deepEqual(describeChanges(list(noFake), base), ["- Added `fake` `WINJ` (flagged)"]);
  assert.deepEqual(describeChanges(null, base), ["First release."]);
  assert.deepEqual(describeChanges(base, list(noFake)), ["- Removed `fake` `WINJ` (flagged)"]);
  assert.deepEqual(describeChanges(base, list({ ...FILES, inj: { ...FILES.inj, name: "Injective Protocol" } })), ["- Changed `inj` `INJ` (verified): name"]);
});
