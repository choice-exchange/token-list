# Adding or changing a token

Open a pull request that adds or edits one file per token. Copy a similar token's file as a start.
The checks tell you exactly what's wrong.

A pull request from outside the Choice organization changes `tokens/` and `logos/` only. Changes to
the checks, workflows or schema come from maintainers, and land on their own before any token
files that need them: a pull request's files are always judged by the checks already on `main`.

## A token's files

`tokens/<network>/<slug>.json`, where the slug is lowercase letters, digits and single dashes:

```json
{
  "$schema": "../../schema/token.schema.json",
  "tier": "verified",
  "symbol": "USDT",
  "name": "Tether",
  "decimals": 6,
  "forms": {
    "bank": "peggy0xdAC17F958D2ee523a2206206994597C13D831ec7",
    "evm": "0x88f7F2b685F9692caf8c478f5BADF09eE9B1Cc13"
  },
  "logo": "usdt.png",
  "coingeckoId": "tether",
  "tags": ["stablecoin"],
  "links": { "website": "https://tether.to" }
}
```

- `forms`: every form the token has on that network.
  - `bank`: its bank denom. A CW20's bank form is the CW20 adapter's `factory/<adapter>/<cw20>`.
  - `evm`: its ERC20 on Injective EVM, with the EIP-55 checksum.
  - `cw20`: its CW20 contract.

  The chain check fails if the chain has a form the file leaves out.
- `decimals` must match every source the chain has. If none states them (an IBC denom with no
  metadata, say), add `decimalsNote` saying where the number comes from.
- `logo`: `logos/<network>/<slug>.png` or `.webp`, square, 64 to 512px a side, at most 100 KiB. No
  SVG.
- `symbol`: letters, digits and `. _ + -`, at most 20. `name`: letters, digits, spaces and
  `. ' + - % / : & [ ] ( )`.
- `alike`: if another verified token could be taken for yours, both files list each other:
  - a symbol that reads the same (`USDT` and `U5DT`, or two tokens both called `GINGER`);
  - a name that reads the same (`Tether USD` and `TETHER-USD`);
  - the same `coingeckoId` (one price for two tokens).

  `npm run validate` names exactly which. A reviewer then sees them side by side.
- `coingeckoId`: mainnet only. Testnet tokens stay unpriced.
- `tags`: `stablecoin`, `wrapped`, `bridged`, `liquid-staking` or `launchpad`.
- `links`: `website`, `twitter` (x.com), `telegram` (t.me), `discord` (discord.gg or discord.com).

Run `npm run format`, `npm run validate` and `npm run chain -- --only <network>/<slug>` before you
push.

## What gets verified

A verified token is what its name says. When you ask for a listing, show that:
- **you speak for the token:** link a page on the project's own website, or a post from its official
  account, that names the token's address or denom;
- **it's live:** it has supply on chain and holders beyond its creator;
- **it isn't passing for another token:** a symbol or name that reads like a listed token's needs
  a reason.

Choice may decline a listing without giving a reason, and may remove one.

## Reporting a token

To report an impersonator or a scam, open a pull request that adds it as `flagged`:
- `impersonates`: the slug of the verified token it passes for, if any;
- `reason`: what it does.

Or open an issue. A flagged token has no logo, links, tags or description.
