// Check listed tokens against the chain: forms, pairs and decimals.
//
//   node scripts/check-chain.ts                       every token on both networks
//   node scripts/check-chain.ts --since origin/main   the token files changed since a ref
//   node scripts/check-chain.ts --only mainnet/usdt,testnet/inj
//   node scripts/check-chain.ts --root <dir>          another checkout's files, these rules
//   node scripts/check-chain.ts --lenient             one endpoint down is skipped (local use)
//
// Errors fail the run. Warnings (a listed symbol the chain spells differently, a note no longer
// needed) are printed for the reviewer.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { checkToken, marketDecimals, pool, Reader, type Finding } from "../src/chain.ts";
import { loadNetwork } from "../src/list.ts";
import { NETWORK_IDS } from "../src/networks.ts";

const { values } = parseArgs({
  options: {
    since: { type: "string" },
    only: { type: "string" },
    root: { type: "string" },
    concurrency: { type: "string", default: "6" },
    lenient: { type: "boolean", default: false },
  },
});
const root = path.resolve(values.root ?? path.join(import.meta.dirname, ".."));
const concurrency = Number(values.concurrency);

let wanted: Set<string> | null = null;
if (values.since !== undefined) {
  if (!/^[\w./-]+$/.test(values.since) || values.since.startsWith("-")) {
    console.error(`--since: not a ref: ${JSON.stringify(values.since)}`);
    process.exit(2);
  }
  const out = execFileSync("git", ["diff", "--name-only", "--diff-filter=AMR", `${values.since}...HEAD`, "--", "tokens/"], {
    cwd: root,
    encoding: "utf8",
  });
  wanted = new Set(
    out
      .split("\n")
      .map((f) => /^tokens\/([a-z]+)\/([a-z0-9-]+)\.json$/.exec(f.trim()))
      .flatMap((m) => (m ? [`${m[1]}/${m[2]}`] : [])),
  );
}
if (values.only !== undefined) wanted = new Set(values.only.split(",").map((s) => s.trim()));

const findings: Finding[] = [];
let checked = 0;
for (const network of NETWORK_IDS) {
  const list = loadNetwork(root, network);
  if (list.errors.length) {
    console.error(`${network}: the files don't validate; run npm run validate first`);
    process.exit(1);
  }
  const tokens = list.tokens.filter((t) => !wanted || wanted.has(`${network}/${t.slug}`));
  if (tokens.length === 0) continue;
  const r = new Reader(network, globalThis.fetch, { strict: !values.lenient });
  const markets = await marketDecimals(r);
  const results = await pool(tokens, concurrency, (t) => checkToken(r, t, markets));
  findings.push(...results.flat());
  checked += tokens.length;
  console.log(`${network}: checked ${tokens.length} token(s)`);
}

const errors = findings.filter((f) => f.level === "error");
const warnings = findings.filter((f) => f.level === "warning");
for (const f of findings) console.log(`${f.level === "error" ? "✗" : "!"} ${f.network}/${f.slug}: ${f.message}`);
console.log(`${checked} checked: ${errors.length} error(s), ${warnings.length} warning(s)`);

/** Chain text reaches these messages; in the summary it is text, never markup. */
function md(s: string): string {
  return s
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\`*_{}[\]()#+!|~:]/g, "\\$&")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const summary = process.env["GITHUB_STEP_SUMMARY"];
if (summary) {
  const lines = [`### Chain check: ${checked} token(s), ${errors.length} error(s), ${warnings.length} warning(s)`, ""];
  for (const f of findings) lines.push(`- ${f.level === "error" ? "❌" : "⚠️"} ${md(`${f.network}/${f.slug}`)}: ${md(f.message)}`);
  appendFileSync(summary, lines.join("\n") + "\n");
}

process.exit(errors.length ? 1 : 0);
