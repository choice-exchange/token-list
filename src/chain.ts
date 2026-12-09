// What the chain says about each listed token, against what its file says.
//
// Every question goes to each of a network's endpoints (two operators). Answers must agree,
// and by default every endpoint must answer: one operator alone never decides. Nothing is
// cached.

import { adapterDenom } from "./forms.ts";
import { NETWORKS, type Network, type NetworkId } from "./networks.ts";
import type { Token } from "./token.ts";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface Finding {
  network: NetworkId;
  slug: string;
  level: "error" | "warning";
  message: string;
}

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 8 * 1024 * 1024;

export class Unanswered extends Error {}
export class Disagreement extends Error {}

/** A 404 or a gRPC NotFound: the chain says there's nothing there. */
const NOT_FOUND = Symbol("not found");

async function readJson(res: Response): Promise<unknown> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_BYTES) throw new Error(`answer of ${len} bytes`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error(`answer of ${buf.length} bytes`);
  return JSON.parse(new TextDecoder().decode(buf));
}

/** Retry pauses: a node a block behind ("header not found") or a 5xx usually clears in seconds. */
const RETRY_MS: readonly number[] = [1_000, 3_000];

/** `f`, tried again after each of `pauses` while it fails. A body that isn't JSON isn't
 *  retried: the endpoint is answering, wrongly. */
async function retried<T>(f: () => Promise<T>, pauses: readonly number[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await f();
    } catch (e) {
      const pause = pauses[attempt];
      if (pause === undefined || e instanceof SyntaxError) throw e;
      await new Promise((r) => setTimeout(r, pause));
    }
  }
}

/** Ask every endpoint; return the answer they agree on. Strict: every endpoint must answer, so
 *  no single operator decides alone. */
async function agreed<T>(
  endpoints: readonly string[],
  ask: (base: string) => Promise<T>,
  what: string,
  opts: ReaderOptions,
): Promise<T> {
  const strict = opts.strict ?? true;
  const results = await Promise.allSettled(endpoints.map((e) => retried(() => ask(e), opts.retryMs ?? RETRY_MS)));
  const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (ok.length === 0 || (strict && ok.length < endpoints.length)) {
    const why = results.flatMap((r, i) => (r.status === "rejected" ? [`${endpoints[i]}: ${(r.reason as Error).message}`] : []));
    throw new Unanswered(`${what}: ${ok.length} of ${endpoints.length} endpoints answered (${why.join("; ")})`);
  }
  const key = (v: T) => JSON.stringify(v, (_k, x) => (typeof x === "symbol" ? String(x) : x));
  if (new Set(ok.map(key)).size > 1) {
    const cut = (s: string) => (s.length > 200 ? s.slice(0, 200) + "…" : s);
    throw new Disagreement(`${what}: endpoints disagree (${ok.map((v) => cut(key(v))).join(" vs ")})`);
  }
  return ok[0]!;
}

export interface ReaderOptions {
  /** Every endpoint must answer every question (the default, and CI's). Off, one that's down
   *  is skipped. */
  strict?: boolean;
  /** Pauses between tries of one question at one endpoint. */
  retryMs?: readonly number[];
}

export class Reader {
  readonly network: Network;
  readonly opts: ReaderOptions;
  readonly #fetch: Fetch;

  constructor(network: NetworkId, fetch: Fetch = globalThis.fetch, opts: ReaderOptions = {}) {
    this.network = NETWORKS[network];
    this.#fetch = fetch;
    this.opts = opts;
  }

  async #get(url: string): Promise<unknown | typeof NOT_FOUND> {
    const res = await this.#fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
    if (res.status === 404) return NOT_FOUND;
    if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
    const body = await readJson(res);
    // The LCD answers some misses with a gRPC error body: code 5 is NotFound.
    if (!res.ok) {
      if (typeof body === "object" && body !== null && (body as { code?: unknown }).code === 5) return NOT_FOUND;
      throw new Error(`HTTP ${res.status}`);
    }
    return body;
  }

  /** A GET on every LCD, read by `pick`, agreed. */
  lcd<T>(path: string, pick: (body: unknown | typeof NOT_FOUND) => T): Promise<T> {
    return agreed(this.network.lcd, async (base) => pick(await this.#get(base + path)), path, this.opts);
  }

  async #rpc(url: string, method: string, params: unknown[]): Promise<{ result?: string; error?: { message?: string } }> {
    const res = await this.#fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await readJson(res)) as { result?: string; error?: { message?: string } };
  }

  /** An eth_call on every one of `rpcs`: the result, or null when the call reverts. */
  ethCall(rpcs: readonly string[], to: string, data: string): Promise<string | null> {
    return agreed(
      rpcs,
      async (url) => {
        const r = await this.#rpc(url, "eth_call", [{ to, data }, "latest"]);
        if (r.error) {
          // A revert is an answer; anything else (rate limits, a node behind) is a failure.
          if (/revert|execution reverted/i.test(r.error.message ?? "")) return null;
          throw new Error(r.error.message ?? "rpc error");
        }
        return typeof r.result === "string" ? r.result : null;
      },
      `eth_call ${to} ${data}`,
      this.opts,
    );
  }

  hasCode(rpcs: readonly string[], address: string): Promise<boolean> {
    return agreed(
      rpcs,
      async (url) => {
        const r = await this.#rpc(url, "eth_getCode", [address, "latest"]);
        if (r.error) throw new Error(r.error.message ?? "rpc error");
        return typeof r.result === "string" && r.result !== "0x" && r.result !== "0x0";
      },
      `eth_getCode ${address}`,
      this.opts,
    );
  }
}

// ── reading answers ──────────────────────────────────────────────────────────

const DECIMALS = "0x313ce567";
const SYMBOL = "0x95d89b41";

/** A uint from a 32-byte word, or null. */
export function abiUint(hex: string | null): number | null {
  if (!hex || !/^0x[0-9a-fA-F]{64}$/.test(hex)) return null;
  const n = BigInt(hex);
  return n <= 255n ? Number(n) : null;
}

/** A symbol() answer: an ABI string, or a bytes32 some old tokens return. */
export function abiString(hex: string | null): string | null {
  if (!hex || !/^0x([0-9a-fA-F]{2})*$/.test(hex) || hex.length < 66) return null;
  const b = Uint8Array.from(hex.slice(2).match(/../g)!.map((x) => parseInt(x, 16)));
  const dec = (bytes: Uint8Array) => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  };
  if (b.length === 32) {
    let end = 32;
    while (end > 0 && b[end - 1] === 0) end--;
    return dec(b.subarray(0, end));
  }
  const word = (at: number) => (at + 32 <= b.length ? Number(BigInt("0x" + hex.slice(2 + at * 2, 2 + (at + 32) * 2))) : -1);
  const off = word(0);
  if (off < 0 || off + 32 > b.length) return null;
  const len = word(off);
  if (len < 0 || off + 32 + len > b.length) return null;
  return dec(b.subarray(off + 32, off + 32 + len));
}

/** The decimals bank metadata states, or null: its `decimals`, else the display unit's
 *  exponent, else the largest. 0 is no answer: the CW20 adapter's denoms and many factory
 *  denoms carry 0 whatever the token is. */
export function metadataDecimals(m: unknown): number | null {
  if (typeof m !== "object" || m === null) return null;
  const md = m as { decimals?: unknown; display?: unknown; denom_units?: unknown };
  const top = Number(md.decimals ?? 0);
  if (Number.isInteger(top) && top > 0) return top;
  const units = Array.isArray(md.denom_units) ? (md.denom_units as { denom?: unknown; exponent?: unknown }[]) : [];
  const display = units.find((u) => typeof md.display === "string" && md.display !== "" && u.denom === md.display);
  const e = Number(display?.exponent ?? Math.max(0, ...units.map((u) => Number(u.exponent ?? 0))));
  return Number.isInteger(e) && e > 0 ? e : null;
}

function metadataSymbol(m: unknown): string | null {
  const s = (m as { symbol?: unknown } | null)?.symbol;
  return typeof s === "string" && s.trim() !== "" ? s.trim() : null;
}

const enc = encodeURIComponent;

// ── the checks ───────────────────────────────────────────────────────────────

/** The spot markets' decimals by denom: one entry per market that names it. */
export async function marketDecimals(r: Reader): Promise<Map<string, { ticker: string; decimals: number }[]>> {
  const markets = await r.lcd("/injective/exchange/v2/spot/markets?status=Active", (b) => {
    if (b === NOT_FOUND) throw new Error("no spot markets endpoint");
    const m = (b as { markets?: unknown }).markets;
    if (!Array.isArray(m)) throw new Error("no markets list");
    return m as { ticker?: string; base_denom?: string; quote_denom?: string; base_decimals?: number; quote_decimals?: number }[];
  });
  const out = new Map<string, { ticker: string; decimals: number }[]>();
  const add = (denom: string | undefined, ticker: string, d: number | undefined) => {
    if (!denom || d === undefined || !Number.isInteger(Number(d))) return;
    out.set(denom, [...(out.get(denom) ?? []), { ticker, decimals: Number(d) }]);
  };
  for (const m of markets) {
    add(m.base_denom, m.ticker ?? "?", m.base_decimals);
    add(m.quote_denom, m.ticker ?? "?", m.quote_decimals);
  }
  return out;
}

interface Said {
  source: string;
  value: number | string;
  /** A copy of another record (bank metadata, a market's setup, a pair's decimals() over bank
   *  metadata), where a 0 means "not set" rather than the token's own answer. */
  mirror?: boolean;
}

/** Text from the chain, for a message: quoted, control characters escaped, at most 64
 *  characters. The step summary escapes markdown on top of this. */
export function show(s: string): string {
  return JSON.stringify(s.length > 64 ? s.slice(0, 64) + "…" : s);
}

/** Check one token against the chain. */
export async function checkToken(
  r: Reader,
  t: Token,
  markets: Map<string, { ticker: string; decimals: number }[]>,
): Promise<Finding[]> {
  const out: Finding[] = [];
  const error = (message: string) => out.push({ network: t.network, slug: t.slug, level: "error", message });
  const warn = (message: string) => out.push({ network: t.network, slug: t.slug, level: "warning", message });
  const decimals: Said[] = [];
  const symbols: Said[] = [];
  const net = r.network;
  const { bank, evm, cw20 } = t.forms;

  // Whether any exists. Not the amount: two endpoints a block apart see different supplies.
  const exists = (denom: string) =>
    r.lcd(`/cosmos/bank/v1beta1/supply/by_denom?denom=${enc(denom)}`, (b) => {
      if (b === NOT_FOUND) return false;
      const a = (b as { amount?: { amount?: unknown } }).amount?.amount;
      if (typeof a !== "string" || !/^\d+$/.test(a)) throw new Error("no supply amount");
      return BigInt(a) > 0n;
    });
  const metadataOf = (denom: string) =>
    r.lcd(`/cosmos/bank/v1beta1/denoms_metadata_by_query_string?denom=${enc(denom)}`, (b) =>
      b === NOT_FOUND ? null : ((b as { metadata?: unknown }).metadata ?? null),
    );
  const pairOfDenom = (denom: string) =>
    r.lcd(`/injective/erc20/v1beta1/token_pair_by_denom?bank_denom=${enc(denom)}`, (b) => {
      if (b === NOT_FOUND) return null;
      const a = (b as { token_pair?: { erc20_address?: unknown } | null }).token_pair?.erc20_address;
      return typeof a === "string" && a !== "" ? a : null;
    });
  const pairOfErc20 = (address: string) =>
    r.lcd(`/injective/erc20/v1beta1/token_pair_by_erc20_address?erc20_address=${enc(address)}`, (b) => {
      if (b === NOT_FOUND) return null;
      const d = (b as { token_pair?: { bank_denom?: unknown } | null }).token_pair?.bank_denom;
      return typeof d === "string" && d !== "" ? d : null;
    });

  const bankFacts = async (denom: string, label: string) => {
    if (!(await exists(denom))) {
      error(`${label}: ${denom} has no supply on chain (is it spelt as the chain spells it?)`);
      return;
    }
    const m = await metadataOf(denom);
    const d = metadataDecimals(m);
    if (d !== null) decimals.push({ source: "bank metadata", value: d, mirror: true });
    const s = metadataSymbol(m);
    if (s !== null) symbols.push({ source: "bank metadata", value: s });
    for (const mk of markets.get(denom) ?? []) decimals.push({ source: `the ${show(mk.ticker)} market`, value: mk.decimals, mirror: true });
    const pair = await pairOfDenom(denom);
    if (pair && !evm) error(`forms.evm: the chain pairs ${denom} with the ERC20 ${show(pair)}; list it`);
    else if (pair && evm && pair.toLowerCase() !== evm.toLowerCase()) {
      error(`forms.evm: the chain pairs ${denom} with ${show(pair)}, not ${evm}`);
    } else if (!pair && evm) error(`forms.evm: the chain pairs no ERC20 with ${denom}`);
  };

  try {
    if (cw20) {
      const q = Buffer.from(JSON.stringify({ token_info: {} })).toString("base64");
      const info = await r.lcd(`/cosmwasm/wasm/v1/contract/${cw20}/smart/${enc(q)}`, (b) =>
        b === NOT_FOUND ? null : ((b as { data?: { decimals?: unknown; symbol?: unknown } }).data ?? null),
      );
      if (!info) error(`forms.cw20: ${cw20} doesn't answer a CW20's token_info`);
      else {
        if (Number.isInteger(info.decimals)) decimals.push({ source: "the CW20's token_info", value: info.decimals as number });
        if (typeof info.symbol === "string") symbols.push({ source: "the CW20's token_info", value: info.symbol });
      }
      // Its bank form, the adapter's denom: listed once anyone has wrapped some.
      const ad = adapterDenom(net.cw20Adapter, cw20);
      const held = await exists(ad);
      if (held || bank || evm) {
        if (!bank) error(`forms.bank: the CW20 adapter holds some as ${ad}; list it`);
        else {
          const pair = await pairOfDenom(ad);
          if (pair && !evm) error(`forms.evm: the chain pairs ${ad} with the ERC20 ${show(pair)}; list it`);
          else if (pair && evm && pair.toLowerCase() !== evm.toLowerCase()) error(`forms.evm: the chain pairs ${ad} with ${show(pair)}, not ${evm}`);
          else if (!pair && evm) error(`forms.evm: the chain pairs no ERC20 with ${ad}`);
          // The adapter's metadata says 0 until someone copies the CW20's in; a value it
          // does state must still agree.
          const d = metadataDecimals(await metadataOf(ad));
          if (d !== null) decimals.push({ source: "the adapter denom's bank metadata", value: d, mirror: true });
        }
      }
    } else if (bank && !bank.startsWith("erc20:")) {
      await bankFacts(bank, "forms.bank");
      if (bank.startsWith("peggy0x")) {
        const d = abiUint(await r.ethCall(net.peggyRpc, bank.slice(5), DECIMALS));
        if (d !== null) decimals.push({ source: `the bridged contract on ${net.id === "mainnet" ? "Ethereum" : "Sepolia"}`, value: d });
      }
    } else if (evm) {
      // Born on the EVM: the bank holds it as erc20:{address} once x/erc20 registers it.
      const d = await pairOfErc20(evm);
      if (d && !bank) error(`forms.bank: the chain lets the bank hold it as ${show(d)}; list it`);
      else if (!d && bank) error(`forms.bank: the chain has no bank denom for ${evm}`);
      else if (d && bank && d !== bank) error(`forms.bank: the chain spells it ${show(d)}`);
    }

    if (evm) {
      if (!(await r.hasCode(net.evmRpc, evm))) error(`forms.evm: no contract at ${evm} on Injective EVM`);
      else {
        const d = abiUint(await r.ethCall(net.evmRpc, evm, DECIMALS));
        if (d === null) error(`forms.evm: ${evm} doesn't answer decimals()`);
        // A bank or CW20 token's ERC20 is x/erc20's pair, whose decimals() reads bank metadata.
        else decimals.push({ source: "the ERC20's decimals()", value: d, mirror: t.origin !== "erc20" });
        const s = abiString(await r.ethCall(net.evmRpc, evm, SYMBOL));
        if (s) symbols.push({ source: "the ERC20's symbol()", value: s });
      }
    }
  } catch (e) {
    error(`the chain couldn't be read: ${(e as Error).message}`);
    return out;
  }

  if (t.decimals !== undefined) {
    // A 0 from a copy (a market set up with 0, a pair's decimals() over bank metadata that
    // states none) is the chain's defect, not the file's: said, not failed. A 0 from the
    // token's own contract is its answer, and must match.
    const unset = (s: Said) => s.mirror === true && s.value === 0 && t.decimals !== 0;
    const stated = decimals.filter((s) => !unset(s));
    for (const s of decimals) {
      if (unset(s)) warn(`decimals: ${s.source} says 0; apps that read it show amounts wrongly`);
      else if (s.value !== t.decimals) error(`decimals: listed as ${t.decimals}, but ${s.source} says ${s.value}`);
    }
    if (stated.length === 0 && !t.decimalsNote) {
      error("decimals: no chain source states them; say where they come from in decimalsNote");
    }
    if (stated.length > 0 && t.decimalsNote) {
      warn(`decimalsNote: not needed, ${[...new Set(stated.map((s) => s.source))].join(" and ")} states them`);
    }
  }
  if (t.tier === "verified" && symbols.length > 0 && !symbols.some((s) => symbolMatches(t.symbol, String(s.value)))) {
    warn(`symbol: listed as ${t.symbol}; ${symbols.map((s) => `${s.source} says ${show(String(s.value))}`).join(", ")}`);
  }
  return out;
}

/** Whether the chain's symbol names the listed one: equal ignoring case, or its base unit
 *  (`uatom`, `aevmos`), or a denom path that ends in it (`factory/…/astro`). */
export function symbolMatches(listed: string, chain: string): boolean {
  const l = listed.toLowerCase();
  const c = chain.toLowerCase().split("/").pop()!;
  return c === l || c === `u${l}` || c === `a${l}`;
}

/** Run `f` over `items`, `n` at a time. */
export async function pool<T, R>(items: readonly T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  if (!Number.isInteger(n) || n < 1) throw new Error(`concurrency must be a whole number from 1: ${n}`);
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!);
      }
    }),
  );
  return out;
}
