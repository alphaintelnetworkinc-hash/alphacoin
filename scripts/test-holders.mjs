#!/usr/bin/env node
// Test local du lecteur sur une fausse chaîne BSC (serveur JSON-RPC sur 127.0.0.1) :
// fenêtre d'historique limitée comme les nœuds gratuits, limite de plage, pannes,
// quotas, détenteurs anciens jamais revus, reprise incrémentale et glissement de fenêtre.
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

let head = 0;
let archiveFrom = 0; // en dessous, les journaux ne sont pas servis (comme publicnode)
const events = [];
const bal = new Map();
let supply = 0n;
const move = (block, from, to, amount) => {
  events.push({ block, from, to, amount });
  if (from !== ZERO) bal.set(from, (bal.get(from) || 0n) - amount); else supply += amount;
  if (to !== ZERO) bal.set(to, (bal.get(to) || 0n) + amount); else supply -= amount;
};

// Histoire : émission ancienne (hors fenêtre), un ancien acheteur jamais revu, puis activité récente.
move(1_000_000, ZERO, SECOND, 1_000_000_000n * E18);
move(1_000_010, SECOND, POOL, 1_000n * E18);
move(1_200_000, POOL, U(1), 7n * E18 + 3n); // ancien acheteur, inactif depuis
head = 20_000_000;
archiveFrom = head - 4_000_000;
for (let i = 2; i <= 30; i++) move(archiveFrom + 100_000 + i * 50_000, POOL, U(i), BigInt(i) * E18 + 1n);
move(archiveFrom + 2_000_000, U(5), POOL, bal.get(U(5))); // revend tout
move(archiveFrom + 2_100_000, SECOND, DEAD, 1_000n * E18);
move(archiveFrom + 2_200_000, U(9), ZERO, 1n * E18); // vrai brûlage

const pad = (h) => "0x" + h.replace(/^0x/, "").padStart(64, "0");
let calls = 0;
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const { id, method, params } = JSON.parse(body);
  calls++;
  const reply = (result, error) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result })); };
  if (calls % 23 === 0) { res.statusCode = 502; return res.end("bad gateway"); }
  if (method === "eth_blockNumber") return reply("0x" + head.toString(16));
  if (method === "eth_getBlockByNumber") {
    const n = params[0] === "latest" ? head : Number(BigInt(params[0]));
    return reply(n > head ? null : { number: "0x" + n.toString(16), timestamp: "0x" + (1_700_000_000 + Math.floor(n * 0.45)).toString(16) });
  }
  if (method === "eth_getLogs") {
    const f = params[0];
    const a = Number(BigInt(f.fromBlock)), b = Number(BigInt(f.toBlock));
    // Grappe inégale : sous archiveFrom rien n'est servi ; juste au-dessus, un serveur sur trois refuse.
    if (a < archiveFrom || (a < archiveFrom + 3_000_000 && calls % 3 === 1)) return reply(null, { code: -32701, message: "Archive requests require a personal token." });
    if (b - a + 1 > 50_000) return reply(null, { code: -32005, message: "block range is too large" });
    if (calls % 7 === 0) return reply(null, { code: -32005, message: "limit exceeded" });
    const logs = events.filter((e) => e.block >= a && e.block <= b).map((e, i) => ({
      address: TOKEN, topics: [TRANSFER, pad(e.from), pad(e.to)], data: pad(e.amount.toString(16)),
      blockNumber: "0x" + e.block.toString(16), transactionHash: pad((e.block * 7 + i).toString(16)), removed: false,
    }));
    return reply(logs);
  }
  if (method === "eth_call") {
    const d = params[0].data;
    if (d === "0x18160ddd") return reply(pad(supply.toString(16)));
    if (d.startsWith("0x70a08231")) { const x = "0x" + d.slice(-40); return reply(pad((bal.get(x) || 0n).toString(16))); }
  }
  reply(null, { code: -32601, message: "method not found" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(join(tmpdir(), "holders-"));
Object.assign(process.env, { RPC_URLS: url, OUT_FILE: join(dir, "holders.json"), STATE_FILE: join(dir, "state.json"), QUIET: "1", LOOKBACK_DAYS: "40", SLEEP_SCALE: "0.01" });
const here = dirname(fileURLToPath(import.meta.url));
const { run, share, tokens } = await import(join(here, "holders.mjs"));
const positive = () => [...bal.entries()].filter(([, v]) => v > 0n);
const named = new Set([TREASURY, SECOND, POOL, DEAD, TOKEN]);

// Mise en forme
assert.equal(share(1n, 3n), "33.3333");
assert.equal(share(3n, 3n), "100.0000");
assert.equal(share(0n, 3n), "0.0000");
assert.equal(tokens(1500000000000000000n), "1.5");
assert.equal(tokens(-2n * E18), "-2");

// 1. Première lecture : l'ancien acheteur U(1) n'est jamais vu → reste non identifié = son solde exact
let out = await run();
assert.ok(out.transfersSince.block >= archiveFrom && out.transfersSince.block < archiveFrom + 100_000, `départ ${out.transfersSince.block}`);
assert.equal(JSON.parse(await readFile(process.env.STATE_FILE, "utf8")).gaps.length, 0);
assert.equal(out.checks.scannedToHead, true);
assert.equal(out.totalSupply, supply.toString());
assert.equal(out.unidentified.balance, bal.get(U(1)).toString());
assert.equal(out.complete, false);
const k = Object.fromEntries(out.known.map((r) => [r.address, BigInt(r.balance)]));
for (const a of [TREASURY, SECOND, POOL, DEAD]) assert.equal(k[a], bal.get(a) || 0n, a);
const others = positive().filter(([a]) => !named.has(a) && a !== U(1));
assert.equal(out.others.count, others.length);
assert.equal(BigInt(out.others.balance), others.reduce((s, [, v]) => s + v, 0n));
assert.equal(Object.values(k).reduce((s, v) => s + v, 0n) + BigInt(out.others.balance) + BigInt(out.unidentified.balance), supply);

// 2. L'ancien acheteur bouge : il devient identifié, le reste tombe à zéro → liste complète
move(head + 50, U(1), U(99), 2n * E18);
head += 6_000;
let before = calls;
out = await run();
assert.equal(out.unidentified.balance, "0");
assert.equal(out.complete, true);
assert.equal(out.checks.sumMatchesSupply, true);
assert.equal(out.others.count, others.length + 2);
assert.equal(out.holderCount, positive().length);
assert.ok(calls - before < 120, `reprise trop chère : ${calls - before} appels`);

// 3. Longue panne : la fenêtre gratuite dépasse notre position → saut noté, rien d'inventé
head += 5_000_000;
archiveFrom = head - 4_000_000;
move(head - 100, POOL, U(200), 3n * E18);
out = await run();
const st = JSON.parse(await readFile(process.env.STATE_FILE, "utf8"));
assert.equal(st.gaps.length, 1);
assert.equal(out.complete, true);
assert.equal(out.holderCount, positive().length);

server.close();
console.log(`OK — ${out.holderCount} détenteurs, reste non identifié détecté puis résolu, reprise et saut de fenêtre vérifiés (${calls} appels RPC simulés)`);
