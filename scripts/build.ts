// Build a release's files, versioned against the last release.
//
//   node scripts/build.ts --ref <commit sha> [--out dist] [--prev <dir>] [--root <dir>]
//                         [--repo owner/name] [--timestamp <ISO>]
//
// `--ref` is the commit the release is built from: logo URIs name it, so they never move.
// `--prev` holds the last release's mainnet.json and testnet.json (none: this is the first,
// 1.0.0). The version is the last one bumped by the biggest change on either network; when
// nothing changed, nothing is written and `changed=false` goes to GITHUB_OUTPUT.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  buildChoiceList,
  buildTokenList,
  bumped,
  bumpFor,
  describeChanges,
  sha256,
  versionString,
  type Bump,
  type ChoiceList,
  type Version,
} from "../src/build.ts";
import { checkList, readNetwork } from "../src/list.ts";
import { NETWORK_IDS } from "../src/networks.ts";

const { values } = parseArgs({
  options: {
    ref: { type: "string" },
    out: { type: "string", default: "dist" },
    prev: { type: "string" },
    root: { type: "string" },
    repo: { type: "string", default: "choice-exchange/token-list" },
    timestamp: { type: "string" },
  },
});
const root = path.resolve(values.root ?? path.join(import.meta.dirname, ".."));
const ref = values.ref ?? "";
if (!/^[0-9a-f]{40}$/.test(ref)) {
  console.error("--ref: the full commit SHA the release is built from");
  process.exit(2);
}
if (!/^[\w.-]+\/[\w.-]+$/.test(values.repo)) {
  console.error(`--repo: owner/name, not ${JSON.stringify(values.repo)}`);
  process.exit(2);
}

const timestamp = values.timestamp ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const out = path.resolve(values.out);
const rank = { patch: 1, minor: 2, major: 3 } as const;

function readPrev(network: string): ChoiceList | null {
  if (!values.prev) return null;
  const f = path.join(values.prev, `${network}.json`);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as ChoiceList) : null;
}

const inputs = NETWORK_IDS.map((network) => {
  const { files, logos, errors } = readNetwork(root, network);
  const c = checkList(network, files, logos);
  const problems = [...errors, ...c.errors, ...c.reformat.map((f) => `${network}/${f.slug}: not canonical`)];
  if (problems.length) {
    for (const p of problems) console.error(`✗ ${p}`);
    process.exit(1);
  }
  return { network, tokens: c.tokens, logos: new Map(logos.map((l) => [l.name, l.bytes])), prev: readPrev(network) };
});

const zero: Version = { major: 0, minor: 0, patch: 0 };
const last = inputs.map((i) => i.prev?.version).find((v) => v !== undefined) ?? zero;
let bump: Bump | null = null;
for (const i of inputs) {
  // Logo URIs name the commit; the bump ignores them, so any base serves to compare.
  const draft = buildChoiceList({ ...i, version: last, timestamp, logoBase: "" });
  const b = bumpFor(i.prev, draft);
  if (b && (!bump || rank[b] > rank[bump])) bump = b;
}

const gh = process.env["GITHUB_OUTPUT"];
if (!bump) {
  console.log(`unchanged since ${versionString(last)}`);
  if (gh) appendFileSync(gh, "changed=false\n");
  process.exit(0);
}

const version = bumped(last, bump);
const tag = `v${versionString(version)}`;
const logoBase = `https://raw.githubusercontent.com/${values.repo}/${ref}`;
mkdirSync(out, { recursive: true });
const sums: string[] = [];
const write = (name: string, value: object) => {
  const text = JSON.stringify(value, null, 2) + "\n";
  writeFileSync(path.join(out, name), text);
  sums.push(`${sha256(new TextEncoder().encode(text))}  ${name}`);
};
const notes: string[] = [];
for (const i of inputs) {
  const list = buildChoiceList({ ...i, version, timestamp, logoBase });
  write(`${i.network}.json`, list);
  write(`tokenlist.${i.network}.json`, buildTokenList(list));
  const verified = list.tokens.filter((t) => t.tier === "verified").length;
  const changes = describeChanges(i.prev, list);
  notes.push(`### ${i.network}: ${verified} verified, ${list.tokens.length - verified} flagged`, "", ...(changes.length ? changes : ["No change."]), "");
}
writeFileSync(path.join(out, "SHA256SUMS"), sums.join("\n") + "\n");
// The release's notes: its body, not one of its files (the workflow attaches *.json and SHA256SUMS).
writeFileSync(path.join(out, "NOTES.md"), notes.join("\n"));
console.log(`${tag} (${bump})`);
if (gh) appendFileSync(gh, `changed=true\nversion=${versionString(version)}\ntag=${tag}\nbump=${bump}\n`);
