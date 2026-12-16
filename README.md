# AlphaCoin (ALPHA)

Site of the ALPHA token (BEP-20, BNB Smart Chain), served by GitHub Pages: https://alphaintelnetworkinc-hash.github.io/alphacoin/

- `index.html` home page (English / French)
- `whitepaper.html` whitepaper (English / French)
- `site.css`, `site.js` shared style and behaviour (language switch, copy address, add to wallet, current shares)
- `holders.json` latest reading of ALPHA holders, written automatically (do not edit by hand)

## Holder reader

Free public BNB Smart Chain nodes only serve transfer logs (`eth_getLogs`) for a recent window, and balances for the current block. `scripts/holders.mjs` (no API key, no dependency) therefore:

1. remembers every address seen in an ALPHA transfer, from the oldest block the free nodes serve, then only the new blocks on each run (`data/holders-state.json`);
2. reads the current balance of each one with `balanceOf()`, and the supply with `totalSupply()`;
3. compares: supply − named addresses − other seen addresses = not identified yet. When that rest is zero, the list is complete and checked by the chain itself. Wallets that have not moved since the window started stay in that rest until their next transfer.

It names only the known addresses (the two wallets set at deployment, the PancakeSwap pool, the burn address) and counts every other address together as "other holders", without trying to find out who they are.

The workflow `.github/workflows/holders.yml` runs it every 6 hours on GitHub Actions (free for this public repository) and publishes `holders.json` when the shares change, or once a day.

- Run it by hand: `node scripts/holders.mjs` (optional: `LOG_RPCS=…`, `CALL_RPCS=…`)
- Test it on a simulated chain: `node scripts/test-holders.mjs`
- Check which public nodes serve old logs: `node scripts/probe-rpcs.mjs` (also the manual workflow "Diagnostic des nœuds BSC")
- If the page cannot load `holders.json`, it reads the known balances live from a public node, and otherwise says that the reading is unavailable.
