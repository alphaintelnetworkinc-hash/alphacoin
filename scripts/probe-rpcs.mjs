#!/usr/bin/env node
// Diagnostic : quels nœuds publics BSC servent les journaux (eth_getLogs) anciens, et sur quelle plage ?
const TOKEN = "0x7843651ba7845238413acb85b0f643286dffa118";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const RPCS = (process.env.RPC_URLS || "https://bsc-rpc.publicnode.com,https://bsc-dataseed.bnbchain.org,https://bsc-dataseed1.defibit.io,https://bsc-dataseed1.ninicoin.io,https://bsc.drpc.org,https://1rpc.io/bnb,https://binance.llamarpc.com,https://bsc-mainnet.public.blastapi.io,https://bsc.meowrpc.com,https://rpc-bsc.48.club,https://bsc.blockrazor.xyz,https://bsc.rpc.blxrbdn.com,https://bnb.api.onfinality.io/public,https://bsc-pokt.nodies.app,https://endpoints.omniatech.io/v1/bsc/mainnet/public,https://bsc.therpc.io").split(",");
const hex = (n) => "0x" + n.toString(16);
async function rpc(url, method, params) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 20000);
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: c.signal });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch { return { err: `HTTP ${r.status} ${txt.slice(0, 80)}` }; }
    return j.error ? { err: (j.error.message || JSON.stringify(j.error)).slice(0, 120) } : { ok: j.result };
  } catch (e) { return { err: String(e.message || e).slice(0, 80) }; } finally { clearTimeout(t); }
}
const head = Number(BigInt((await rpc(RPCS[0], "eth_blockNumber", [])).ok || (await rpc(RPCS[1], "eth_blockNumber", [])).ok));
const ago = (days) => head - Math.floor(days * 86400 / 0.45);
console.log("head", head);
for (const url of RPCS) {
  const row = [url];
  for (const [label, from, size] of [["récent", head - 200, 100], ["30j", ago(30), 1000], ["90j", ago(90), 1000], ["160j", ago(160), 1000], ["160j-50k", ago(160), 50000]]) {
    const r = await rpc(url, "eth_getLogs", [{ address: TOKEN, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(from + size - 1) }]);
    row.push(`${label}:${r.err ? "ERR " + r.err : "ok(" + r.ok.length + ")"}`);
  }
  console.log(row.join(" | "));
}
