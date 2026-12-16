#!/usr/bin/env node
// Lecteur des détenteurs ALPHA — sans dépendance, sans clé d'API.
// Relit les événements Transfer du contrat sur un nœud public BNB Smart Chain,
// recalcule chaque solde, vérifie le total contre totalSupply() et balanceOf(),
// puis écrit holders.json (servi par GitHub Pages) et data/holders-state.json
// (point de reprise, pour ne relire que les nouveaux blocs à chaque passage).
//
// Usage : node scripts/holders.mjs
// Variables utiles : RPC_URLS (liste séparée par des virgules), TIME_BUDGET_S,
// START_TIME (date ISO du premier bloc à lire si aucun point de reprise).

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.env.OUT_FILE || join(ROOT, "holders.json");
const STATE = process.env.STATE_FILE || join(ROOT, "data", "holders-state.json");

const TOKEN = "0x7843651ba7845238413acb85b0f643286dffa118";
const CHAIN_ID = 56;
const DECIMALS = 18;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x0000000000000000000000000000000000000000";

// Adresses connues : seules celles-ci sont nommées. Tous les autres détenteurs
// sont regroupés, sans chercher à savoir qui ils sont.
export const KNOWN = [
  { address: "0xd7385f4900ab91a27b267663ed14c7ffd4612672", en: "Kursin treasury (wallet set at deployment)", fr: "Trésorerie Kursin (portefeuille fixé au déploiement)" },
  { address: "0x5245fdb3906c00828a364f8780c875a872a2efba", en: "Second wallet set at deployment", fr: "Second portefeuille fixé au déploiement" },
  { address: "0x7afd534e82540a19b2ecbd83d809812cefcddbbb", en: "ALPHA / USDT pool on PancakeSwap V2", fr: "Pool ALPHA / USDT sur PancakeSwap V2" },
  { address: "0x000000000000000000000000000000000000dead", en: "Burn address (tokens out of circulation)", fr: "Adresse de brûlage (jetons retirés de la circulation)" },
  { address: TOKEN, en: "The ALPHA contract itself", fr: "Le contrat ALPHA lui-même" },
];

const RPCS = (process.env.RPC_URLS ||
  "https://bsc-rpc.publicnode.com,https://bsc-dataseed.bnbchain.org,https://bsc-dataseed1.defibit.io,https://bsc-dataseed1.ninicoin.io,https://bsc.drpc.org,https://1rpc.io/bnb,https://binance.llamarpc.com,https://bsc-mainnet.public.blastapi.io,https://bsc.meowrpc.com,https://rpc-bsc.48.club")
  .split(",").map((s) => s.trim()).filter(Boolean);

const TIME_BUDGET_MS = Number(process.env.TIME_BUDGET_S || 40 * 60) * 1000;
const START_TIME = Date.parse(process.env.START_TIME || "2026-05-01T00:00:00Z") / 1000;
const started = Date.now();
const MIN_CHUNK = Number(process.env.MIN_CHUNK || 500);
const log = (...a) => { if (!process.env.QUIET) console.log(...a); };

// ---------- JSON-RPC avec rotation des nœuds ----------
let rpcIndex = 0;
let reqId = 1;
async function rpc(method, params, { tries = RPCS.length * 2 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const url = RPCS[rpcIndex % RPCS.length];
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: reqId++, method, params }),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(t));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.error) {
        const e = new Error(body.error.message || JSON.stringify(body.error));
        e.rpc = true;
        throw e;
      }
      return body.result;
    } catch (e) {
      lastErr = e;
      // Une erreur « plage trop grande » remonte telle quelle : c'est à l'appelant de réduire.
      if (method === "eth_getLogs" && e.rpc && /range|too many|exceed|large|10000|block/i.test(e.message)) throw e;
      rpcIndex++;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw lastErr;
}

const hex = (n) => "0x" + BigInt(n).toString(16);
const num = (h) => Number(BigInt(h));
const big = (h) => (h === "0x" || !h ? 0n : BigInt(h));
const topicAddr = (t) => "0x" + t.slice(26).toLowerCase();

async function blockTime(n) {
  const b = await rpc("eth_getBlockByNumber", [hex(n), false]);
  if (!b) throw new Error(`bloc ${n} introuvable`);
  return num(b.timestamp);
}

// Premier bloc dont l'horodatage est >= ts (recherche dichotomique sur les en-têtes).
async function blockAtTime(ts, latest) {
  let lo = 1, hi = latest;
  if ((await blockTime(hi)) < ts) return hi;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await blockTime(mid)) < ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}

async function call(data) {
  return big(await rpc("eth_call", [{ to: TOKEN, data }, "latest"]));
}
const balanceOf = (a) => call("0x70a08231" + a.slice(2).padStart(64, "0"));

// ---------- Mise en forme ----------
// Part en pourcentage, tronquée (jamais arrondie vers le haut) à 4 décimales.
export function share(part, total) {
  if (total === 0n) return "0";
  const bp = (part * 1000000n) / total; // millionièmes
  const s = bp.toString().padStart(5, "0");
  const int = s.slice(0, -4) || "0";
  return `${int}.${s.slice(-4)}`;
}
export function tokens(raw) {
  const s = raw.toString().padStart(DECIMALS + 1, "0");
  const int = s.slice(0, -DECIMALS);
  const frac = s.slice(-DECIMALS).replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

// ---------- Lecture ----------
export async function run() {
  await mkdir(dirname(STATE), { recursive: true });
  let state = null;
  try { state = JSON.parse(await readFile(STATE, "utf8")); } catch {}
  if (state && state.token !== TOKEN) state = null;
  // Point de départ reculé si un passage précédent a manqué l'émission initiale.
  const startTime = state && state.rescanFrom ? state.rescanFrom : START_TIME;
  if (state && state.rescanFrom) state = null;

  const latest = num(await rpc("eth_blockNumber", []));
  const safeHead = latest - 15; // marge contre les réorganisations
  if (!state) {
    const from = await blockAtTime(startTime, safeHead);
    state = { token: TOKEN, chainId: CHAIN_ID, startBlock: from, lastBlock: from - 1, balances: {}, transfers: 0, firstMint: null, chunk: 5000 };
    log(`Première lecture à partir du bloc ${from}`);
  }
  const save = async () => {
    state.chunk = chunk;
    state.balances = Object.fromEntries([...bal].filter(([, v]) => v !== 0n).map(([a, v]) => [a, v.toString()]));
    await writeFile(STATE, JSON.stringify(state, null, 1) + "\n");
  };
  const bal = new Map(Object.entries(state.balances).map(([a, v]) => [a, BigInt(v)]));
  let chunk = state.chunk || 5000;
  let lastSave = Date.now();
  let from = state.lastBlock + 1;
  let complete = from > safeHead;
  let failures = 0, lastError = null, scanError = null;

  while (from <= safeHead) {
    if (Date.now() - started > TIME_BUDGET_MS) { log("Temps écoulé : reprise au prochain passage."); break; }
    const to = Math.min(from + chunk - 1, safeHead);
    let logs;
    try {
      logs = await rpc("eth_getLogs", [{ address: TOKEN, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(to) }], { tries: 2 });
      failures = 0;
    } catch (e) {
      // Plage trop grande, quota ou nœud en panne : on réduit la plage et on change de nœud.
      failures++;
      lastError = e.message;
      if (failures % 3 === 0) log(`eth_getLogs ${from}-${to} (${RPCS[rpcIndex % RPCS.length]}) : ${e.message}`);
      if (failures > 60) { log("Trop d'échecs : progression gardée, reprise au prochain passage."); scanError = lastError; break; }
      chunk = Math.max(MIN_CHUNK, Math.floor(chunk / 2));
      rpcIndex++;
      await new Promise((r) => setTimeout(r, Math.min(10000, 500 * failures)));
      continue;
    }
    for (const l of logs) {
      if (l.removed) continue;
      const a = topicAddr(l.topics[1]);
      const b = topicAddr(l.topics[2]);
      const v = big(l.data);
      if (a !== ZERO) bal.set(a, (bal.get(a) || 0n) - v);
      if (b !== ZERO) bal.set(b, (bal.get(b) || 0n) + v);
      if (a === ZERO && !state.firstMint) state.firstMint = { block: num(l.blockNumber), tx: l.transactionHash, to: b, amount: v.toString() };
      state.transfers++;
    }
    state.lastBlock = to;
    from = to + 1;
    if (Date.now() - lastSave > 60000) { await save(); lastSave = Date.now(); log(`… bloc ${to} (${safeHead - to} restants, plage ${chunk})`); }
    if (logs.length < 5000 && chunk < 500000) chunk = Math.min(500000, Math.floor(chunk * 1.5));
    if (from > safeHead) complete = true;
  }
  for (const [a, v] of bal) if (v === 0n) bal.delete(a);
  await save();

  // Contrôles croisés sur la chaîne
  const supply = await call("0x18160ddd");
  const derived = [...bal.values()].reduce((s, v) => s + v, 0n);
  const negatives = [...bal.values()].filter((v) => v < 0n).length;
  const knownRows = [];
  let knownOk = true;
  for (const k of KNOWN) {
    const mine = bal.get(k.address) || 0n;
    let onchain = null;
    try { onchain = await balanceOf(k.address); } catch {}
    if (complete && onchain !== null && onchain !== mine) knownOk = false;
    const value = complete ? mine : (onchain ?? mine);
    if (value > 0n || k.address !== TOKEN) knownRows.push({ address: k.address, label_en: k.en, label_fr: k.fr, balance: value.toString(), tokens: tokens(value), share: share(value, supply) });
  }
  const knownSet = new Set(KNOWN.map((k) => k.address));
  const others = [...bal].filter(([a, v]) => !knownSet.has(a) && v > 0n);
  const othersTotal = complete
    ? others.reduce((s, [, v]) => s + v, 0n)
    : supply - knownRows.reduce((s, r) => s + BigInt(r.balance), 0n);
  const burned = knownRows.filter((r) => r.address === KNOWN[3].address).reduce((s, r) => s + BigInt(r.balance), 0n);
  const head = await rpc("eth_getBlockByNumber", [hex(state.lastBlock), false]).catch(() => null);

  const out = {
    token: "0x7843651bA7845238413ACb85B0F643286dFfa118",
    symbol: "ALPHA",
    chainId: CHAIN_ID,
    decimals: DECIMALS,
    generatedAt: new Date().toISOString(),
    block: state.lastBlock,
    blockTime: head ? new Date(num(head.timestamp) * 1000).toISOString() : null,
    complete,
    source: "Transfer events of the ALPHA contract, read from public BNB Smart Chain nodes; totals checked against totalSupply() and balanceOf().",
    totalSupply: supply.toString(),
    totalSupplyTokens: tokens(supply),
    burnedTokens: tokens(burned),
    holderCount: complete ? [...bal.values()].filter((v) => v > 0n).length : null,
    transfers: state.transfers,
    firstMint: state.firstMint,
    known: knownRows,
    others: { count: complete ? others.length : null, balance: othersTotal.toString(), tokens: tokens(othersTotal), share: share(othersTotal, supply) },
    scanError,
    checks: {
      sumMatchesSupply: complete ? derived === supply : null,
      knownMatchOnChain: complete ? knownOk : null,
      noNegativeBalance: negatives === 0,
    },
  };
  await writeFile(OUT, JSON.stringify(out, null, 1) + "\n");
  log(`Bloc ${out.block} · complet=${complete} · détenteurs=${out.holderCount} · somme=offre ${out.checks.sumMatchesSupply} · connus=chaîne ${out.checks.knownMatchOnChain}`);
  if (scanError) process.exitCode = 3;
  if (complete && !out.checks.sumMatchesSupply && !state.firstMint) {
    // L'émission initiale est plus ancienne que le bloc de départ : on recommence 90 jours plus tôt.
    const t0 = await blockTime(state.startBlock);
    await writeFile(STATE, JSON.stringify({ token: TOKEN, rescanFrom: t0 - 90 * 86400 }) + "\n");
    console.error("Émission initiale non trouvée : relecture complète plus tôt au prochain passage.");
  }
  if (complete && (!out.checks.sumMatchesSupply || !out.checks.knownMatchOnChain || !out.checks.noNegativeBalance)) {
    console.error("Contrôle échoué : la relecture ne correspond pas à la chaîne.");
    process.exitCode = 2;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((e) => { console.error(e); process.exit(1); });
}
