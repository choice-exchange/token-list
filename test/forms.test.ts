import assert from "node:assert/strict";
import { test } from "node:test";

import { bankDenomProblem, checksum, identify, isChecksummed, isInjAddress } from "../src/forms.ts";
import { lookalikeKey } from "../src/symbols.ts";

const ADAPTER = "inj14ejqjyq8um4p3xfqj74yld5waqljf88f9eneuk";

test("EIP-55 checksums match the spec's vectors", () => {
  for (const a of [
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  ]) {
    assert.equal(checksum(a.toLowerCase()), a);
    assert.ok(isChecksummed(a));
  }
  assert.ok(!isChecksummed("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"));
});

test("inj1 addresses: 20 or 32 bytes, lowercase, valid checksum", () => {
  assert.ok(isInjAddress("inj1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm8"));
  assert.ok(isInjAddress(ADAPTER));
  assert.ok(!isInjAddress("inj1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm9"), "bad checksum");
  assert.ok(!isInjAddress("INJ1300XCG9NAQY00FUJSR9R8ALWK7DH65UQU87XM8"), "uppercase");
  assert.ok(!isInjAddress("cosmos1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm8"));
});

test("bank denoms the chain makes", () => {
  assert.equal(bankDenomProblem("inj"), null);
  assert.equal(bankDenomProblem("peggy0xdAC17F958D2ee523a2206206994597C13D831ec7"), null);
  assert.equal(bankDenomProblem("ibc/C4CFF46FD6DE35CA4CF4CE031E643C8FDC9BA4B99AE598E9B0ED98FE3A2319F9"), null);
  assert.equal(bankDenomProblem("factory/inj10aa0h5s0xwzv95a8pjhwluxcm5feeqygdk3lkm/SAI"), null);
  assert.equal(bankDenomProblem("erc20:0xa00C59fF5a080D2b954d0c75e46E22a0c371235a"), null);
  assert.ok(bankDenomProblem("erc20:0xa00c59ff5a080d2b954d0c75e46e22a0c371235a"), "lowercase erc20: denom");
  assert.ok(bankDenomProblem("ibc/c4cff46fd6de35ca4cf4ce031e643c8fdc9ba4b99ae598e9b0ed98fe3a2319f9"), "lowercase ibc hash");
  assert.ok(bankDenomProblem("factory/notanaddress/x"));
  assert.ok(bankDenomProblem("uatom"));
});

test("a token's id is its issuing module's form", () => {
  assert.deepEqual(identify({ bank: "inj" }, ADAPTER), { origin: "bank", id: "inj" });
  assert.deepEqual(
    identify({ bank: "peggy0xdAC17F958D2ee523a2206206994597C13D831ec7", evm: "0x88f7F2b685F9692caf8c478f5BADF09eE9B1Cc13" }, ADAPTER),
    { origin: "bank", id: "peggy0xdAC17F958D2ee523a2206206994597C13D831ec7" },
  );
  assert.deepEqual(
    identify({ bank: "erc20:0xa00C59fF5a080D2b954d0c75e46E22a0c371235a", evm: "0xa00C59fF5a080D2b954d0c75e46E22a0c371235a" }, ADAPTER),
    { origin: "erc20", id: "0xa00c59ff5a080d2b954d0c75e46e22a0c371235a" },
  );
  const cw20 = "inj1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm8";
  assert.deepEqual(identify({ cw20, bank: `factory/${ADAPTER}/${cw20}` }, ADAPTER), { origin: "cw20", id: cw20 });
});

test("forms that don't make one token are refused", () => {
  assert.ok("error" in identify({}, ADAPTER));
  assert.match(
    (identify({ evm: "0xa00c59ff5a080d2b954d0c75e46e22a0c371235a" }, ADAPTER) as { error: string }).error,
    /0xa00C59fF5a080D2b954d0c75e46E22a0c371235a/,
    "says the checksummed spelling",
  );
  assert.ok("error" in identify({ bank: "erc20:0xa00C59fF5a080D2b954d0c75e46E22a0c371235a" }, ADAPTER), "erc20: needs its evm form");
  assert.ok(
    "error" in identify({ bank: "erc20:0xa00C59fF5a080D2b954d0c75e46E22a0c371235a", evm: "0x88f7F2b685F9692caf8c478f5BADF09eE9B1Cc13" }, ADAPTER),
    "erc20: names a different contract",
  );
  assert.ok(
    "error" in identify({ cw20: "inj1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm8", bank: "inj" }, ADAPTER),
    "a CW20's bank form is the adapter's denom",
  );
});

test("a CW20's forms come together", () => {
  const cw20 = "inj1300xcg9naqy00fujsr9r8alwk7dh65uqu87xm8";
  const evm = "0x88f7F2b685F9692caf8c478f5BADF09eE9B1Cc13";
  // Its ERC20 pairs with the adapter denom, so that form must be listed too.
  assert.match((identify({ cw20, evm }, ADAPTER) as { error: string }).error, /forms\.bank: a CW20's ERC20 is the pair of its adapter denom/);
  assert.deepEqual(identify({ cw20, bank: `factory/${ADAPTER}/${cw20}`, evm }, ADAPTER), { origin: "cw20", id: cw20 });
  // The adapter's denom alone is a CW20 listed by the wrong name.
  assert.match((identify({ bank: `factory/${ADAPTER}/${cw20}` }, ADAPTER) as { error: string }).error, new RegExp(`forms\\.cw20: .* list cw20: ${cw20}`));
});

test("look-alike symbols read the same", () => {
  assert.equal(lookalikeKey("USDT"), lookalikeKey("usdt"));
  assert.equal(lookalikeKey("USDT"), lookalikeKey("UЅDТ"), "Cyrillic S and T");
  assert.equal(lookalikeKey("INJ"), lookalikeKey("lNJ"), "small l for I");
  assert.equal(lookalikeKey("ATOM"), lookalikeKey("AT0M"), "zero for O");
  assert.equal(lookalikeKey("USDC"), lookalikeKey("U.S.D.C"));
  assert.equal(lookalikeKey("INJ"), lookalikeKey("ÌNJ"), "accents");
  assert.equal(lookalikeKey("WETH"), lookalikeKey("VVETH"), "VV for W");
  assert.equal(lookalikeKey("MOON"), lookalikeKey("RNOON"), "rn for m");
  assert.equal(lookalikeKey("Tether USD"), lookalikeKey("TETHER-U$D"), "names: separators, case, $ for S");
  assert.notEqual(lookalikeKey("WINJ"), lookalikeKey("INJ"));
  assert.notEqual(lookalikeKey("USDC"), lookalikeKey("USDT"));
});
