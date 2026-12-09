// Check every token file and logo without the network. `--write` rewrites files into their
// canonical form first. `--root` checks another checkout's files with this one's rules (CI
// judges a pull request's files by main's).
//
//   node scripts/validate.ts [--write] [--root <dir>]

import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { loadNetwork } from "../src/list.ts";
import { NETWORK_IDS } from "../src/networks.ts";

const { values } = parseArgs({
  options: {
    write: { type: "boolean", default: false },
    root: { type: "string" },
  },
});
const root = path.resolve(values.root ?? path.join(import.meta.dirname, ".."));
let failed = false;

for (const network of NETWORK_IDS) {
  let c = loadNetwork(root, network);
  if (values.write && c.reformat.length > 0) {
    for (const f of c.reformat) writeFileSync(path.join(root, "tokens", network, `${f.slug}.json`), f.text);
    console.log(`${network}: rewrote ${c.reformat.length} file(s)`);
    c = loadNetwork(root, network);
  }
  const errors = [...c.errors, ...c.reformat.map((f) => `${network}/${f.slug}: not in canonical form (run npm run format)`)];
  for (const e of errors) console.error(`✗ ${e}`);
  const count = (tier: string) => c.tokens.filter((t) => t.tier === tier).length;
  console.log(`${network}: ${count("verified")} verified, ${count("flagged")} flagged${errors.length ? `, ${errors.length} problem(s)` : ""}`);
  if (errors.length) failed = true;
}

process.exit(failed ? 1 : 0);
