/* AlphaCoin (ALPHA) — langue, copie de l'adresse, ajout au portefeuille, parts actuelles */
{
  const root = document.documentElement;
  const TOKEN = {
    address: "0x7843651bA7845238413ACb85B0F643286dFfa118",
    symbol: "ALPHA",
    decimals: 18,
    image: "https://alphaintelnetworkinc-hash.github.io/alphacoin/logo.png"
  };

  // Langue : choix mémorisé, sinon langue du navigateur
  const titles = { en: root.dataset.titleEn, fr: root.dataset.titleFr };
  const setLang = (l) => {
    root.lang = l;
    if (titles[l]) document.title = titles[l];
    document.querySelectorAll(".lang button").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.set === l)));
    try { localStorage.setItem("alpha-lang", l); } catch (e) {}
  };
  let start = "en";
  try { start = localStorage.getItem("alpha-lang") || ""; } catch (e) { start = ""; }
  if (start !== "en" && start !== "fr") start = (navigator.language || "en").toLowerCase().startsWith("fr") ? "fr" : "en";
  setLang(start);
  document.querySelectorAll(".lang button").forEach((b) => b.addEventListener("click", () => setLang(b.dataset.set)));

  const say = (el, en, fr) => { if (el) el.textContent = root.lang === "fr" ? fr : en; };

  // Copier l'adresse du contrat
  const copyBtn = document.getElementById("copy");
  const status = document.getElementById("status");
  if (copyBtn) copyBtn.addEventListener("click", () => {
    const done = () => say(status, "Address copied. Always compare it with BscScan before use.", "Adresse copiée. Compare-la toujours avec BscScan avant de l'utiliser.");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(TOKEN.address).then(done).catch(() =>
        say(status, "Copy was blocked: select the address and copy it by hand.", "La copie a été bloquée : sélectionne l'adresse et copie-la à la main."));
    } else {
      say(status, "Select the address and copy it by hand.", "Sélectionne l'adresse et copie-la à la main.");
    }
  });

  // Ajouter ALPHA à un portefeuille (MetaMask, Trust, Rabby…)
  const addBtn = document.getElementById("add");
  if (addBtn) addBtn.addEventListener("click", async () => {
    const eth = window.ethereum;
    if (!eth || !eth.request) {
      say(status, "No browser wallet found. Add the token by hand with the address above (BNB Smart Chain, 18 decimals).", "Aucun portefeuille détecté. Ajoute le jeton à la main avec l'adresse ci-dessus (BNB Smart Chain, 18 décimales).");
      return;
    }
    try {
      const chain = await eth.request({ method: "eth_chainId" });
      if (chain !== "0x38") {
        try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x38" }] }); }
        catch (e) { say(status, "Switch your wallet to BNB Smart Chain, then try again.", "Passe ton portefeuille sur BNB Smart Chain, puis réessaie."); return; }
      }
      const ok = await eth.request({ method: "wallet_watchAsset", params: { type: "ERC20", options: TOKEN } });
      if (ok) say(status, "ALPHA was added to your wallet.", "ALPHA a été ajouté à ton portefeuille.");
      else say(status, "Your wallet did not add the token.", "Ton portefeuille n'a pas ajouté le jeton.");
    } catch (e) {
      say(status, "Your wallet refused the request.", "Ton portefeuille a refusé la demande.");
    }
  });

  // Parts actuelles : lecture automatique publiée par le dépôt (holders.json),
  // avec repli en direct sur un nœud public BNB Chain. Rien n'est inventé :
  // si aucune source ne répond, la page le dit.
  const live = document.getElementById("live");
  if (live) {
    const tbody = live.querySelector("tbody");
    const bar = document.getElementById("live-bar");
    const note = document.getElementById("live-note");
    const HOLDERS_TAB = "https://bscscan.com/token/" + TOKEN.address + "#balances";
    const KNOWN = [
      ["0xd7385f4900ab91a27b267663ed14c7ffd4612672", "Kursin treasury (wallet set at deployment)", "Trésorerie Kursin (portefeuille fixé au déploiement)"],
      ["0x5245fdb3906c00828a364f8780c875a872a2efba", "Second wallet set at deployment", "Second portefeuille fixé au déploiement"],
      ["0x7afd534e82540a19b2ecbd83d809812cefcddbbb", "ALPHA / USDT pool on PancakeSwap V2", "Pool ALPHA / USDT sur PancakeSwap V2"],
      ["0x000000000000000000000000000000000000dead", "Burn address (tokens out of circulation)", "Adresse de brûlage (jetons retirés de la circulation)"],
    ];
    const RPCS = ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org", "https://bsc.drpc.org", "https://1rpc.io/bnb"];
    const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
    const bi = (en, fr) => { const f = document.createDocumentFragment(); const a = el("span", null, en); a.dataset.l = "en"; const b = el("span", null, fr); b.dataset.l = "fr"; f.append(a, b); return f; };
    const pad18 = (raw) => raw.padStart(19, "0");
    const fmtTokens = (raw) => {
      const p = pad18(raw);
      const i = BigInt(p.slice(0, -18));
      const f = p.slice(-18, -16);
      const en = i.toLocaleString("en-US") + (f !== "00" ? "." + f : "");
      const fr = i.toLocaleString("fr-FR") + (f !== "00" ? "," + f : "");
      return [en, fr];
    };
    // part en millionièmes -> texte tronqué à 2 décimales
    const pct = (part, total) => {
      if (total <= 0n) return ["—", "—"];
      const m = (part * 1000000n) / total; // 1 = 0,0001 %
      if (part > 0n && m < 100n) return ["< 0.01%", "< 0,01 %"];
      const c = m / 100n; const s = (c / 100n).toString() + "." + (c % 100n).toString().padStart(2, "0");
      return [s + "%", s.replace(".", ",") + " %"];
    };
    const fmtDate = (iso) => {
      const d = new Date(iso);
      const o = { dateStyle: "long", timeStyle: "short" };
      return [d.toLocaleString("en-GB", o), d.toLocaleString("fr-FR", o)];
    };

    const render = (rows, total, others, meta) => {
      tbody.replaceChildren();
      bar.replaceChildren();
      const all = rows.filter((r) => !r.after).concat([others], rows.filter((r) => r.after));
      all.forEach((r, i) => {
        const b = BigInt(r.balance);
        const tr = el("tr");
        const td = el("td");
        const who = el("span", "who");
        const dot = el("span", "dot c" + (r.color ?? i));
        who.append(dot, bi(r.en, r.fr));
        td.append(who);
        if (r.address) {
          const a = el("a", "mono", r.address);
          a.href = "https://bscscan.com/address/" + r.address; a.target = "_blank"; a.rel = "noopener";
          td.append(a);
        } else if (r.link) {
          const a = el("a", null); a.href = HOLDERS_TAB; a.target = "_blank"; a.rel = "noopener";
          a.append(bi("See them on BscScan", "Les voir sur BscScan"));
          td.append(a);
        }
        const [ten, tfr] = fmtTokens(r.balance);
        const [pen, pfr] = pct(b, total);
        const t1 = el("td", "num"); t1.append(bi(ten, tfr));
        const t2 = el("td", "num"); t2.append(bi(pen, pfr));
        tr.append(td, t1, t2);
        tbody.append(tr);
        if (b > 0n && total > 0n) {
          const seg = el("i", "c" + (r.color ?? i));
          seg.style.width = (Number((b * 100000n) / total) / 1000) + "%";
          bar.append(seg);
        }
      });
      note.replaceChildren(bi(meta.en, meta.fr));
      note.classList.toggle("warn", !!meta.warn);
    };

    const fromJson = (j) => {
      const total = BigInt(j.totalSupply);
      const rows = j.known.filter((k) => BigInt(k.balance) > 0n || KNOWN.slice(0, 3).some((x) => x[0] === k.address))
        .map((k) => {
          const idx = KNOWN.findIndex((x) => x[0] === k.address);
          return { address: k.address, en: k.label_en, fr: k.label_fr, balance: k.balance, color: idx === 3 ? 4 : idx >= 0 ? idx : 5 };
        });
      const n = j.others.count;
      const others = {
        en: n == null ? "Other holders" : `Other holders (${n.toLocaleString("en-US")} ${n === 1 ? "address" : "addresses"})`,
        fr: n == null ? "Autres détenteurs" : `Autres détenteurs (${n.toLocaleString("fr-FR")} ${n === 1 ? "adresse" : "adresses"})`,
        balance: j.others.balance, color: 3, link: true,
      };
      const [den, dfr] = fmtDate(j.blockTime || j.generatedAt);
      const [sen, sfr] = fmtTokens(j.totalSupply);
      const rest = j.unidentified ? BigInt(j.unidentified.balance) : 0n;
      const since = j.transfersSince && j.transfersSince.time ? fmtDate(j.transfersSince.time).map((x) => x.replace(/ (at|à) .*/, "")) : null;
      if (rest > 0n) rows.push({ en: since ? `Not identified yet (no transfer since ${since[0]})` : "Not identified yet", fr: since ? `Pas encore identifiés (aucun transfert depuis le ${since[1]})` : "Pas encore identifiés", balance: rest.toString(), color: 5, link: true, after: true });
      const bad = j.checks && j.checks.noNegativeRest === false;
      let en = `Read on the chain on ${den} (block ${j.block.toLocaleString("en-US")}): current balances from balanceOf(), supply ${sen} ALPHA from totalSupply(). Updated automatically every 6 hours.`;
      let fr = `Lu sur la chaîne le ${dfr} (bloc ${j.block.toLocaleString("fr-FR")}) : soldes actuels via balanceOf(), offre de ${sfr} ALPHA via totalSupply(). Mis à jour automatiquement toutes les 6 heures.`;
      if (j.complete) { en += " Every holder is accounted for: the balances add up exactly to the supply."; fr += " Tous les détenteurs sont comptés : les soldes s'additionnent exactement à l'offre."; }
      else if (rest > 0n) { en += " Free public nodes only keep recent transfers, so wallets that have not moved since then are counted together until they move again."; fr += " Les nœuds publics gratuits ne gardent que les transferts récents : les portefeuilles qui n'ont pas bougé depuis sont comptés ensemble jusqu'à leur prochain mouvement."; }
      if (bad) { en = "Warning: the last reading did not match the chain's totals, so these figures may be wrong. Check them on BscScan. " + en; fr = "Attention : la dernière lecture ne correspondait pas aux totaux de la chaîne, ces chiffres peuvent être faux. Vérifie-les sur BscScan. " + fr; }
      render(rows, total, others, { en, fr, warn: bad });
    };

    const rpcCall = async (data) => {
      for (const url of RPCS) {
        try {
          const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: TOKEN.address, data }, "latest"] }) });
          const j = await r.json();
          if (j.result && j.result !== "0x") return BigInt(j.result);
        } catch (e) {}
      }
      throw new Error("rpc");
    };
    const fromRpc = async (jsonDate) => {
      const total = await rpcCall("0x18160ddd");
      const rows = [];
      for (let i = 0; i < KNOWN.length; i++) {
        const [a, en, fr] = KNOWN[i];
        const b = await rpcCall("0x70a08231" + a.slice(2).padStart(64, "0"));
        if (b > 0n || i < 3) rows.push({ address: a, en, fr, balance: b.toString(), color: i === 3 ? 4 : i });
      }
      const rest = total - rows.reduce((s, r) => s + BigInt(r.balance), 0n);
      const [den, dfr] = fmtDate(new Date().toISOString());
      let en = `Read live from a public BNB Chain node on ${den}. The number of other holders needs the full reading, which is not available right now.`;
      let fr = `Lu en direct sur un nœud public BNB Chain le ${dfr}. Le nombre d'autres détenteurs demande la lecture complète, qui n'est pas disponible pour le moment.`;
      if (jsonDate) { const [oen, ofr] = fmtDate(jsonDate); en += ` Last full reading: ${oen}.`; fr += ` Dernière lecture complète : ${ofr}.`; }
      render(rows, total, { en: "Other holders", fr: "Autres détenteurs", balance: rest.toString(), color: 3, link: true }, { en, fr });
    };
    const fail = () => {
      note.replaceChildren(bi("The automatic reading is not available right now. The Holders tab on BscScan shows the current share of each wallet.",
        "La lecture automatique n'est pas disponible pour le moment. L'onglet Holders de BscScan montre la part actuelle de chaque portefeuille."));
      note.classList.add("warn");
      tbody.querySelectorAll("td.num").forEach((t) => { t.textContent = "—"; });
    };

    (async () => {
      let j = null;
      for (const src of ["https://raw.githubusercontent.com/alphaintelnetworkinc-hash/alphacoin/main/holders.json", "holders.json"]) {
        try {
          const r = await fetch(src + "?t=" + Math.floor(Date.now() / 300000), { cache: "no-store" });
          if (r.ok) { const x = await r.json(); if (x && x.totalSupply && x.known) { if (!j || x.block > j.block) j = x; } }
        } catch (e) {}
        if (j && Date.now() - Date.parse(j.generatedAt) < 2 * 86400000) break;
      }
      const fresh = j && Date.now() - Date.parse(j.generatedAt) < 3 * 86400000;
      if (j && fresh) return fromJson(j);
      try { await fromRpc(j && (j.blockTime || j.generatedAt)); }
      catch (e) { if (j) fromJson(j); else fail(); }
    })();
  }

  // Année du pied de page
  const y = document.getElementById("year");
  if (y) y.textContent = String(new Date().getFullYear());
}
