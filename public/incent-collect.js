// 인센티브(보상) 수집기 — 사용자 PC의 브라우저에서 하루 1번 실행한다 (X 리스트 읽기 예약 작업의 첫 단계)
// DefiLlama 풀 목록(yields.llama.fi/pools)이 10MB가 넘어서 Worker 무료 요금제 CPU(10ms)로는 못 읽는다 → 브라우저가 계산해서 작은 결과만 보낸다.
// 사용법 (coin-desk 페이지 안에서): const m = await import("/incent-collect.js?v=1"); await m.run("<쓰기 열쇠>")
//   → 오늘 보상 스냅숏을 보내고, 보상 2년 기록이 14일 넘게 묵었으면 기록 채우기를 뒤에서 시작한다(window.__inch.st가 run → ok/error, 6~10분, 탭을 열어 둬야 함)
//
// 코인마다 계산하는 것 (모두 1년치 달러):
//   풀 보상   = 그 프로토콜(같은 부모 프로토콜 포함) 풀에서 예치자·유동성 공급자가 받는 보상 전부 (어떤 토큰이든) = tvl × apyReward
//   누가 내나 = 풀 보상을 보상 토큰으로 나눔 → [자기 토큰, 체인 토큰, 스테이블(발행사·후원), 그 밖·모름]
//   자기 토큰 = 어디서든 그 코인 토큰으로 지급되는 보상 (체인 토큰이면 생태계 보상 프로그램) — 보상 토큰이 여러 개면 똑같이 나눔
//   합계      = 풀 보상 + (다른 곳에서 자기 토큰으로 준 보상)  — 겹치는 부분은 한 번만
//   기본 수익 = 그 프로토콜 풀 예치자가 보상 말고 받는 수익(거래 수수료·이자) = tvl × apyBase  → 예치자 수익 중 보상 비중(용병 자본)
// 2년 기록: 코인마다 지금 보상의 90%를 덮는 풀 + 예치금이 큰 풀을 골라 풀별 일별 기록(yields.llama.fi/chart)을 달마다 하루 평균으로 더한다.
//   지금 남아 있는 풀만 볼 수 있어서, 문 닫은 풀의 옛 보상은 빠진다(과거 보상은 실제보다 작게 나올 수 있음).
// 한계: 포인트·에어드랍 기대, 거래 보상(트레이딩 리워드)은 풀 데이터에 없어서 안 잡힌다.

const CH = { BSC: "bsc", Avalanche: "avax", "OP Mainnet": "optimism", Optimism: "optimism", "Hyperliquid L1": "hyperliquid", MultiversX: "elrond",
  "zkSync Era": "era", "Polygon zkEVM": "polygon_zkevm", Gnosis: "xdai", "Arbitrum Nova": "arbitrum_nova", Ethereum: "ethereum" };
const chainKey = c => CH[c] || String(c || "").toLowerCase().replace(/\s+/g, "_");
const GENERIC = new Set(["ETH", "BTC", "BNB", "SOL"]); // 여기저기서 '돈'처럼 쓰이는 코인 — 이걸로 준 보상을 그 체인의 보상으로 치지 않음
const PFX = ["X", "ES", "VE", "ST"]; // esGMX·xSUSHI·veCRV 같은 잠근 토큰 (W는 감싼 네이티브: WMON·WS — 길이 상관없이)
const CHAIN_SEC = new Set(["l1", "newl1", "l2", "modular", "pow", "privacy", "pay"]); // 체인 코인은 이름 앞부분만 같은 앱(sonic-market 등)을 잇지 않음
const STABLE = /USD|DAI|GHO|EUR|BOLD|FRAX|PYUSD/; // 스테이블코인으로 주는 보상 = 발행사·후원사가 내는 돈
const APR_CAP = 300; // 아주 작은 풀의 비정상 APR(수만 %)이 합계를 망치지 않게
const HIST_DAYS = 14, NM = 25;
const j = async u => { const r = await fetch(u, { cache: "no-store" }); if (!r.ok) throw new Error(u.split("?")[0] + " " + r.status); return r.json(); };
const kstYm = t => { const d = new Date(t + 9 * 3600e3); return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1; };
const ymI = f => Math.floor(f / 100) * 12 + (f % 100 - 1);

export async function run(key, opt = {}) {
  const st = window.__inc = { st: "run", t0: Date.now() };
  try {
    const [pj, protos, sec, cur] = await Promise.all([j("https://yields.llama.fi/pools"), j("https://api.llama.fi/protocols"), j("/api/sectors"), j("/api/incent?t=" + Date.now()).catch(() => null)]);
    const pools = (pj && pj.data) || [];
    if (pools.length < 3000) throw new Error("풀 목록이 너무 짧음 " + pools.length);
    const root = {}; for (const p of protos || []) if (p && p.slug) root[p.slug] = String(p.parentProtocol || "").replace(/^parent#/, "") || p.slug;
    const coins = (sec.coins || []).filter(c => c && c.sym);
    const byLl = {}; coins.forEach(c => { if (c.ll) (byLl[c.ll] = byLl[c.ll] || []).push(c.sym); });
    // 코인의 DefiLlama 이름(ll)과 풀의 프로젝트 이름을 잇는다 — 부모 이름이 다른 경우가 많음 (sky ↔ parent#maker, kamino ↔ kamino-finance, aerodrome ↔ aero-protocol)
    const norm = s => String(s).toLowerCase().replace(/[-_. ](finance|protocol|dao|labs|network|fi)$/, "").replace(/[^a-z0-9]/g, "");
    const chainish = new Set(coins.filter(c => CHAIN_SEC.has(c.sector)).map(c => c.ll));
    const chainSym = new Set(coins.filter(c => CHAIN_SEC.has(c.sector)).map(c => c.sym));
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
    const out = {}, put = s => out[s] || (out[s] = { inP: 0, own: 0, tot: 0, tvlR: 0, tvlF: 0, nR: 0, top: [], pay: [0, 0, 0, 0], base: 0, fam: [], away: [] });
    const addTop = (o, label, v) => { o.top.push([label, v]); o.top.sort((a, b) => b[1] - a[1]); if (o.top.length > 2) o.top.length = 2; };
    for (const p of pools) {
      const tvl = +p.tvlUsd || 0; if (!(tvl > 0)) continue;
      const r = p.apyReward > 0 && tvl >= 1e4 ? tvl * Math.min(+p.apyReward, APR_CAP) / 100 : 0;
      const fam = famOf(p.project), famSyms = fam ? byLl[fam] : [];
      const label = `${p.project} ${p.symbol || ""} (${p.chain})`.slice(0, 64);
      const ts = r > 0 ? tk(p) : [], tsS = ts.map(k => sym[k.toLowerCase()] || null);
      famSyms.forEach(s => { const o = put(s); o.tvlF += tvl; o.base += tvl * Math.min(Math.max(+p.apyBase || 0, 0), APR_CAP) / 100; o.fam.push([p.pool, r, tvl]);
        if (!(r > 0)) return; o.inP += r; o.tot += r; o.tvlR += tvl; o.nR++; addTop(o, label, r);
        if (!tsS.length) { o.pay[3] += r; return; }
        tsS.forEach(S => { const each = r / tsS.length, who = S && symMap[S];
          o.pay[who && who.has(s) ? 0 : who && [...who].some(x => chainSym.has(x)) ? 1 : S && STABLE.test(S) ? 2 : 3] += each; }); });
      if (!(r > 0) || !ts.length) continue;
      const each = r / ts.length, ownBy = {};
      tsS.forEach(S => { if (S && symMap[S]) symMap[S].forEach(s => { ownBy[s] = (ownBy[s] || 0) + each; }); });
      for (const [s, v] of Object.entries(ownBy)) { const o = put(s); o.own += v; if (!famSyms.includes(s)) { o.tot += v; addTop(o, label, v); o.away.push([p.pool, v, v / r]); } }
    }
    const c = {};
    for (const [s, o] of Object.entries(out)) if (o.tvlF > 0 || o.tot > 0)
      c[s] = [Math.round(o.inP), Math.round(o.own), Math.round(o.tot), Math.round(o.tvlR), Math.round(o.tvlF), o.nR, o.top.map(([l, v]) => [l, Math.round(v)]), o.pay.map(Math.round), Math.round(o.base)];
    const body = { t: Date.now(), np: pools.length, nt: Object.keys(sym).length, nw: want.length, c };
    st.n = Object.keys(c).length; st.top = Object.entries(c).sort((a, b) => b[1][2] - a[1][2]).slice(0, 8).map(([s, v]) => s + " " + Math.round(v[2] / 1e6) + "M");
    if (opt.dry) { st.st = "dry"; st.body = body; st.out = out; return st; }
    const r = await fetch("/api/incent-put", { method: "POST", headers: { "content-type": "application/json", "x-key": String(key || "") }, body: JSON.stringify(body) });
    st.put = r.status + " " + (await r.text()).slice(0, 120); st.st = r.ok ? "ok" : "fail";
    // 2년 기록: 14일 넘게 묵었거나 처음이면 뒤에서 채운다 (opt.hist === true면 무조건, false면 안 함)
    const ht = cur && cur.hist && cur.hist.t || 0;
    if (opt.hist !== false && (opt.hist === true || Date.now() - ht > HIST_DAYS * 86400e3)) { st.hist = "started"; runHist(key, out, opt); }
    else st.hist = "fresh " + Math.round((Date.now() - ht) / 86400e3) + "d";
  } catch (e) { st.st = "error"; st.err = String(e && e.message || e).slice(0, 200); }
  st.ms = Date.now() - st.t0;
  return st;
}

// 풀별 일별 기록 → 코인별 달마다 하루 평균 [보상 25칸, 기본 수익 25칸]
async function runHist(key, out, opt = {}) {
  const st = window.__inch = { st: "run", t0: Date.now(), done: 0 };
  try {
    const now = Date.now(), endYm = kstYm(now), end = ymI(endYm), start = end - NM + 1;
    const firstYm = Math.floor(start / 12) * 100 + start % 12 + 1;
    const need = {}, plan = {};
    for (const [s, o] of Object.entries(out)) {
      const fam = o.fam.slice().sort((a, b) => b[1] - a[1]), pick = new Map(); let acc = 0;
      for (const [id, r] of fam) { if (!(r > 0) || acc >= 0.85 * o.inP || pick.size >= 6) break; pick.set(id, 1); acc += r; }
      fam.filter(x => !pick.has(x[0]) && x[2] >= 5e6).sort((a, b) => b[2] - a[2]).slice(0, 3).forEach(x => pick.set(x[0], 1));
      const away = o.away.slice().sort((a, b) => b[1] - a[1]); let acc2 = 0; const awayT = away.reduce((p, x) => p + x[1], 0), awayPick = new Map();
      for (const [id, v, frac] of away) { if (acc2 >= 0.85 * awayT || awayPick.size >= 4) break; awayPick.set(id, frac); acc2 += v; }
      if (!pick.size && !awayPick.size) continue;
      const covR = [...pick.keys()].reduce((p, id) => p + (fam.find(x => x[0] === id) || [0, 0])[1], 0) + acc2;
      plan[s] = { pick, awayPick, cov: o.tot > 0 ? Math.min(1, covR / o.tot) : 1 };
      [...pick.keys(), ...awayPick.keys()].forEach(id => { need[id] = 1; });
    }
    const ids = Object.keys(need); st.total = ids.length;
    if (opt.plan) { st.st = "plan"; return st; }
    const series = {}; // pool → [R[25], B[25]] 하루 평균
    // 내려받기는 Web Worker에서: 창이 숨겨져 있으면 페이지의 setTimeout이 1분에 한 번으로 늦춰져서(크롬 절전) 30분 넘게 걸림.
    // DefiLlama 무료 API는 한꺼번에 부르면 30초쯤 막힌다 → 하나씩, 1.2초 쉬고, 실패하면 30초 뒤 한 번 더 (풀 150~250개 = 6~10분)
    const startTs = Date.UTC(Math.floor(start / 12), start % 12, 1) - 9 * 3600e3;
    const wsrc = `onmessage = async e => { const { ids, gap, from } = e.data, nap = ms => new Promise(r => setTimeout(r, ms));
      for (const id of ids) { let d = null;
        for (let k = 0; k < 2 && !d; k++) { try { const r = await fetch("https://yields.llama.fi/chart/" + id, { cache: "no-store" }); if (r.ok) d = await r.json(); } catch (x) {} if (!d && k === 0) await nap(30000); }
        postMessage({ id, d: d ? (d.data || []).filter(x => Date.parse(x.timestamp) >= from).map(x => [x.timestamp, +x.tvlUsd || 0, +x.apyReward || 0, +x.apyBase || 0]) : null });
        await nap(gap); }
      postMessage({ end: 1 }); };`;
    const wurl = URL.createObjectURL(new Blob([wsrc], { type: "text/javascript" })), wk = new Worker(wurl);
    const agg = rows => { // 달마다: 기록 1개당 평균 × (기록이 있는 날 ÷ 그 달 날수) — 하루에 기록이 2개인 날·중간에 생긴 풀 모두 공평하게
      const R = Array(NM).fill(0), B = Array(NM).fill(0), cnt = Array(NM).fill(0), days = Array.from({ length: NM }, () => new Set());
      for (const [ts, tvl, ar, ab] of rows) { const t = Date.parse(ts); if (!(t > 0)) continue; const i = ymI(kstYm(t)) - start; if (i < 0 || i >= NM) continue;
        R[i] += tvl * Math.min(Math.max(ar, 0), APR_CAP) / 100 / 365; B[i] += tvl * Math.min(Math.max(ab, 0), APR_CAP) / 100 / 365; cnt[i]++; days[i].add(new Date(t + 9 * 3600e3).getUTCDate()); }
      for (let i = 0; i < NM; i++) { if (!cnt[i]) continue; const mi = start + i, y = Math.floor(mi / 12), mo = mi % 12;
        const dim = i === NM - 1 ? Math.max(1, new Date(now + 9 * 3600e3).getUTCDate()) : new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(), f = Math.min(1, days[i].size / dim);
        R[i] = R[i] / cnt[i] * f; B[i] = B[i] / cnt[i] * f; }
      return [R, B]; };
    await new Promise(res => { wk.onmessage = e => { const x = e.data; if (x.end) return res(); st.done++; if (x.d) series[x.id] = agg(x.d); else st.fail = (st.fail || 0) + 1; };
      wk.onerror = () => res(); wk.postMessage({ ids, gap: 1200, from: startTs }); });
    wk.terminate(); URL.revokeObjectURL(wurl);
    const m = {};
    for (const [s, p] of Object.entries(plan)) {
      const R = Array(NM).fill(0), B = Array(NM).fill(0); let got = 0;
      p.pick.forEach((_, id) => { const x = series[id]; if (!x) return; got++; for (let i = 0; i < NM; i++) { R[i] += x[0][i]; B[i] += x[1][i]; } });
      p.awayPick.forEach((frac, id) => { const x = series[id]; if (!x) return; got++; for (let i = 0; i < NM; i++) R[i] += x[0][i] * frac; });
      if (got) m[s] = [R.map(Math.round), B.map(Math.round), Math.round(p.cov * 100), got];
    }
    const body = { kind: "hist", t: now, first: firstYm, n: NM, m };
    st.n = Object.keys(m).length; st.pools = ids.length;
    if (opt.dry) { st.st = "dry"; st.body = body; return st; }
    const r = await fetch("/api/incent-put", { method: "POST", headers: { "content-type": "application/json", "x-key": String(key || "") }, body: JSON.stringify(body) });
    st.put = r.status + " " + (await r.text()).slice(0, 120); st.st = r.ok ? "ok" : "fail";
  } catch (e) { st.st = "error"; st.err = String(e && e.message || e).slice(0, 200); }
  st.ms = Date.now() - st.t0;
  return st;
}
export { runHist };
