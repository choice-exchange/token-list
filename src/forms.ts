// The ways one token is named on Injective, and which of them is its identity.
//
// A token has up to three forms:
//   bank  its bank denom: `inj`, `peggy0x…`, `ibc/…`, `factory/…`, `erc20:0x…` for an EVM
//         token x/erc20 lets the bank hold, or the CW20 adapter's `factory/{adapter}/{cw20}`;
//   evm   its ERC20 contract on Injective EVM;
//   cw20  its CW20 contract.
//
// Its id is the form of the module that issued it (Choice v2's asset id): the CW20 contract
// for a CW20, the bank denom for a bank token, and the lowercase 0x address for a token born
// on the EVM.

import { bech32 } from "@scure/base";
import { keccak_256 } from "@noble/hashes/sha3.js";

export interface Forms {
  bank?: string;
  evm?: string;
  cw20?: string;
}

export type Origin = "bank" | "erc20" | "cw20";

const HEX40 = /^0x[0-9a-fA-F]{40}$/;

/** EIP-55: the address with each hex letter's case set by its hash. */
export function checksum(address: string): string {
  if (!HEX40.test(address)) throw new Error(`not an address: ${address}`);
  const hex = address.slice(2).toLowerCase();
  const hash = keccak_256(new TextEncoder().encode(hex));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const nibble = (hash[i >> 1]! >> (i % 2 === 0 ? 4 : 0)) & 0xf;
    out += nibble >= 8 ? hex[i]!.toUpperCase() : hex[i]!;
  }
  return out;
}

export function isChecksummed(address: string): boolean {
  return HEX40.test(address) && checksum(address) === address;
}

/** An `inj1…` address: 20 bytes (accounts, most contracts) or 32 (some contracts). */
export function isInjAddress(s: string): boolean {
  if (s !== s.toLowerCase() || !s.startsWith("inj1")) return false;
  try {
    const { prefix, words } = bech32.decode(s as `inj1${string}`);
    const len = bech32.fromWords(words).length;
    return prefix === "inj" && (len === 20 || len === 32);
  } catch {
    return false;
  }
}

/** Why a bank denom can't be listed, or null when its shape is one the chain makes. */
export function bankDenomProblem(denom: string): string | null {
  if (denom === "inj") return null;
  if (/^peggy0x[0-9a-fA-F]{40}$/.test(denom)) return null;
  if (/^ibc\/[0-9A-F]{64}$/.test(denom)) return null;
  if (denom.startsWith("erc20:")) {
    const a = denom.slice(6);
    return isChecksummed(a) ? null : "an erc20: denom spells its address as the chain does (EIP-55)";
  }
  const f = /^factory\/([^/]+)\/(.+)$/.exec(denom);
  if (f) {
    if (!isInjAddress(f[1]!)) return "a factory denom's creator must be an inj1 address";
    if (!/^[a-zA-Z0-9/:._-]{1,64}$/.test(f[2]!)) return "a factory subdenom is 1-64 of a-z A-Z 0-9 / : . _ -";
    return null;
  }
  return "not a bank denom the list knows: inj, peggy0x…, ibc/…, factory/…/… or erc20:0x…";
}

/** The CW20 adapter's bank denom for a CW20. */
export function adapterDenom(adapter: string, cw20: string): string {
  return `factory/${adapter}/${cw20}`;
}

/** A token's origin and id from its forms, or the reason the forms don't make one token. */
export function identify(forms: Forms, adapter: string): { origin: Origin; id: string } | { error: string } {
  const { bank, evm, cw20 } = forms;
  if (!bank && !evm && !cw20) return { error: "forms: list at least one of bank, evm, cw20" };
  if (evm !== undefined && !isChecksummed(evm)) {
    return { error: `forms.evm: spell the address with its EIP-55 checksum${HEX40.test(evm) ? ` (${checksum(evm)})` : ""}` };
  }
  if (cw20 !== undefined) {
    if (!isInjAddress(cw20)) return { error: "forms.cw20: not an inj1 contract address" };
    if (bank !== undefined && bank !== adapterDenom(adapter, cw20)) {
      return { error: `forms.bank: a CW20's bank form is the adapter's denom, ${adapterDenom(adapter, cw20)}` };
    }
    // A CW20's ERC20 is the pair of its adapter denom; without that form nothing ties them.
    if (evm !== undefined && bank === undefined) {
      return { error: `forms.bank: a CW20's ERC20 is the pair of its adapter denom, ${adapterDenom(adapter, cw20)}; list it` };
    }
    return { origin: "cw20", id: cw20 };
  }
  if (bank !== undefined) {
    const p = bankDenomProblem(bank);
    if (p) return { error: `forms.bank: ${p}` };
    const wrapped = cw20Of(bank, adapter);
    if (wrapped) return { error: `forms.cw20: ${bank} is the CW20 adapter's form of ${wrapped}; list cw20: ${wrapped}` };
    if (bank.startsWith("erc20:")) {
      if (evm === undefined) return { error: `forms.evm: an erc20: denom's token is the contract ${bank.slice(6)}; list it` };
      if (bank.slice(6) !== evm) return { error: "forms: an erc20: denom names its own contract, which must be forms.evm" };
      return { origin: "erc20", id: evm.toLowerCase() };
    }
    return { origin: "bank", id: bank };
  }
  return { origin: "erc20", id: evm!.toLowerCase() };
}

/** The CW20 a bank denom is the adapter's form of, or null. */
export function cw20Of(bank: string, adapter: string): string | null {
  const prefix = `factory/${adapter}/`;
  return bank.startsWith(prefix) ? bank.slice(prefix.length) : null;
}

/** Every form a token has, as the strings another token's forms would collide with. An
 *  `erc20:` denom is its contract, and an adapter denom is its CW20. */
export function formKeys(forms: Forms, adapter: string): string[] {
  const out: string[] = [];
  if (forms.bank) {
    out.push(forms.bank.startsWith("erc20:") ? forms.bank.toLowerCase() : forms.bank);
    if (forms.bank.startsWith("erc20:")) out.push(forms.bank.slice(6).toLowerCase());
    const c = cw20Of(forms.bank, adapter);
    if (c) out.push(c);
  }
  if (forms.evm) out.push(forms.evm.toLowerCase());
  if (forms.cw20) out.push(forms.cw20);
  return out;
}
