// One token file: `tokens/<network>/<slug>.json`. Read strictly: an unknown key is an error, so
// a misspelt field fails the check instead of being dropped.

import { identify, type Forms, type Origin } from "./forms.ts";
import type { NetworkId } from "./networks.ts";

export const TIERS = ["verified", "flagged"] as const;
export type Tier = (typeof TIERS)[number];

export const TAGS = ["stablecoin", "wrapped", "bridged", "liquid-staking", "launchpad"] as const;
export type Tag = (typeof TAGS)[number];

export const LINK_KEYS = ["website", "twitter", "telegram", "discord"] as const;
export type LinkKey = (typeof LINK_KEYS)[number];

/** A file's fields, in the order the canonical form writes them. */
export const FIELD_ORDER = [
  "$schema",
  "tier",
  "symbol",
  "name",
  "decimals",
  "decimalsNote",
  "forms",
  "logo",
  "coingeckoId",
  "wraps",
  "tags",
  "links",
  "description",
  "alike",
  "impersonates",
  "reason",
] as const;

const FORM_ORDER = ["bank", "evm", "cw20"] as const;

export interface TokenFile {
  tier: Tier;
  /** What the token is called in lists. */
  symbol: string;
  name?: string;
  decimals?: number;
  /** Where the decimals come from, when no chain source states them. */
  decimalsNote?: string;
  forms: Forms;
  /** The logo's file name in `logos/<network>/`: `<slug>.png` or `<slug>.webp`. */
  logo?: string;
  coingeckoId?: string;
  /** The slug of the token this one wraps (WINJ wraps INJ). */
  wraps?: string;
  tags?: Tag[];
  links?: Partial<Record<LinkKey, string>>;
  description?: string;
  /** The slugs of the other verified tokens this one could be taken for: a symbol or name that
   *  reads the same, or the same CoinGecko id. */
  alike?: string[];
  /** Flagged: the slug of the verified token it passes for. */
  impersonates?: string;
  /** Flagged: why. */
  reason?: string;
}

export interface Token extends TokenFile {
  network: NetworkId;
  slug: string;
  id: string;
  origin: Origin;
}

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MAX = 40;

/** Letters, digits and . _ + -: a symbol shows the same in every font, and is safe in any list. */
const SYMBOL = /^[A-Za-z0-9._+-]{1,20}$/;
/** Token Lists' name pattern: Latin letters (with Latin-1 accents), digits, spaces and a few
 *  marks. No emoji, no other scripts: a name reads the same everywhere. */
const NAME = /^[ \w.'+\-%/À-ÖØ-öø-ÿ:&[\]()]+$/;
/** Control, format (bidi overrides, zero-width), line and paragraph separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const LINK_HOSTS: Readonly<Record<LinkKey, readonly string[] | null>> = {
  website: null,
  twitter: ["x.com", "twitter.com"],
  telegram: ["t.me"],
  discord: ["discord.gg", "discord.com"],
};

function text(v: unknown, field: string, max: number, errors: string[]): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.length === 0) {
    errors.push(`${field}: a non-empty string`);
    return undefined;
  }
  if (v !== v.trim()) errors.push(`${field}: no leading or trailing spaces`);
  if (HIDDEN.test(v)) errors.push(`${field}: no control or invisible characters`);
  if ([...v].length > max) errors.push(`${field}: at most ${max} characters`);
  return v;
}

function httpsUrl(v: string, hosts: readonly string[] | null): string | null {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return "not a URL";
  }
  if (u.protocol !== "https:") return "https only";
  if (u.username || u.password) return "no user or password in the URL";
  if (hosts && !hosts.includes(u.hostname)) return `on ${hosts.join(" or ")}`;
  return null;
}

/** A file's token, read strictly. `errors` says what's wrong; the token is null when any is. */
export function readToken(
  network: NetworkId,
  slug: string,
  raw: unknown,
  adapter: string,
): { token: Token | null; errors: string[] } {
  const errors: string[] = [];
  const fail = () => ({ token: null, errors: errors.map((e) => `${network}/${slug}: ${e}`) });
  if (!SLUG.test(slug) || slug.length > SLUG_MAX) {
    errors.push(`the file name is lowercase a-z, 0-9 and single dashes, at most ${SLUG_MAX} characters`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    errors.push("not a JSON object");
    return fail();
  }
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!(FIELD_ORDER as readonly string[]).includes(k)) errors.push(`unknown field "${k}"`);
  }

  const tier = o["tier"];
  if (!(TIERS as readonly unknown[]).includes(tier)) errors.push(`tier: one of ${TIERS.join(", ")}`);

  const symbol = o["symbol"];
  if (typeof symbol !== "string" || !SYMBOL.test(symbol)) {
    errors.push("symbol: 1-20 of A-Z a-z 0-9 . _ + -");
  }

  const name = text(o["name"], "name", 60, errors);
  if (name !== undefined && !NAME.test(name)) {
    errors.push("name: letters, digits, spaces and . ' + - % / : & [ ] ( ) only (what Token Lists allows)");
  }
  const decimalsNote = text(o["decimalsNote"], "decimalsNote", 280, errors);
  const description = text(o["description"], "description", 280, errors);
  const reason = text(o["reason"], "reason", 280, errors);

  const decimals = o["decimals"];
  if (decimals !== undefined && (!Number.isInteger(decimals) || (decimals as number) < 0 || (decimals as number) > 36)) {
    errors.push("decimals: a whole number from 0 to 36");
  }

  const forms: Forms = {};
  const rf = o["forms"];
  if (typeof rf !== "object" || rf === null || Array.isArray(rf)) {
    errors.push("forms: an object with bank, evm and/or cw20");
  } else {
    for (const [k, v] of Object.entries(rf)) {
      if (!(FORM_ORDER as readonly string[]).includes(k)) errors.push(`forms: unknown form "${k}"`);
      else if (typeof v !== "string") errors.push(`forms.${k}: a string`);
      else forms[k as keyof Forms] = v;
    }
  }
  const ident = identify(forms, adapter);
  if ("error" in ident) errors.push(ident.error);

  const logo = o["logo"];
  if (logo !== undefined && (typeof logo !== "string" || (logo !== `${slug}.png` && logo !== `${slug}.webp`))) {
    errors.push(`logo: the file name, ${slug}.png or ${slug}.webp`);
  }

  const coingeckoId = o["coingeckoId"];
  if (coingeckoId !== undefined && (typeof coingeckoId !== "string" || !/^[a-z0-9-]{1,100}$/.test(coingeckoId))) {
    errors.push("coingeckoId: CoinGecko's API id (a-z, 0-9, -)");
  }

  const slugField = (field: string): string | undefined => {
    const v = o[field];
    if (v === undefined) return undefined;
    if (typeof v !== "string" || !SLUG.test(v)) errors.push(`${field}: another token's file name, without .json`);
    else if (v === slug) errors.push(`${field}: not this token`);
    return typeof v === "string" ? v : undefined;
  };
  const wraps = slugField("wraps");
  const impersonates = slugField("impersonates");

  let tags: Tag[] | undefined;
  if (o["tags"] !== undefined) {
    const t = o["tags"];
    if (!Array.isArray(t) || t.length === 0 || t.some((x) => !(TAGS as readonly unknown[]).includes(x))) {
      errors.push(`tags: a list of ${TAGS.join(", ")}`);
    } else if (new Set(t).size !== t.length) {
      errors.push("tags: each once");
    } else {
      tags = t as Tag[];
    }
  }

  let links: Partial<Record<LinkKey, string>> | undefined;
  if (o["links"] !== undefined) {
    const l = o["links"];
    if (typeof l !== "object" || l === null || Array.isArray(l) || Object.keys(l).length === 0) {
      errors.push(`links: an object with ${LINK_KEYS.join(", ")}`);
    } else {
      links = {};
      for (const [k, v] of Object.entries(l)) {
        if (!(LINK_KEYS as readonly string[]).includes(k)) {
          errors.push(`links: unknown link "${k}"`);
          continue;
        }
        const key = k as LinkKey;
        const bad = typeof v === "string" ? httpsUrl(v, LINK_HOSTS[key]) : "a string";
        if (bad) errors.push(`links.${key}: ${bad}`);
        else links[key] = v as string;
      }
    }
  }

  let alike: string[] | undefined;
  if (o["alike"] !== undefined) {
    const s = o["alike"];
    if (!Array.isArray(s) || s.length === 0 || s.some((x) => typeof x !== "string" || !SLUG.test(x) || x === slug)) {
      errors.push("alike: a list of other tokens' file names");
    } else if (new Set(s).size !== s.length) {
      errors.push("alike: each once");
    } else {
      alike = s as string[];
    }
  }
  // Test networks stay unpriced: a testnet token is never priced as its mainnet namesake.
  if (network === "testnet" && o["coingeckoId"] !== undefined) errors.push("coingeckoId: none on testnet");

  if (tier === "verified") {
    if (name === undefined) errors.push("name: a verified token has a name");
    if (decimals === undefined) errors.push("decimals: a verified token says its decimals");
    for (const f of ["impersonates", "reason"]) {
      if (o[f] !== undefined) errors.push(`${f}: only for a flagged token`);
    }
  }
  if (tier === "flagged") {
    if (reason === undefined) errors.push("reason: say why the token is flagged");
    for (const f of ["logo", "coingeckoId", "wraps", "tags", "links", "description", "alike"]) {
      if (o[f] !== undefined) errors.push(`${f}: a flagged token has none (nothing that dresses it up)`);
    }
  }

  if (errors.length > 0 || "error" in ident) return fail();
  const token: Token = { network, slug, id: ident.id, origin: ident.origin, tier: tier as Tier, symbol: symbol as string, forms };
  if (name !== undefined) token.name = name;
  if (decimals !== undefined) token.decimals = decimals as number;
  if (decimalsNote !== undefined) token.decimalsNote = decimalsNote;
  if (logo !== undefined) token.logo = logo as string;
  if (coingeckoId !== undefined) token.coingeckoId = coingeckoId as string;
  if (wraps !== undefined) token.wraps = wraps;
  if (tags !== undefined) token.tags = tags;
  if (links !== undefined) token.links = links;
  if (description !== undefined) token.description = description;
  if (alike !== undefined) token.alike = alike;
  if (impersonates !== undefined) token.impersonates = impersonates;
  if (reason !== undefined) token.reason = reason;
  return { token, errors: [] };
}

/** The file's canonical text: fields in FIELD_ORDER, forms and links in their order, sorted
 *  lists, two-space indent, a final newline. The check fails on any other spelling, so diffs
 *  show only what changed. */
export function canonical(raw: Record<string, unknown>): string {
  const out: Record<string, unknown> = {};
  for (const k of FIELD_ORDER) {
    const v = raw[k];
    if (v === undefined) continue;
    if (k === "forms" && typeof v === "object" && v !== null) {
      const f: Record<string, unknown> = {};
      for (const fk of FORM_ORDER) if ((v as Record<string, unknown>)[fk] !== undefined) f[fk] = (v as Record<string, unknown>)[fk];
      out[k] = f;
    } else if (k === "links" && typeof v === "object" && v !== null) {
      const l: Record<string, unknown> = {};
      for (const lk of LINK_KEYS) if ((v as Record<string, unknown>)[lk] !== undefined) l[lk] = (v as Record<string, unknown>)[lk];
      out[k] = l;
    } else if ((k === "tags" || k === "alike") && Array.isArray(v)) {
      out[k] = [...v].sort();
    } else {
      out[k] = v;
    }
  }
  for (const k of Object.keys(raw)) if (!(k in out)) out[k] = raw[k];
  return JSON.stringify(out, null, 2) + "\n";
}
