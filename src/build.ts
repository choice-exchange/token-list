// What a release publishes for each network: Choice's list (every form, flagged tokens too)
// and a Token Lists file (tokenlists.org) of the verified ERC20s, for EVM apps.

import { createHash } from "node:crypto";

import { NETWORKS, type NetworkId } from "./networks.ts";
import type { LinkKey, Tag, Tier, Token } from "./token.ts";
import type { Forms, Origin } from "./forms.ts";

export interface Version {
  major: number;
  minor: number;
  patch: number;
}

export interface ListedToken {
  id: string;
  slug: string;
  origin: Origin;
  tier: Tier;
  symbol: string;
  name?: string;
  decimals?: number;
  forms: Forms;
  logoURI?: string;
  /** The logo file's SHA-256, so an app can check the bytes it fetched. */
  logoSha256?: string;
  coingeckoId?: string;
  /** The id of the token this one wraps. */
  wraps?: string;
  tags?: Tag[];
  links?: Partial<Record<LinkKey, string>>;
  description?: string;
  /** Flagged: the id of the verified token it passes for. */
  impersonates?: string;
  reason?: string;
}

export interface ChoiceList {
  name: string;
  network: NetworkId;
  chainId: string;
  evmChainId: number;
  version: Version;
  timestamp: string;
  tokens: ListedToken[];
}

export function versionString(v: Version): string {
  return `${v.major}.${v.minor}.${v.patch}`;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface BuildInput {
  network: NetworkId;
  tokens: readonly Token[];
  /** Logo bytes by file name. */
  logos: ReadonlyMap<string, Uint8Array>;
  version: Version;
  timestamp: string;
  /** Where a release's logos are served from, by commit: `{base}/logos/<network>/<file>`. */
  logoBase: string;
}

export function buildChoiceList(i: BuildInput): ChoiceList {
  const idOf = new Map(i.tokens.map((t) => [t.slug, t.id]));
  const tokens = i.tokens.map((t): ListedToken => {
    const o = { id: t.id, slug: t.slug, origin: t.origin, tier: t.tier, symbol: t.symbol } as ListedToken;
    if (t.name !== undefined) o.name = t.name;
    if (t.decimals !== undefined) o.decimals = t.decimals;
    o.forms = { ...t.forms };
    if (t.logo !== undefined) {
      o.logoURI = `${i.logoBase}/logos/${i.network}/${t.logo}`;
      const b = i.logos.get(t.logo);
      if (!b) throw new Error(`${t.slug}: logo ${t.logo} missing`);
      o.logoSha256 = sha256(b);
    }
    if (t.coingeckoId !== undefined) o.coingeckoId = t.coingeckoId;
    if (t.wraps !== undefined) o.wraps = idOf.get(t.wraps)!;
    if (t.tags !== undefined) o.tags = [...t.tags];
    if (t.links !== undefined) o.links = { ...t.links };
    if (t.description !== undefined) o.description = t.description;
    if (t.impersonates !== undefined) o.impersonates = idOf.get(t.impersonates)!;
    if (t.reason !== undefined) o.reason = t.reason;
    return o;
  });
  tokens.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const net = NETWORKS[i.network];
  return {
    name: `Choice ${i.network}`,
    network: i.network,
    chainId: net.chainId,
    evmChainId: net.evmChainId,
    version: i.version,
    timestamp: i.timestamp,
    tokens,
  };
}

// Token Lists' tag ids are word characters, at most 10.
const TOKENLIST_TAGS: Readonly<Record<Tag, { id: string; name: string; description: string }>> = {
  stablecoin: { id: "stablecoin", name: "Stablecoin", description: "Tracks the price of a fiat currency." },
  wrapped: { id: "wrapped", name: "Wrapped", description: "Another token held one for one." },
  bridged: { id: "bridged", name: "Bridged", description: "Brought from another chain by a bridge." },
  "liquid-staking": { id: "lst", name: "Liquid staking", description: "Staked INJ or another staked coin, transferable." },
  launchpad: { id: "launchpad", name: "Launchpad", description: "Launched on a launchpad." },
};

export interface TokenListsToken {
  chainId: number;
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logoURI?: string;
  tags?: string[];
  extensions?: Record<string, string>;
}

/** The verified tokens with an ERC20 on Injective EVM, in the Token Lists format. */
export function buildTokenList(list: ChoiceList): object {
  const used = new Set<Tag>();
  const tokens: TokenListsToken[] = [];
  for (const t of list.tokens) {
    if (t.tier !== "verified" || !t.forms.evm || t.name === undefined || t.decimals === undefined) continue;
    const o: TokenListsToken = { chainId: list.evmChainId, address: t.forms.evm, name: t.name, symbol: t.symbol, decimals: t.decimals };
    if (t.logoURI) o.logoURI = t.logoURI;
    if (t.tags?.length) {
      o.tags = t.tags.map((g) => TOKENLIST_TAGS[g].id);
      t.tags.forEach((g) => used.add(g));
    }
    const ext: Record<string, string> = {};
    if (t.forms.bank) ext["bankDenom"] = t.forms.bank;
    if (t.forms.cw20) ext["cw20"] = t.forms.cw20;
    if (t.coingeckoId) ext["coingeckoId"] = t.coingeckoId;
    if (Object.keys(ext).length) o.extensions = ext;
    tokens.push(o);
  }
  tokens.sort((a, b) => (a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1));
  const tags: Record<string, { name: string; description: string }> = {};
  for (const g of [...used].sort()) tags[TOKENLIST_TAGS[g].id] = { name: TOKENLIST_TAGS[g].name, description: TOKENLIST_TAGS[g].description };
  return {
    name: list.network === "mainnet" ? "Choice" : "Choice Testnet",
    timestamp: list.timestamp,
    version: list.version,
    keywords: ["choice", "injective"],
    ...(Object.keys(tags).length ? { tags } : {}),
    tokens,
  };
}

// ── versions ────────────────────────────────────────────────────────────────

export type Bump = "major" | "minor" | "patch";

/** What changed between two releases of a network's list, as a version bump: the list's own
 *  name or chain, a token gone, or one whose id, forms, decimals, tier or origin changed,
 *  breaks whoever relied on it (major); a token added is minor; anything else is a patch.
 *  Null when nothing changed. */
export function bumpFor(prev: ChoiceList | null, next: ChoiceList): Bump | null {
  if (!prev) return "major";
  if (prev.name !== next.name || prev.network !== next.network || prev.chainId !== next.chainId || prev.evmChainId !== next.evmChainId) {
    return "major";
  }
  const was = new Map(prev.tokens.map((t) => [t.id, t]));
  const now = new Map(next.tokens.map((t) => [t.id, t]));
  let bump: Bump | null = null;
  const raise = (b: Bump) => {
    const rank = { patch: 1, minor: 2, major: 3 };
    if (!bump || rank[b] > rank[bump]) bump = b;
  };
  for (const [id, p] of was) {
    const n = now.get(id);
    if (!n) {
      raise("major");
      continue;
    }
    if (n.origin !== p.origin || n.tier !== p.tier || n.decimals !== p.decimals || JSON.stringify(n.forms) !== JSON.stringify(p.forms)) {
      raise("major");
      continue;
    }
    // The logo's URI moves with every release's commit; its bytes are what can change.
    const strip = (t: ListedToken) => JSON.stringify({ ...t, logoURI: undefined });
    if (strip(n) !== strip(p)) raise("patch");
  }
  for (const id of now.keys()) if (!was.has(id)) raise("minor");
  return bump;
}

/** A release's notes for one network: each token added, removed or changed, by slug. */
export function describeChanges(prev: ChoiceList | null, next: ChoiceList): string[] {
  if (!prev) return ["First release."];
  const was = new Map(prev.tokens.map((t) => [t.id, t]));
  const now = new Map(next.tokens.map((t) => [t.id, t]));
  const code = (s: string) => `\`${s.replace(/`/g, "")}\``;
  const name = (t: ListedToken) => `${code(t.slug)} ${code(t.symbol)} (${t.tier})`;
  const out: string[] = [];
  for (const [id, t] of now) if (!was.has(id)) out.push(`- Added ${name(t)}`);
  for (const [id, t] of was) if (!now.has(id)) out.push(`- Removed ${name(t)}`);
  for (const [id, n] of now) {
    const p = was.get(id);
    if (!p) continue;
    const fields = (Object.keys({ ...p, ...n }) as (keyof ListedToken)[]).filter(
      (k) => k !== "logoURI" && JSON.stringify(p[k]) !== JSON.stringify(n[k]),
    );
    if (fields.length) out.push(`- Changed ${name(n)}: ${fields.map((f) => (f === "logoSha256" ? "logo" : f)).join(", ")}`);
  }
  return out;
}

export function bumped(v: Version, b: Bump): Version {
  if (b === "major") return { major: v.major + 1, minor: 0, patch: 0 };
  if (b === "minor") return { major: v.major, minor: v.minor + 1, patch: 0 };
  return { major: v.major, minor: v.minor, patch: v.patch + 1 };
}
