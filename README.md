# AlphaCoin (ALPHA)

Site of the ALPHA token (BEP-20, BNB Smart Chain), served by GitHub Pages: https://alphaintelnetworkinc-hash.github.io/alphacoin/

- `index.html` home page (English / French)
- `whitepaper.html` whitepaper (English / French)
- `site.css`, `site.js` shared style and behaviour (language switch, copy address, add to wallet, current shares)
- `holders.json` latest reading of ALPHA holders, written automatically (do not edit by hand)

## Holder reader

`scripts/holders.mjs` reads every `Transfer` event of the contract from public BNB Smart Chain nodes (no API key, no dependency), rebuilds each balance and checks the result against `totalSupply()` and `balanceOf()`. It names only the known addresses (the two wallets set at deployment, the PancakeSwap pool, the burn address) and counts every other address together as "other holders".

The workflow `.github/workflows/holders.yml` runs it every 6 hours on GitHub Actions (free for this public repository). It resumes from `data/holders-state.json`, so each run only reads the new blocks, and publishes `holders.json` when the shares change, or once a day. If the reading does not match the chain, the run fails and the page shows a warning.

- Run it by hand: `node scripts/holders.mjs` (optional: `RPC_URLS=url1,url2`)
- Test it on a simulated chain: `node scripts/test-holders.mjs`
- If the page cannot load `holders.json`, it reads the known balances live from a public node, and otherwise says that the reading is unavailable.
- `tokenlist.json` standard token list
- `logo.png` token logo

Official contract: `0x7843651bA7845238413ACb85B0F643286dFfa118` (chain ID 56).
