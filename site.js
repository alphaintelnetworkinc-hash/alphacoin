/* AlphaCoin (ALPHA) — langue, copie de l'adresse, ajout au portefeuille, graphique */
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

  // Graphique : chargé seulement à la demande (plus léger, rien d'externe avant le clic)
  const chartBtn = document.getElementById("loadchart");
  if (chartBtn) chartBtn.addEventListener("click", () => {
    const box = document.getElementById("chartbox");
    const frame = document.createElement("iframe");
    frame.src = "https://dexscreener.com/bsc/0x7AFD534E82540a19b2ecbD83d809812CeFcddBBb?embed=1&theme=dark&info=0";
    frame.title = "ALPHA/USDT";
    frame.loading = "lazy";
    frame.referrerPolicy = "no-referrer";
    box.replaceChildren(frame);
    box.classList.add("on");
  });

  // Année du pied de page
  const y = document.getElementById("year");
  if (y) y.textContent = String(new Date().getFullYear());
}
