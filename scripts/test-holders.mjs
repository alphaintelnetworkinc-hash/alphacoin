#!/usr/bin/env node
// Test local du lecteur : une fausse chaîne BSC (serveur JSON-RPC sur 127.0.0.1)
// avec émission, ventes, achats, brûlage et une limite de plage sur eth_getLogs.
// Vérifie soldes, pourcentages, totaux et reprise incrémentale.
import http from "node:http";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";

const TOKEN = "0x7843651ba7845238413acb85b0f643286dffa118";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x" + "0".repeat(40);
const TREASURY = "0xd7385f4900ab91a27b267663ed14c7ffd4612672";
const SECOND = "0x5245fdb3906c00828a364f8780c875a872a2efba";
const POOL = "0x7afd534e82540a19b2ecbd83d809812cefcddbbb";
const DEAD = "0x000000000000000000000000000000000000dead";
const U = (n) => "0x" + n.toString(16).padStart(40, "0");
const E18 = 10n ** 18n;

let head = 2_000_000;
const t0 = Date.parse("2026-04-01T00:00:00Z") / 1000;
const ts = (n) => t0 + Math.floor(n * 0.75);
const events = [];
const bal = new Map();
const move = (block, from, to, amount) => {
  events.push({ block, from, to, amount });
  if (from !== ZERO) bal.set(from, (bal.get(from) || 0n) - amount);
  if (to !== ZERO) bal.set(to, (bal.get(to) || 0n) + amount);
};
let supply = 0n;
// L'émission a lieu bien après le 1er mai (bloc de départ du lecteur)
const mayFirst = Math.ceil((Date.parse("2026-05-01T00:00:00Z") / 1000 - t0) / 0.75);
const mintBlock = mayFirst + 500_000;
move(mintBlock, ZERO, TREASURY, 1_000_000_000n * E18); supply += 1_000_000_000n * E18;
move(mintBlock + 10, TREASURY, SECOND, 100_000_000n * E18);
move(mintBlock + 20, TREASURY, POOL, 50_000_000n * E18);
for (let i = 1; i <= 40; i++) move(mintBlock + 1000 + i * 3000, POOL, U(1000 + i), BigInt(i) * 12345n * E18 + 7n);
move(mintBlock + 200000, U(1005), POOL, bal.get(U(1005))); // un acheteur revend tout
move(mintBlock + 210000, TREASURY, DEAD, 5_000_000n * E18);
move(mintBlock + 220000, U(1010), ZERO, 1000n * E18); supply -= 1000n * E18; // brûlage réel
head = mintBlock + 300_000;

const pad = (h) => "0x" + h.replace(/^0x/, "").padStart(64, "0");
let calls = 0;
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const { id, method, params } = JSON.parse(body);
  calls++;
  const reply = (result, error) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result })); };
  if (calls % 11 === 0) { res.statusCode = 502; return res.end("bad gateway"); } // panne passagère
  if (method === "eth_blockNumber") return reply("0x" + head.toString(16));
  if (method === "eth_getBlockByNumber") { const n = Number(BigInt(params[0])); return reply(n > head ? null : { number: params[0], timestamp: "0x" + ts(n).toString(16) }); }
  if (method === "eth_getLogs") {
    const f = params[0];
    const a = Number(BigInt(f.fromBlock)), b = Number(BigInt(f.toBlock));
    if (b - a + 1 > 100_000) return reply(null, { code: -32005, message: "block range is too large" });
    if (calls % 5 === 0) return reply(null, { code: -32005, message: "limit exceeded" }); // quota d'un nœud
    const logs = events.filter((e) => e.block >= a && e.block <= b).map((e, i) => ({
      address: TOKEN, topics: [TRANSFER, pad(e.from), pad(e.to)], data: pad(e.amount.toString(16)),
      blockNumber: "0x" + e.block.toString(16), transactionHash: pad((e.block * 7 + i).toString(16)), removed: false,
    }));
    return reply(logs);
  }
  if (method === "eth_call") {
    const d = params[0].data;
    if (d === "0x18160ddd") return reply(pad(supply.toString(16)));
    if (d.startsWith("0x70a08231")) { const a = "0x" + d.slice(-40); return reply(pad((bal.get(a) || 0n).toString(16))); }
  }
  reply(null, { code: -32601, message: "method not found" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(join(tmpdir(), "holders-"));
process.env.RPC_URLS = url;
process.env.OUT_FILE = join(dir, "holders.json");
process.env.STATE_FILE = join(dir, "state.json");
process.env.QUIET = "1";
const here = dirname(fileURLToPath(import.meta.url));
const { run, share, tokens } = await import(join(here, "holders.mjs"));

// Fonctions de mise en forme
assert.equal(share(1n, 3n), "33.3333");
assert.equal(share(3n, 3n), "100.0000");
assert.equal(share(1n, 1000000n), "0.0001");
assert.equal(tokens(1500000000000000000n), "1.5");
assert.equal(tokens(7n), "0.000000000000000007");

// Passage 1 : lecture complète
let out = await run();
assert.equal(out.complete, true);
assert.equal(out.checks.sumMatchesSupply, true);
assert.equal(out.checks.knownMatchOnChain, true);
assert.equal(out.checks.noNegativeBalance, true);
assert.equal(out.totalSupply, supply.toString());
const expectHolders = [...bal.values()].filter((v) => v > 0n).length;
assert.equal(out.holderCount, expectHolders);
assert.equal(out.firstMint.to, TREASURY);
assert.equal(out.firstMint.block, mintBlock);
const known = Object.fromEntries(out.known.map((k) => [k.address, BigInt(k.balance)]));
for (const a of [TREASURY, SECOND, POOL, DEAD]) assert.equal(known[a], bal.get(a) || 0n, a);
const sumAll = Object.values(known).reduce((s, v) => s + v, 0n) + BigInt(out.others.balance);
assert.equal(sumAll, supply);
assert.equal(out.others.count, 39); // 40 acheteurs, un a tout revendu
assert.equal(out.burnedTokens, "5000000");

// Passage 2 : nouveaux transferts, reprise incrémentale sans tout relire
const before = calls;
move(head + 100, POOL, U(2000), 42n * E18);
head += 5000;
out = await run();
assert.equal(out.checks.sumMatchesSupply, true);
assert.equal(out.others.count, 40);
assert.equal(out.holderCount, expectHolders + 1);
assert.ok(calls - before < 40, `trop d'appels pour une reprise : ${calls - before}`);
const st = JSON.parse(await readFile(process.env.STATE_FILE, "utf8"));
assert.equal(st.lastBlock, head - 15);

// Passage 3 : départ trop tardif (après l'émission) → détecté, puis relu plus tôt
process.env.STATE_FILE = join(dir, "state-late.json");
process.env.OUT_FILE = join(dir, "holders-late.json");
process.env.START_TIME = new Date((ts(mintBlock) + 86400) * 1000).toISOString();
const late = await import(join(here, "holders.mjs") + "?late");
const errLog = console.error; console.error = () => {};
out = await late.run();
console.error = errLog;
assert.equal(out.checks.sumMatchesSupply, false);
process.exitCode = 0;
out = await late.run();
assert.equal(out.checks.sumMatchesSupply, true);
assert.equal(out.firstMint.block, mintBlock);

server.close();
console.log(`OK — ${out.holderCount} détenteurs, somme = offre, reprise incrémentale vérifiée (${calls} appels RPC simulés)`);
