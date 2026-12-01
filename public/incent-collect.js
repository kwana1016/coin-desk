// 인센티브(보상) 수집기 — 사용자 PC의 브라우저에서 하루 1번 실행한다 (X 리스트 읽기 예약 작업의 마지막 단계)
// DefiLlama 풀 목록(yields.llama.fi/pools)이 10MB가 넘어서 Worker 무료 요금제 CPU(10ms)로는 못 읽는다 → 브라우저가 계산해서 작은 결과만 보낸다.
// 사용법 (coin-desk 페이지 안에서): const m = await import("/incent-collect.js?v=1"); await m.run("<쓰기 열쇠>")
//
// 코인마다 계산하는 것 (모두 1년치 달러):
//   풀 보상   = 그 프로토콜(같은 부모 프로토콜 포함) 풀에서 예치자·유동성 공급자가 받는 보상 전부 (어떤 토큰이든) = tvl × apyReward
//   자기 토큰 = 어디서든 그 코인 토큰으로 지급되는 보상 (체인 토큰이면 생태계 보상 프로그램) — 보상 토큰이 여러 개면 똑같이 나눔
//   합계      = 풀 보상 + (다른 곳에서 자기 토큰으로 준 보상)  — 겹치는 부분은 한 번만
// 한계: 포인트·에어드랍 기대, 거래 보상(트레이딩 리워드)은 풀 데이터에 없어서 안 잡힌다.

const CH = { BSC: "bsc", Avalanche: "avax", "OP Mainnet": "optimism", Optimism: "optimism", "Hyperliquid L1": "hyperliquid", MultiversX: "elrond",
  "zkSync Era": "era", "Polygon zkEVM": "polygon_zkevm", Gnosis: "xdai", "Arbitrum Nova": "arbitrum_nova", Ethereum: "ethereum" };
const chainKey = c => CH[c] || String(c || "").toLowerCase().replace(/\s+/g, "_");
const GENERIC = new Set(["ETH", "BTC", "BNB", "SOL"]); // 여기저기서 '돈'처럼 쓰이는 코인 — 이걸로 준 보상을 그 체인의 보상으로 치지 않음
const PFX = ["X", "ES", "VE", "ST"]; // esGMX·xSUSHI·veCRV 같은 잠근 토큰 (W는 감싼 네이티브: WMON·WS — 길이 상관없이)
const CHAIN_SEC = new Set(["l1", "newl1", "l2", "modular", "pow", "privacy", "pay"]); // 체인 코인은 이름 앞부분만 같은 앱(sonic-market 등)을 잇지 않음
const APR_CAP = 300; // 아주 작은 풀의 비정상 APR(수만 %)이 합계를 망치지 않게
const j = async u => { const r = await fetch(u, { cache: "no-store" }); if (!r.ok) throw new Error(u.split("?")[0] + " " + r.status); return r.json(); };

export async function run(key, opt = {}) {
  const st = window.__inc = { st: "run", t0: Date.now() };
  try {
    const [pj, protos, sec] = await Promise.all([j("https://yields.llama.fi/pools"), j("https://api.llama.fi/protocols"), j("/api/sectors")]);
    const pools = (pj && pj.data) || [];
    if (pools.length < 3000) throw new Error("풀 목록이 너무 짧음 " + pools.length);
    const root = {}; for (const p of protos || []) if (p && p.slug) root[p.slug] = String(p.parentProtocol || "").replace(/^parent#/, "") || p.slug;
    const coins = (sec.coins || []).filter(c => c && c.sym);
    const byLl = {}; coins.forEach(c => { if (c.ll) (byLl[c.ll] = byLl[c.ll] || []).push(c.sym); });
    // 코인의 DefiLlama 이름(ll)과 풀의 프로젝트 이름을 잇는다 — 부모 이름이 다른 경우가 많음 (sky ↔ parent#maker, kamino ↔ kamino-finance, aerodrome ↔ aero-protocol)
    const norm = s => String(s).toLowerCase().replace(/[-_. ](finance|protocol|dao|labs|network|fi)$/, "").replace(/[^a-z0-9]/g, "");
    const chainish = new Set(coins.filter(c => CHAIN_SEC.has(c.sector)).map(c => c.ll));
    const rootLl = {}, nl = {}; Object.keys(byLl).forEach(ll => { nl[norm(ll)] = ll; });
    const link = (slug, r) => { if (rootLl[r]) return; const hit = byLl[r] ? r : byLl[slug] ? slug : nl[norm(r)] || (Object.keys(byLl).find(ll => !chainish.has(ll) && slug.startsWith(ll + "-")) || null); rootLl[r] = hit || null; };
    Object.entries(root).forEach(([slug, r]) => link(slug, r));
    const famOf = proj => { const r = root[proj] || proj; if (!(r in rootLl)) link(proj, r); return rootLl[r] || null; };
    // 보상 토큰 주소 → 심볼 (coins.llama.fi, 80개씩)
    const rw = pools.filter(p => p.apyReward > 0 && p.tvlUsd >= 1e4);
    const tk = p => (p.rewardTokens || []).map(a => { const s = String(a || ""); return chainKey(p.chain) + ":" + (s.startsWith("0x") ? s.toLowerCase() : s); });
    const want = [...new Set(rw.flatMap(tk))], sym = {};
    for (let i = 0; i < want.length; i += 80) {
      try { const d = await j("https://coins.llama.fi/prices/current/" + want.slice(i, i + 80).map(encodeURIComponent).join(","));
        for (const [k, v] of Object.entries(d.coins || {})) if (v && v.symbol) sym[k.toLowerCase()] = String(v.symbol).toUpperCase(); } catch (e) { /* 한 묶음 실패는 건너뜀 */ }
    }
    const symMap = {}; coins.forEach(c => { const S = String(c.sym).toUpperCase(); if (GENERIC.has(S)) return; (symMap[S] = symMap[S] || new Set()).add(c.sym);
      (symMap["W" + S] = symMap["W" + S] || new Set()).add(c.sym);
      if (S.length >= 3) PFX.forEach(x => (symMap[x + S] = symMap[x + S] || new Set()).add(c.sym)); });
    const out = {}, put = s => out[s] || (out[s] = { inP: 0, own: 0, tot: 0, tvlR: 0, tvlF: 0, nR: 0, top: [] });
    const addTop = (o, label, v) => { o.top.push([label, v]); o.top.sort((a, b) => b[1] - a[1]); if (o.top.length > 2) o.top.length = 2; };
    for (const p of pools) {
      const tvl = +p.tvlUsd || 0; if (!(tvl > 0)) continue;
      const r = p.apyReward > 0 && tvl >= 1e4 ? tvl * Math.min(+p.apyReward, APR_CAP) / 100 : 0;
      const fam = famOf(p.project), famSyms = fam ? byLl[fam] : [];
      const label = `${p.project} ${p.symbol || ""} (${p.chain})`.slice(0, 64);
      famSyms.forEach(s => { const o = put(s); o.tvlF += tvl; if (r > 0) { o.inP += r; o.tot += r; o.tvlR += tvl; o.nR++; addTop(o, label, r); } });
      if (!(r > 0)) continue;
      const ts = tk(p); if (!ts.length) continue;
      const each = r / ts.length, ownBy = {};
      ts.forEach(k => { const S = sym[k.toLowerCase()]; if (S && symMap[S]) symMap[S].forEach(s => { ownBy[s] = (ownBy[s] || 0) + each; }); });
      for (const [s, v] of Object.entries(ownBy)) { const o = put(s); o.own += v; if (!famSyms.includes(s)) { o.tot += v; addTop(o, label, v); } }
    }
    const c = {};
    for (const [s, o] of Object.entries(out)) if (o.tvlF > 0 || o.tot > 0)
      c[s] = [Math.round(o.inP), Math.round(o.own), Math.round(o.tot), Math.round(o.tvlR), Math.round(o.tvlF), o.nR, o.top.map(([l, v]) => [l, Math.round(v)])];
    const body = { t: Date.now(), np: pools.length, nt: Object.keys(sym).length, nw: want.length, c };
    st.n = Object.keys(c).length; st.top = Object.entries(c).sort((a, b) => b[1][2] - a[1][2]).slice(0, 8).map(([s, v]) => s + " " + Math.round(v[2] / 1e6) + "M");
    if (opt.dry) { st.st = "dry"; st.body = body; return st; }
    const r = await fetch("/api/incent-put", { method: "POST", headers: { "content-type": "application/json", "x-key": String(key || "") }, body: JSON.stringify(body) });
    st.put = r.status + " " + (await r.text()).slice(0, 120); st.st = r.ok ? "ok" : "fail";
  } catch (e) { st.st = "error"; st.err = String(e && e.message || e).slice(0, 200); }
  st.ms = Date.now() - st.t0;
  return st;
}
