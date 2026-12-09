// A network's whole list: every token file and logo, and the checks that need more than one
// file. Nothing here reads the chain; `chain.ts` does.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { formKeys } from "./forms.ts";
import { logoProblem } from "./logo.ts";
import { NETWORKS, type NetworkId } from "./networks.ts";
import { lookalikeKey } from "./symbols.ts";
import { canonical, readToken, type Token } from "./token.ts";

export interface SourceFile {
  /** The file name without `.json`. */
  slug: string;
  text: string;
}

export interface LogoFile {
  name: string;
  bytes: Uint8Array;
}

export interface Checked {
  tokens: Token[];
  errors: string[];
  /** Files whose text isn't canonical, with the canonical text (`--write` puts it there). */
  reformat: { slug: string; text: string }[];
}

/** Check one network's files and logos. */
export function checkList(network: NetworkId, files: readonly SourceFile[], logos: readonly LogoFile[]): Checked {
  const errors: string[] = [];
  const reformat: Checked["reformat"] = [];
  const tokens: Token[] = [];
  const at = (slug: string, msg: string) => errors.push(`${network}/${slug}: ${msg}`);

  for (const f of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(f.text);
    } catch (e) {
      at(f.slug, `not JSON (${(e as Error).message})`);
      continue;
    }
    const { token, errors: e } = readToken(network, f.slug, raw, NETWORKS[network].cw20Adapter);
    errors.push(...e);
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      const want = canonical(raw as Record<string, unknown>);
      if (want !== f.text) reformat.push({ slug: f.slug, text: want });
    }
    if (token) tokens.push(token);
  }

  const bySlug = new Map(tokens.map((t) => [t.slug, t]));

  // One id, one form: a form named by two files would make two tokens of one.
  const owner = new Map<string, string>();
  for (const t of tokens) {
    for (const k of new Set([t.id.toLowerCase(), ...formKeys(t.forms, NETWORKS[network].cw20Adapter)])) {
      const prev = owner.get(k);
      if (prev && prev !== t.slug) at(t.slug, `${k} is also ${prev}'s`);
      else owner.set(k, t.slug);
    }
  }

  for (const t of tokens) {
    if (t.wraps !== undefined) {
      const w = bySlug.get(t.wraps);
      if (!w || w.tier !== "verified") at(t.slug, `wraps: ${t.wraps} isn't a verified token here`);
    }
    if (t.impersonates !== undefined) {
      const w = bySlug.get(t.impersonates);
      if (!w || w.tier !== "verified") at(t.slug, `impersonates: ${t.impersonates} isn't a verified token here`);
    }
  }

  // Verified tokens that could be taken for each other name each other: a symbol or name that
  // reads the same, or one CoinGecko id (one price). Neither can then be added quietly.
  const verified = tokens.filter((t) => t.tier === "verified");
  const keys = (t: Token) => [
    `symbol:${lookalikeKey(t.symbol)}`,
    ...(t.name ? [`name:${lookalikeKey(t.name)}`] : []),
    ...(t.coingeckoId ? [`coingecko:${t.coingeckoId}`] : []),
  ];
  const holders = new Map<string, Token[]>();
  for (const t of verified) for (const k of keys(t)) holders.set(k, [...(holders.get(k) ?? []), t]);
  for (const t of verified) {
    const why = new Map<string, string[]>();
    for (const k of keys(t)) {
      for (const o of holders.get(k)!) {
        if (o !== t) why.set(o.slug, [...(why.get(o.slug) ?? []), k.slice(0, k.indexOf(":"))]);
      }
    }
    const want = [...why.keys()].sort();
    const have = [...(t.alike ?? [])].sort();
    if (want.join() !== have.join()) {
      at(
        t.slug,
        want.length === 0
          ? "alike: no other verified token reads like this one; remove it"
          : `alike: list exactly ${want.map((w) => `${w} (same ${why.get(w)!.join(", ")})`).join(", ")} (has ${have.join(", ") || "none"})`,
      );
    }
  }

  // Logos: each one a token's, each token's present and sound.
  const logoNames = new Set(logos.map((l) => l.name));
  const wanted = new Set<string>();
  for (const t of tokens) {
    if (t.logo === undefined) continue;
    wanted.add(t.logo);
    if (!logoNames.has(t.logo)) at(t.slug, `logo: logos/${network}/${t.logo} is missing`);
  }
  for (const l of logos) {
    if (!wanted.has(l.name)) {
      errors.push(`logos/${network}/${l.name}: no token names it`);
      continue;
    }
    const bad = logoProblem(l.name, l.bytes);
    if (bad) errors.push(`logos/${network}/${bad}`);
  }

  tokens.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return { tokens, errors, reformat };
}

/** Read a network's files from the repo at `root`. */
export function readNetwork(root: string, network: NetworkId): { files: SourceFile[]; logos: LogoFile[]; errors: string[] } {
  const errors: string[] = [];
  const tdir = path.join(root, "tokens", network);
  const ldir = path.join(root, "logos", network);
  const files: SourceFile[] = [];
  for (const name of listDir(tdir).sort()) {
    if (!name.endsWith(".json")) {
      errors.push(`tokens/${network}/${name}: only .json files go here`);
      continue;
    }
    files.push({ slug: name.slice(0, -5), text: readFileSync(path.join(tdir, name), "utf8") });
  }
  const logos: LogoFile[] = listDir(ldir)
    .sort()
    .map((name) => ({ name, bytes: new Uint8Array(readFileSync(path.join(ldir, name))) }));
  return { files, logos, errors };
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => d.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

/** Read and check a network from the repo at `root`. */
export function loadNetwork(root: string, network: NetworkId): Checked {
  const { files, logos, errors } = readNetwork(root, network);
  const c = checkList(network, files, logos);
  return { ...c, errors: [...errors, ...c.errors] };
}
