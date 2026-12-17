#!/usr/bin/env node
// Lecteur des détenteurs ALPHA — sans dépendance, sans clé d'API.
//
// Les nœuds publics gratuits de BNB Smart Chain ne servent les journaux (eth_getLogs)
// que sur une fenêtre récente, et les soldes que pour le bloc courant. Le lecteur fait donc :
//  1. il retient chaque adresse vue dans un transfert ALPHA, depuis le plus ancien bloc
//     servi gratuitement, puis à chaque passage pour les nouveaux blocs (data/holders-state.json) ;
//  2. il lit le solde actuel de chacune avec balanceOf(), et l'offre avec totalSupply() ;
//  3. il compare : offre − adresses nommées − autres adresses vues = reste non identifié.
//     Si ce reste vaut zéro, la liste est complète et vérifiée par la chaîne elle-même.
// Il écrit holders.json, servi par GitHub Pages et affiché sur la page.
//
// Usage : node scripts/holders.mjs   (variables : LOG_RPCS, CALL_RPCS, TIME_BUDGET_S)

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
const STATE_VERSION = 3;

// Adresses nommées. Tous les autres détenteurs sont regroupés, sans chercher qui ils sont.
export const KNOWN = [
  { address: "0xd7385f4900ab91a27b267663ed14c7ffd4612672", en: "Kursin treasury (wallet set at deployment)", fr: "Trésorerie Kursin (portefeuille fixé au déploiement)" },
  { address: "0x5245fdb3906c00828a364f8780c875a872a2efba", en: "Second wallet set at deployment", fr: "Second portefeuille fixé au déploiement" },
  { address: "0x7afd534e82540a19b2ecbd83d809812cefcddbbb", en: "ALPHA / USDT pool on PancakeSwap V2", fr: "Pool ALPHA / USDT sur PancakeSwap V2" },
  { address: "0x000000000000000000000000000000000000dead", en: "Burn address (tokens out of circulation)", fr: "Adresse de brûlage (jetons retirés de la circulation)" },
  { address: TOKEN, en: "The ALPHA contract itself", fr: "Le contrat ALPHA lui-même" },
];

const list = (v, d) => (v || d).split(",").map((s) => s.trim()).filter(Boolean);
// Journaux : nœuds qui servent eth_getLogs gratuitement (vérifié par scripts/probe-rpcs.mjs).
const LOG_RPCS = list(process.env.LOG_RPCS || process.env.RPC_URLS, "https://bsc-rpc.publicnode.com,https://bsc.meowrpc.com");
// Appels simples (soldes, offre, en-têtes de blocs) : n'importe quel nœud public.
const CALL_RPCS = list(process.env.CALL_RPCS || process.env.RPC_URLS, "https://bsc-rpc.publicnode.com,https://bsc-dataseed.bnbchain.org,https://bsc-dataseed1.defibit.io,https://bsc-dataseed1.ninicoin.io,https://bsc.meowrpc.com,https://rpc-bsc.48.club");

const TIME_BUDGET_MS = Number(process.env.TIME_BUDGET_S || 40 * 60) * 1000;
const LOOKBACK_DAYS = Number(process.env.LOOKBACK_DAYS || 60);
const MIN_CHUNK = Number(process.env.MIN_CHUNK || 200);
const started = Date.now();
const log = (...a) => { if (!process.env.QUIET) console.log(...a); };
const SLEEP_SCALE = Number(process.env.SLEEP_SCALE ?? 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SLEEP_SCALE));

// ---------- JSON-RPC ----------
let reqId = 1;
async function post(url, method, params) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: reqId++, method, params }),
      signal: ctrl.signal,
    });
    const txt = await res.text();
    let body;
    try { body = JSON.parse(txt); } catch { throw new Error(`HTTP ${res.status}`); }
    if (body.error) { const e = new Error(body.error.message || JSON.stringify(body.error)); e.rpc = true; throw e; }
    return body.result;
  } finally { clearTimeout(t); }
}

let callIdx = 0;
async function rpc(method, params) {
  let last;
  for (let i = 0; i < CALL_RPCS.length * 2; i++) {
    const url = CALL_RPCS[callIdx % CALL_RPCS.length];
    try { return await post(url, method, params); }
    catch (e) { last = e; callIdx++; await sleep(200 * (i + 1)); }
  }
  throw last;
}

const isArchive = (m) => /archive|pruned|history|missing trie|only the latest|fromBlock must be/i.test(m);

let logIdx = 0;
// Renvoie { logs }, { archive: true } si le bloc est trop ancien pour tous les nœuds gratuits,
// ou { error } si aucun nœud n'a répondu correctement.
async function getLogs(from, to) {
  let last, archive = 0;
  for (let i = 0; i < LOG_RPCS.length * 2; i++) {
    const url = LOG_RPCS[logIdx % LOG_RPCS.length];
    try { return { logs: await post(url, "eth_getLogs", [{ address: TOKEN, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(to) }]) }; }
    catch (e) {
      last = e;
      if (e.rpc && isArchive(e.message)) archive++;
      logIdx++;
      if (archive >= LOG_RPCS.length) return { archive: true, error: e.message };
      await sleep(250 * (i + 1));
    }
  }
  return archive > 0 ? { archive: true, error: last.message } : { error: last ? last.message : "no node" };
}

const hex = (n) => "0x" + BigInt(n).toString(16);
const num = (h) => Number(BigInt(h));
const big = (h) => (h === "0x" || !h ? 0n : BigInt(h));
const topicAddr = (t) => "0x" + t.slice(26).toLowerCase();

async function blockTime(n) {
  const b = await rpc("eth_getBlockByNumber", [hex(n), false]);
  return b ? num(b.timestamp) : null;
}
async function call(data) { return big(await rpc("eth_call", [{ to: TOKEN, data }, "latest"])); }
const balanceOf = (a) => call("0x70a08231" + a.slice(2).padStart(64, "0"));

// Plus ancien bloc dont les journaux sont servis gratuitement (recherche dichotomique).
async function earliestServed(head) {
  let lo = Math.max(1, head - Math.floor(LOOKBACK_DAYS * 86400 / 0.45));
  let hi = head - 100;
  // Les nœuds publics sont des grappes : certains serveurs gardent plus d'historique que d'autres.
  // Un bloc compte comme servi si au moins un essai réussit.
  const served = async (b) => {
    let archive = 0;
    for (let i = 0; i < 8; i++) {
      const r = await getLogs(b, b + 9);
      if (r.logs) return true;
      if (r.archive) { if (++archive >= 5) return false; await sleep(400); continue; }
      await sleep(1000 * (i + 1));
    }
    if (archive) return false;
    throw new Error("aucun nœud ne répond à eth_getLogs");
  };
  if (await served(lo)) return lo;
  if (!(await served(hi))) return hi;
  while (hi - lo > 2000) {
    const mid = Math.floor((lo + hi) / 2);
    if (await served(mid)) hi = mid; else lo = mid;
  }
  return Math.min(head, hi + 2000); // marge : la fenêtre gratuite glisse pendant la lecture
}

// ---------- Mise en forme ----------
// Part en pourcentage, tronquée (jamais arrondie vers le haut) à 4 décimales.
export function share(part, total) {
  if (total <= 0n || part <= 0n) return "0.0000";
  const m = (part * 1000000n) / total;
  const s = m.toString().padStart(5, "0");
  return `${s.slice(0, -4) || "0"}.${s.slice(-4)}`;
}
export function tokens(raw) {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(DECIMALS + 1, "0");
  const int = s.slice(0, -DECIMALS);
  const frac = s.slice(-DECIMALS).replace(/0+$/, "");
  return (neg ? "-" : "") + (frac ? `${int}.${frac}` : int);
}

// ---------- Lecture ----------
export async function run() {
  await mkdir(dirname(STATE), { recursive: true });
  let state = null;
  try { state = JSON.parse(await readFile(STATE, "utf8")); } catch {}
  if (!state || state.token !== TOKEN || state.version !== STATE_VERSION) state = null;

  const latest = num(await rpc("eth_blockNumber", []));
  const safeHead = latest - 15; // marge contre les réorganisations
  if (!state) {
    const from = await earliestServed(safeHead);
    state = { version: STATE_VERSION, token: TOKEN, chainId: CHAIN_ID, windowStart: from, windowStartTime: await blockTime(from), lastBlock: from - 1, seen: [], transfers: 0, gaps: [], chunk: 1000 };
    log(`Première lecture : journaux servis à partir du bloc ${from}`);
  }
  const seen = new Set(state.seen);
  let chunk = state.chunk || 1000;
  let from = state.lastBlock + 1;
  let failures = 0, archiveTries = 0;
  let scanError = null;
  let lastSave = Date.now();
  const save = async () => {
    state.chunk = chunk;
    state.seen = [...seen].sort();
    await writeFile(STATE, JSON.stringify(state, null, 1) + "\n");
  };

  while (from <= safeHead) {
    if (Date.now() - started > TIME_BUDGET_MS) { log("Temps écoulé : reprise au prochain passage."); break; }
    const to = Math.min(from + chunk - 1, safeHead);
    const r = await getLogs(from, to);
    if (r.archive) {
      // Souvent un seul serveur de la grappe qui a moins d'historique : on réessaie la même plage.
      if (++archiveTries < 12) { await sleep(500 + 200 * archiveTries); continue; }
      archiveTries = 0;
      // La fenêtre gratuite a vraiment dépassé notre position (passages manqués trop longtemps) :
      // les transferts sautés ne sont pas inventés, leurs détenteurs restent « non identifiés ».
      const next = await earliestServed(safeHead);
      if (next > from) {
        log(`Bloc ${from} plus servi gratuitement : saut au bloc ${next}.`);
        state.gaps = (state.gaps || []).concat([[from, next - 1]]);
        from = next; state.lastBlock = next - 1;
      } else if (++failures > 40) { scanError = r.error; break; }
      continue;
    }
    archiveTries = 0;
    if (!r.logs) {
      failures++;
      if (failures % 5 === 0) log(`eth_getLogs ${from}-${to} : ${r.error}`);
      if (failures > 40) { scanError = r.error; log("Trop d'échecs : progression gardée, reprise au prochain passage."); break; }
      chunk = Math.max(MIN_CHUNK, Math.floor(chunk / 2));
      await sleep(Math.min(8000, 300 * failures));
      continue;
    }
    failures = 0;
    for (const l of r.logs) {
      if (l.removed) continue;
      for (const t of [l.topics[1], l.topics[2]]) { const a = topicAddr(t); if (a !== ZERO) seen.add(a); }
      state.transfers++;
    }
    state.lastBlock = to;
    from = to + 1;
    if (r.logs.length < 2000 && chunk < 50000) chunk = Math.min(50000, Math.floor(chunk * 1.25) + 1);
    if (Date.now() - lastSave > 60000) { await save(); lastSave = Date.now(); log(`… bloc ${to} (${safeHead - to} restants, plage ${chunk})`); }
  }
  const scanned = state.lastBlock >= safeHead;
  await save();

  // Soldes actuels lus sur la chaîne (pas reconstruits) : exacts par construction.
  const supply = await call("0x18160ddd");
  const knownSet = new Set(KNOWN.map((k) => k.address));
  const knownRows = [];
  for (const k of KNOWN) {
    const v = await balanceOf(k.address);
    if (v > 0n || k.address !== TOKEN) knownRows.push({ address: k.address, label_en: k.en, label_fr: k.fr, balance: v.toString(), tokens: tokens(v), share: share(v, supply) });
  }
  const knownTotal = knownRows.reduce((s, r) => s + BigInt(r.balance), 0n);
  const candidates = [...seen].filter((a) => !knownSet.has(a));
  let othersCount = 0, othersSum = 0n;
  for (let i = 0; i < candidates.length; i += 8) {
    const vals = await Promise.all(candidates.slice(i, i + 8).map(balanceOf));
    for (const v of vals) if (v > 0n) { othersCount++; othersSum += v; }
  }
  const rest = supply - knownTotal - othersSum; // détenteurs jamais vus dans la fenêtre lue
  const burned = BigInt(knownRows.find((r) => r.address === KNOWN[3].address)?.balance || "0");
  const complete = scanned && rest === 0n;
  const headBlock = await rpc("eth_getBlockByNumber", ["latest", false]).catch(() => null);

  const out = {
    token: "0x7843651bA7845238413ACb85B0F643286dFfa118",
    symbol: "ALPHA",
    chainId: CHAIN_ID,
    decimals: DECIMALS,
    generatedAt: new Date().toISOString(),
    block: headBlock ? num(headBlock.number) : latest,
    blockTime: headBlock ? new Date(num(headBlock.timestamp) * 1000).toISOString() : null,
    method: "Current balances read with balanceOf() and totalSupply() on public BNB Smart Chain nodes, for every address seen in an ALPHA transfer since the oldest block those nodes serve for free.",
    transfersSince: { block: state.windowStart, time: state.windowStartTime ? new Date(state.windowStartTime * 1000).toISOString() : null },
    scannedTo: state.lastBlock,
    complete,
    totalSupply: supply.toString(),
    totalSupplyTokens: tokens(supply),
    burnedTokens: tokens(burned),
    holderCount: knownRows.filter((r) => BigInt(r.balance) > 0n).length + othersCount,
    addressesSeen: seen.size,
    transfers: state.transfers,
    known: knownRows,
    others: { count: othersCount, balance: othersSum.toString(), tokens: tokens(othersSum), share: share(othersSum, supply) },
    unidentified: { balance: rest.toString(), tokens: tokens(rest), share: share(rest, supply) },
    scanError,
    checks: { sumMatchesSupply: rest === 0n, noNegativeRest: rest >= 0n, scannedToHead: scanned },
  };
  await writeFile(OUT, JSON.stringify(out, null, 1) + "\n");
  log(`Bloc ${out.block} · détenteurs ${out.holderCount} · autres ${othersCount} · reste non identifié ${tokens(rest)} ALPHA · complet=${complete}`);
  if (rest < 0n) { console.error("Contrôle échoué : les soldes dépassent l'offre."); process.exitCode = 2; }
  else if (scanError) process.exitCode = 3;
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((e) => { console.error(e); process.exit(1); });
}
