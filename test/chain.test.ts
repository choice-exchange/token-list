import assert from "node:assert/strict";
import { test } from "node:test";

import { abiString, abiUint, checkToken, metadataDecimals, pool, Reader, show, symbolMatches, type Fetch } from "../src/chain.ts";
import { checkList } from "../src/list.ts";
import { canonical, type Token } from "../src/token.ts";

const word = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const abiStr = (s: string) => {
  const hex = Buffer.from(s).toString("hex");
  return "0x" + (32).toString(16).padStart(64, "0") + s.length.toString(16).padStart(64, "0") + hex.padEnd(64, "0");
};

test("ABI answers", () => {
  assert.equal(abiUint(word(6)), 6);
  assert.equal(abiUint("0x"), null);
  assert.equal(abiUint(word(1000)), null);
  assert.equal(abiString(abiStr("USDT")), "USDT");
  assert.equal(abiString("0x4d4b520000000000000000000000000000000000000000000000000000000000"), "MKR", "bytes32");
  assert.equal(abiString("0x"), null);
});

test("bank metadata decimals: the field, else the display unit, never 0", () => {
  assert.equal(metadataDecimals({ decimals: 6 }), 6);
  assert.equal(metadataDecimals({ decimals: 0, display: "atom", denom_units: [{ denom: "uatom", exponent: 0 }, { denom: "atom", exponent: 6 }] }), 6);
  assert.equal(metadataDecimals({ decimals: 0, display: "", denom_units: [{ denom: "x", exponent: 0 }, { denom: "y", exponent: 18 }] }), 18);
  assert.equal(metadataDecimals({ decimals: 0, denom_units: [{ denom: "x", exponent: 0 }] }), null);
  assert.equal(metadataDecimals(null), null);
});

test("chain symbols that name the listed one", () => {
  assert.ok(symbolMatches("ATOM", "UATOM"));
  assert.ok(symbolMatches("EVMOS", "aevmos"));
  assert.ok(symbolMatches("ASTRO", "FACTORY/NEUTRON1XYZ/ASTRO"));
  assert.ok(!symbolMatches("BERB", "SHROOM_11_273EE1EA53ABBCAD"));
});

/** No pauses between retries in tests. */
const FAST = { retryMs: [0, 0] };

const USDT_FORMS = { bank: "peggy0xdAC17F958D2ee523a2206206994597C13D831ec7", evm: "0x88f7F2b685F9692caf8c478f5BADF09eE9B1Cc13" };

function token(o: Record<string, unknown>): Token {
  const c = checkList("mainnet", [{ slug: "t", text: canonical(o) }], []);
  assert.deepEqual(c.errors, []);
  return c.tokens[0]!;
}

/** A chain: LCD paths and eth_call answers, the same on every endpoint unless `split`. */
function chain(lcd: Record<string, unknown>, evm: Record<string, string>, split?: (url: string) => unknown): Fetch {
  return async (url, init) => {
    const s = split?.(url);
    if (s !== undefined) return Response.json(s);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { method: string; params: [{ to: string; data: string } | string] };
      if (body.method === "eth_getCode") return Response.json({ result: "0x6080" });
      const p = body.params[0] as { to: string; data: string };
      const r = evm[`${p.to}:${p.data}`];
      return Response.json(r === undefined ? { error: { message: "execution reverted" } } : { result: r });
    }
    const path = url.replace(/^https:\/\/[^/]+/, "");
    for (const [k, v] of Object.entries(lcd)) if (path.startsWith(k)) return Response.json(v);
    return new Response(JSON.stringify({ code: 5, message: "not found" }), { status: 404 });
  };
}

const USDT_CHAIN = {
  lcd: {
    "/cosmos/bank/v1beta1/supply/by_denom": { amount: { amount: "100" } },
    "/cosmos/bank/v1beta1/denoms_metadata_by_query_string": { metadata: { decimals: 6, symbol: "USDT" } },
    "/injective/erc20/v1beta1/token_pair_by_denom": { token_pair: { erc20_address: USDT_FORMS.evm } },
  },
  evm: {
    [`${USDT_FORMS.evm}:0x313ce567`]: word(6),
    [`${USDT_FORMS.evm}:0x95d89b41`]: abiStr("USDT"),
    [`0xdAC17F958D2ee523a2206206994597C13D831ec7:0x313ce567`]: word(6),
  },
};

test("a token the chain agrees with passes", async () => {
  const t = token({ tier: "verified", symbol: "USDT", name: "Tether", decimals: 6, forms: USDT_FORMS });
  const r = new Reader("mainnet", chain(USDT_CHAIN.lcd, USDT_CHAIN.evm), FAST);
  assert.deepEqual(await checkToken(r, t, new Map()), []);
});

test("wrong decimals, an unlisted pair and a market's 0", async () => {
  const t = token({ tier: "verified", symbol: "USDT", name: "Tether", decimals: 18, forms: { bank: USDT_FORMS.bank } });
  const r = new Reader("mainnet", chain(USDT_CHAIN.lcd, USDT_CHAIN.evm), FAST);
  const f = await checkToken(r, t, new Map([[USDT_FORMS.bank, [{ ticker: "USDT/X", decimals: 0 }]]]));
  const text = f.map((x) => `${x.level}: ${x.message}`).join("\n");
  assert.match(text, /error: decimals: listed as 18, but bank metadata says 6/);
  assert.match(text, /error: decimals: listed as 18, but the bridged contract on Ethereum says 6/);
  assert.match(text, /error: forms.evm: the chain pairs .* list it/);
  assert.match(text, /warning: decimals: the "USDT\/X" market says 0/);
});

test("a 0 from a copy is a warning; from the token's own contract, an error", async () => {
  const evm = "0xa00C59fF5a080D2b954d0c75e46E22a0c371235a";
  const born = token({ tier: "verified", symbol: "ABC", name: "Abc", decimals: 18, forms: { bank: `erc20:${evm}`, evm } });
  const lcd = { "/injective/erc20/v1beta1/token_pair_by_erc20_address": { token_pair: { bank_denom: `erc20:${evm}` } } };
  const own = await checkToken(new Reader("mainnet", chain(lcd, { [`${evm}:0x313ce567`]: word(0) }), FAST), born, new Map());
  assert.match(own.map((x) => `${x.level}: ${x.message}`).join("\n"), /error: decimals: listed as 18, but the ERC20's decimals\(\) says 0/);

  // USDT's ERC20 is x/erc20's pair: its decimals() reads bank metadata, so a 0 there is a copy.
  const t = token({ tier: "verified", symbol: "USDT", name: "Tether", decimals: 6, forms: USDT_FORMS });
  const copy = await checkToken(new Reader("mainnet", chain(USDT_CHAIN.lcd, { ...USDT_CHAIN.evm, [`${USDT_FORMS.evm}:0x313ce567`]: word(0) }), FAST), t, new Map());
  assert.deepEqual(copy.map((x) => `${x.level}: ${x.message}`), ["warning: decimals: the ERC20's decimals() says 0; apps that read it show amounts wrongly"]);
});

test("chain text in messages is quoted and cut short", async () => {
  assert.equal(show("a\nb"), '"a\\nb"');
  assert.equal(show("x".repeat(100)).length, 2 + 64 + 1);
  const t = token({ tier: "verified", symbol: "USDT", name: "Tether", decimals: 6, forms: USDT_FORMS });
  const odd = chain({ ...USDT_CHAIN.lcd, "/cosmos/bank/v1beta1/denoms_metadata_by_query_string": { metadata: { decimals: 6, symbol: "[click](https://x)\n" } } }, USDT_CHAIN.evm);
  const f = await checkToken(new Reader("mainnet", odd, FAST), t, new Map());
  assert.ok(f.every((x) => !x.message.includes("\n")));
});

test("pool runs at least one at a time", async () => {
  assert.deepEqual(await pool([1, 2, 3], 2, async (x) => x * 2), [2, 4, 6]);
  await assert.rejects(pool([1], 0, async (x) => x), /concurrency/);
  await assert.rejects(pool([1], Number.NaN, async (x) => x), /concurrency/);
});

test("endpoints that disagree fail; one that's down fails unless lenient", async () => {
  const t = token({ tier: "verified", symbol: "USDT", name: "Tether", decimals: 6, forms: USDT_FORMS });
  const liar = new Reader(
    "mainnet",
    chain(USDT_CHAIN.lcd, USDT_CHAIN.evm, (url) =>
      url.includes("publicnode") && url.includes("token_pair_by_denom") ? { token_pair: { erc20_address: "0x0000000000000000000000000000000000000001" } } : undefined,
    ),
    FAST,
  );
  assert.match((await checkToken(liar, t, new Map())).map((x) => x.message).join("\n"), /endpoints disagree/);

  const base = chain(USDT_CHAIN.lcd, USDT_CHAIN.evm);
  const down: Fetch = async (url, init) => (url.includes("injective-rest.publicnode") ? Promise.reject(new Error("down")) : base(url, init));
  assert.match((await checkToken(new Reader("mainnet", down, FAST), t, new Map())).map((x) => x.message).join("\n"), /1 of 2 endpoints answered \(https:\/\/injective-rest\.publicnode\.com: down\)/);
  assert.deepEqual(await checkToken(new Reader("mainnet", down, { strict: false, retryMs: [] }), t, new Map()), []);
});

test("no supply is an error; no stated decimals needs a note", async () => {
  const t = token({ tier: "verified", symbol: "X", name: "X", decimals: 6, forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/X" } });
  const empty = chain({ "/cosmos/bank/v1beta1/supply/by_denom": { amount: { amount: "0" } }, "/injective/erc20/v1beta1/token_pair_by_denom": { token_pair: null } }, {});
  assert.match((await checkToken(new Reader("mainnet", empty, FAST), t, new Map())).map((x) => x.message).join("\n"), /has no supply on chain/);

  const bare = chain({ "/cosmos/bank/v1beta1/supply/by_denom": { amount: { amount: "5" } }, "/injective/erc20/v1beta1/token_pair_by_denom": { token_pair: null } }, {});
  assert.match((await checkToken(new Reader("mainnet", bare, FAST), t, new Map())).map((x) => x.message).join("\n"), /say where they come from in decimalsNote/);
  const noted = token({ tier: "verified", symbol: "X", name: "X", decimals: 6, decimalsNote: "Per the issuer.", forms: { bank: "factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/X" } });
  assert.deepEqual(await checkToken(new Reader("mainnet", bare, FAST), noted, new Map()), []);
});
