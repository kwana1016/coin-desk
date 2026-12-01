// 인센티브(보상) 체크 — 계산은 사용자 PC 브라우저(public/incent-collect.js)가 하고, Worker는 받아서 달마다 쌓기만 한다.
// (DefiLlama 풀 목록이 10MB가 넘어 무료 요금제 CPU 10ms로는 못 읽는다. 무료 API에는 프로토콜별 '토큰 인센티브' 값도 없다.)
// kv incent     = {t, np, nt, nw, c:{SYM:[풀보상, 자기토큰보상, 합계, 보상받는TVL, 전체TVL, 보상풀수, [[출처,금액],…]]}, h:{SYM:{YYYYMM:[합계누적, 횟수]}}}
// kv incent_key = 쓰기 열쇠 (D1에만 있고 어떤 API도 돌려주지 않는다)

const HDR = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const out = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HDR });

export async function apiIncent(db) {
  const r = await db.prepare("SELECT v FROM kv WHERE k = 'incent'").first();
  return r && r.v ? r.v : "null";
}

const same = (a, b) => { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !b) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const num = x => typeof x === "number" && isFinite(x) && x >= 0 && x < 1e13;

export async function putIncent(request, env) {
  if (request.method !== "POST") return out({ error: "POST only" }, 405);
  const k = await env.DB.prepare("SELECT v FROM kv WHERE k = 'incent_key'").first();
  if (!k || !same(request.headers.get("x-key") || "", k.v)) return out({ error: "key" }, 403);
  const text = await request.text();
  if (text.length > 300000) return out({ error: "too big" }, 413);
  let b; try { b = JSON.parse(text); } catch (e) { return out({ error: "json" }, 400); }
  if (!b || typeof b.c !== "object" || !b.c) return out({ error: "shape" }, 400);
  const c = {};
  for (const [s, v] of Object.entries(b.c).slice(0, 800)) {
    if (!/^[A-Za-z0-9.$_-]{1,20}$/.test(s) || !Array.isArray(v) || !v.slice(0, 6).every(num)) continue;
    const top = (Array.isArray(v[6]) ? v[6] : []).slice(0, 3).filter(x => Array.isArray(x) && typeof x[0] === "string" && num(x[1])).map(x => [x[0].slice(0, 80), Math.round(x[1])]);
    c[s] = [...v.slice(0, 6).map(Math.round), top];
  }
  if (Object.keys(c).length < 10) return out({ error: "too few coins" }, 400);
  const now = Date.now(), d = new Date(now + 9 * 3600e3), ym = d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
  const old = await env.DB.prepare("SELECT v FROM kv WHERE k = 'incent'").first();
  let h = {}; try { h = (old && old.v && JSON.parse(old.v).h) || {}; } catch (e) { h = {}; }
  const cut = (d.getUTCFullYear() - 2) * 100 + d.getUTCMonth() + 1; // 25달만 남김
  for (const [s, v] of Object.entries(c)) { const m = h[s] = h[s] || {}; const x = m[ym] || [0, 0]; m[ym] = [x[0] + v[2], x[1] + 1]; }
  for (const m of Object.values(h)) for (const y of Object.keys(m)) if (+y < cut) delete m[y];
  const v = JSON.stringify({ t: num(b.t) ? b.t : now, at: now, np: num(b.np) ? b.np : null, nt: num(b.nt) ? b.nt : null, nw: num(b.nw) ? b.nw : null, c, h });
  await env.DB.prepare("INSERT OR REPLACE INTO kv (k, v, ts) VALUES ('incent', ?1, ?2)").bind(v, now).run();
  return out({ ok: true, n: Object.keys(c).length, ym });
}
