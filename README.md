# Choice token list

The tokens [Choice](https://choice.exchange) vouches for on Injective, and the ones it flags. Choice's
exchange, wallet and launchpad will read their token lists from here. Each token is one reviewed file, and every
change is checked against the chain.

- **verified**: Choice vouches that the token is what its name says: the issuer's own token, or a
  bridge's form of a known asset. It says nothing about the token's value.
- **flagged**: the token passes for another one, or is a scam. Apps warn about it and show none of
  its art.

A token in neither tier is shown as unverified, with the name its creator gave it.

## Using the list

Each release publishes these files:

| File | What it holds |
|---|---|
| `mainnet.json`, `testnet.json` | Every listed token: id, forms (bank denom, ERC20, CW20), symbol, name, decimals, logo, tags, links, and for a flagged token the token it impersonates |
| `tokenlist.mainnet.json`, `tokenlist.testnet.json` | The verified tokens with an ERC20 on Injective EVM, in the [Token Lists](https://tokenlists.org) format (chain ids 1776 and 1439) |
| `SHA256SUMS` | The files' hashes |

The newest release is at `https://github.com/choice-exchange/token-list/releases/latest/download/<file>`.
To pin a version, use `https://github.com/choice-exchange/token-list/releases/download/v<version>/<file>`.
Each release carries a [build provenance attestation](https://docs.github.com/en/actions/security-guides/using-artifact-attestations-to-establish-provenance-for-builds).
Check that a file was built by this repo's release workflow from `main`:

```sh
gh attestation verify mainnet.json --repo choice-exchange/token-list \
  --signer-workflow choice-exchange/token-list/.github/workflows/release.yml \
  --source-ref refs/heads/main
```

A token's `id` is the form of the module that issued it:
- its bank denom for a bank token (`inj`, `peggy0x…`, `ibc/…`, `factory/…`);
- the lowercase `0x` address for a token born on Injective EVM;
- the `inj1…` contract for a CW20.

`forms` lists every way the chain names it. A logo's `logoURI` points at the release's own commit
and never changes. `logoSha256` lets an app check the bytes it fetched.

Versions follow [Token Lists' rules](https://github.com/Uniswap/token-lists#semantic-versioning):
- a token removed, or one whose id, forms, decimals, tier or origin changed, is a major version
  (so is a change to the list's own name or chain ids);
- a token added is a minor version;
- anything else is a patch.

## How it changes

Every change is a pull request. CI checks it, a maintainer reviews it, and **merging it publishes
a release**.

The checks:
- `npm run validate` (offline): each file's fields and spelling, its canonical form, one owner for
  each form, look-alike symbols and names, and logos (still PNG or WebP, square, 64-512px, at most
  100 KiB, read through to the end).
- `npm run chain`: each changed token against two independent endpoints per network, which must
  both answer and agree:
  - the denom exists;
  - every ERC20 pair or CW20 adapter form the chain has is listed;
  - the decimals agree with bank metadata, the ERC20, the CW20, the bridged contract and the
    orderbook's markets.

  A nightly run checks the whole list, and each release checks what changed since the last one.

A pull request's token files are judged by the checks on `main`, not its own. A contributor from
outside the organization changes `tokens/` and `logos/` only.

To ask for a listing, or to report a token, see [CONTRIBUTING.md](CONTRIBUTING.md).

```sh
npm ci
npm run validate   # offline checks
npm run format     # rewrite files into their canonical form
npm run chain      # chain checks (all tokens; --since <ref> or --only mainnet/usdt)
npm test
```

## License

Code and data: Apache-2.0. Logos belong to their projects and are here only to show their tokens.
