#!/usr/bin/env node
/* Main Finder: weekly stats from the Riot API.
   Samples ranked solo/duo matches of the current patch, then writes
     data/tiers.js  (win / pick / ban per lane x elo, our own tier score)
     data/builds.js (runes, spells, items, skill order from Emerald+ games; why/tips texts are kept)
     data/aram.js   (ARAM, queue 450: runes, spells, items, skill order per champion from the same seed players' ARAM games)
   Needs env RIOT_API_KEY. No server: runs in a GitHub Action, output is static files.
   Env knobs: REGIONS (euw1,kr,na1,tr1), PLAYERS (seed players per elo per region), MATCHES (per player),
   RATE_10S / RATE_10M (requests per window per routing host), MAX_REQ (hard stop, for dev keys),
   MIN_BUILD (games a champ needs before its build is replaced), MIN_LANE_BUILD (games a second/third lane needs for its own build), ARAM_MATCHES (ARAM games per seed player, 0 = skip ARAM),
   MIN_ARAM (ARAM games a champ needs before its ARAM build is published), RIOT_HOST (test override, "{host}" is replaced),
   DD_BASE (Data Dragon base, test override), OUT_DIR (repo root). */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);
const KEY = env('RIOT_API_KEY', '').trim().replace(/^["']+|["']+$/g, '').replace(/^X-Riot-Token:\s*/i, '').trim();
if (!KEY) { console.error('RIOT_API_KEY is missing (repo Settings > Secrets and variables > Actions)'); process.exit(1); }
// safe hint about the key, never the key itself
const KEY_HINT = `key length ${KEY.length}, starts with RGAPI-: ${KEY.startsWith('RGAPI-')}, looks like RGAPI-<uuid>: ${/^RGAPI-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(KEY)}`;
console.log(KEY_HINT);
const REGIONS = env('REGIONS', 'euw1,kr,na1,tr1').split(',').map(s => s.trim()).filter(Boolean);
const PLAYERS = +env('PLAYERS', 40), MATCHES = +env('MATCHES', 15);
const RATE_10S = +env('RATE_10S', 450), RATE_2M = +env('RATE_2M', 1e9), RATE_10M = +env('RATE_10M', 27000);
const MAX_REQ = +env('MAX_REQ', 1e9), MIN_BUILD = +env('MIN_BUILD', 60), MIN_LANE_BUILD = +env('MIN_LANE_BUILD', 40);
const ARAM_MATCHES = +env('ARAM_MATCHES', 3), MIN_ARAM = +env('MIN_ARAM', 30);
const MIN_CURRENT = +env('MIN_CURRENT', 3000); // fewer current-patch games than this: previous patch is added
const DRY_RUN = env('DRY_RUN', '') === '1'; // test mode: print a summary, write nothing
const RIOT_HOST = env('RIOT_HOST', 'https://{host}.api.riotgames.com');
const DD = env('DD_BASE', 'https://ddragon.leagueoflegends.com');
const ROOT = env('OUT_DIR', path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..'));
const ROUTE = { euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe', na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas', kr: 'asia', jp1: 'asia', oc1: 'sea', sg2: 'sea', tw2: 'sea', vn2: 'sea' };
const ELOS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master_plus'];
const BUILD_ELOS = new Set(['emerald', 'diamond', 'master_plus']);
const POS = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };
const LANE_LETTER = { top: 'T', jungle: 'J', mid: 'M', adc: 'A', support: 'S' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- rate limited fetch, one queue per host ---------- */
let REQ = 0;
const buckets = {};
async function riot(host, p) {
  if (REQ >= MAX_REQ) throw new Error('MAX_REQ');
  const b = buckets[host] || (buckets[host] = { s: [], d: [], m: [] });
  for (;;) {
    const now = Date.now();
    b.s = b.s.filter(t => now - t < 10_000); b.d = b.d.filter(t => now - t < 120_000); b.m = b.m.filter(t => now - t < 600_000);
    if (b.s.length < RATE_10S && b.d.length < RATE_2M && b.m.length < RATE_10M) break;
    const wait = b.s.length >= RATE_10S ? 10_000 - (now - b.s[0]) : b.d.length >= RATE_2M ? 120_000 - (now - b.d[0]) : 600_000 - (now - b.m[0]);
    await sleep(Math.max(50, wait + 20));
  }
  const t = Date.now(); b.s.push(t); b.d.push(t); b.m.push(t); REQ++;
  const url = RIOT_HOST.replace('{host}', host) + p;
  for (let tries = 0; tries < 5; tries++) {
    let r;
    try { r = await fetch(url, { headers: { 'X-Riot-Token': KEY } }); } catch (e) { await sleep(2000 * (tries + 1)); continue; }
    if (r.status === 429) { await sleep((+(r.headers.get('retry-after') || 5)) * 1000 + 200); continue; }
    if (r.status >= 500) { await sleep(2000 * (tries + 1)); continue; }
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) {
      let msg = ''; try { msg = JSON.stringify(await r.json()); } catch (_) {}
      throw new Error(`API key rejected (${r.status}) on ${host}${p.split('?')[0]} ${msg} | ${KEY_HINT}. 401 = Riot does not know this key (wrong value pasted?), 403 = key expired or not allowed (dev keys expire every 24h: regenerate and update the secret).`);
    }
    if (!r.ok) return null;
    return r.json();
  }
  return null;
}
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }

/* ---------- static data ---------- */
const VERS = await getJSON(DD + '/api/versions.json');
const ver = VERS[0];
const mm = v => v.split('.').slice(0, 2).join('.');
const PATCH = mm(ver), PREV = (VERS.map(mm).find(x => x !== PATCH)) || '';
const itemData = (await getJSON(`${DD}/cdn/${ver}/data/en_US/item.json`)).data;
const champData = (await getJSON(`${DD}/cdn/${ver}/data/en_US/champion.json`)).data;
const SPELLS = (await getJSON(`${DD}/cdn/${ver}/data/en_US/summoner.json`)).data;
const champByKey = {}; for (const c of Object.values(champData)) champByKey[c.key] = c.id;
const itemName = id => (itemData[id] && itemData[id].name) || '';
const isBoots = id => { const it = itemData[id]; return !!it && (it.tags || []).includes('Boots') && (it.from || []).length > 0; };
const isFinished = (id, map = '11') => {
  const it = itemData[id]; if (!it) return false;
  if ((it.into || []).length) return false;
  if ((it.tags || []).some(t => t === 'Consumable' || t === 'Trinket')) return false;
  if (it.maps && it.maps[map] === false) return false;
  return (it.gold && it.gold.total >= 2000) && !isBoots(id);
};
const isStarter = id => { const it = itemData[id]; return !!it && it.gold && it.gold.total <= 500 && !(it.tags || []).includes('Trinket'); };

/* ---------- 1. seed players per region x elo ---------- */
const TIER_Q = { iron: 'IRON', bronze: 'BRONZE', silver: 'SILVER', gold: 'GOLD', platinum: 'PLATINUM', emerald: 'EMERALD', diamond: 'DIAMOND' };
async function seeds(pf, elo) {
  let list = [];
  if (elo === 'master_plus') {
    for (const lg of ['challengerleagues', 'grandmasterleagues', 'masterleagues']) {
      const d = await riot(pf, `/lol/league/v4/${lg}/by-queue/RANKED_SOLO_5x5`);
      if (d && d.entries) list.push(...d.entries);
      if (list.length >= PLAYERS * 3) break;
    }
  } else {
    for (const div of ['I', 'II', 'III', 'IV']) {
      const d = await riot(pf, `/lol/league/v4/entries/RANKED_SOLO_5x5/${TIER_Q[elo]}/${div}?page=1`);
      if (Array.isArray(d)) list.push(...d);
    }
  }
  list = list.filter(e => e.puuid && !e.inactive);
  const busy = list.filter(e => (e.wins || 0) + (e.losses || 0) >= 30); // players who actually play this season
  if (busy.length >= PLAYERS) list = busy;
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list.slice(0, PLAYERS).map(e => e.puuid);
}

/* ---------- 2. collect matches ---------- */
const since = Math.floor(Date.now() / 1000) - 14 * 86400;
const seen = new Set();
// two accumulators: current patch and previous patch. T[elo][lane][champ] = {g,w}; T[elo]._m matches; T[elo]._b bans. B[champ][lane] = build aggregates
const ST = { cur: { T: {}, B: {}, MU: {}, DUR: {}, A: {}, n: 0, an: 0 }, prev: { T: {}, B: {}, MU: {}, DUR: {}, A: {}, n: 0, an: 0 } };
let T, B, MU, DUR;
// power curve: win rate by game length, 3 buckets (< 25 min, 25-32 min, > 32 min)
const MIN_CURVE = +env('MIN_CURVE', 40);
const durBucket = s => s < 1500 ? 0 : s <= 1920 ? 1 : 2;
const MIN_MU = +env('MIN_MU', 25); // games a lane matchup needs before its win rate is published
const bucket = elo => T[elo] || (T[elo] = { _m: 0, _b: {}, top: {}, jungle: {}, mid: {}, adc: {}, support: {} });
const deepAdd = (a, b) => { for (const k of Object.keys(b)) { const v = b[k]; if (typeof v === 'number') a[k] = (a[k] || 0) + v; else if (Array.isArray(v)) { a[k] = a[k] || v.map(() => ({})); v.forEach((x, i) => deepAdd(a[k][i] || (a[k][i] = {}), x)); } else if (v && typeof v === 'object') deepAdd(a[k] || (a[k] = {}), v); } return a; };
const patchOf = m => { const v = mm(String(m.info && m.info.gameVersion || '0.0')); return v === PATCH ? 'cur' : v === PREV ? 'prev' : ''; };
const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
let matchesUsed = 0, stopped = false;

function addMatch(m, elo, tl, which) {
  const info = m.info;
  if (!info || info.queueId !== 420 || !which) return false;
  ({ T, B, MU, DUR } = ST[which]); ST[which].n++;
  const db = durBucket(info.gameDuration || 0);
  const laneOf = {};
  const tb = bucket(elo), ta = bucket('all');
  for (const t of [tb, ta]) t._m++;
  for (const team of info.teams || []) for (const bn of team.bans || []) {
    const id = champByKey[bn.championId]; if (id) { inc(tb._b, id); inc(ta._b, id); }
  }
  const frames = tl && tl.info && tl.info.frames;
  for (const p of info.participants) {
    const lane = POS[p.teamPosition]; const id = champId(p.championName);
    if (!lane || !id) continue;
    (laneOf[lane] || (laneOf[lane] = [])).push([id, p.win, p.teamId]);
    { const d = (DUR[id] || (DUR[id] = [{ g: 0, w: 0 }, { g: 0, w: 0 }, { g: 0, w: 0 }]))[db]; d.g++; if (p.win) d.w++; }
    for (const t of [tb, ta]) { const c = t[lane][id] || (t[lane][id] = { g: 0, w: 0 }); c.g++; if (p.win) c.w++; }
    if (!BUILD_ELOS.has(elo)) continue;
    addBuild((B[id] || (B[id] = {}))[lane] || (B[id][lane] = newAgg()), p, frames, '11', 75_000);
  }
  for (const arr of Object.values(laneOf)) {
    if (arr.length !== 2 || arr[0][2] === arr[1][2]) continue;
    const [[a, wa], [b]] = arr; const [x, y, xw] = a < b ? [a, b, wa] : [b, a, !wa];
    const c = (MU[x] || (MU[x] = {}))[y] || (MU[x][y] = { g: 0, w: 0 }); c.g++; if (xw) c.w++;
  }
  matchesUsed++;
  return true;
}

// one participant's build choices (spells, rune page, items from the timeline, skill order) into an aggregate
function addBuild(cb, p, frames, map, startMs) {
  cb.g++; if (p.win) cb.w++;
  const sp = [p.summoner1Id, p.summoner2Id].sort((a, b) => (a === 4 ? -1 : b === 4 ? 1 : a - b)).join(',');
  inc(cb.spells, sp);
  const st = p.perks && p.perks.styles;
  if (st && st.length === 2) {
    const pr = st[0].selections.map(s => s.perk), sr = st[1].selections.map(s => s.perk), sh = p.perks.statPerks || {};
    inc(cb.pages, JSON.stringify({ p: st[0].style, ks: pr[0], pr: pr.slice(1, 4), s: st[1].style, sr: sr.slice(0, 2), sh: [sh.offense, sh.flex, sh.defense] }));
  }
  if (!frames) return;
  const pid = p.participantId, buys = [], lv = [];
  for (const f of frames) for (const e of f.events || []) {
    if (e.participantId !== pid) continue;
    if (e.type === 'ITEM_PURCHASED') buys.push([e.timestamp, e.itemId]);
    else if (e.type === 'ITEM_UNDO' && buys.length && buys[buys.length - 1][1] === e.beforeId) buys.pop();
    else if (e.type === 'SKILL_LEVEL_UP' && (e.levelUpType || 'NORMAL') === 'NORMAL') lv.push('QWER'[e.skillSlot - 1]);
  }
  // ARAM starts with more gold, so the first shop visit can hold bigger items than Summoner's Rift starters
  const start = buys.filter(([t, i]) => t < startMs && (map === '12' ? !!itemData[i] && !(itemData[i].tags || []).includes('Trinket') : isStarter(i))).map(b => b[1]).sort((a, b) => a - b);
  if (start.length) inc(cb.start, start.join(','));
  const boots = buys.find(([, i]) => isBoots(i)); if (boots) inc(cb.boots, boots[1]);
  const fin = []; for (const [, i] of buys) if (isFinished(i, map) && !fin.includes(i)) fin.push(i);
  if (fin.length >= 3) inc(cb.core, fin.slice(0, 3).join(','));
  fin.slice(0, 6).forEach((i, k) => inc(cb.slot[k], i));
  if (lv.length >= 15) inc(cb.order, lv.slice(0, 15).join(''));
}
const newAgg = () => ({ g: 0, w: 0, spells: {}, pages: {}, start: {}, boots: {}, core: {}, slot: [{}, {}, {}, {}, {}, {}], order: {} });
const champId = n => champData[n] ? n : Object.keys(champData).find(k => k.toLowerCase() === String(n).toLowerCase());
let aramUsed = 0;
function addAram(m, tl, which) {
  const info = m.info;
  if (!info || info.queueId !== 450 || !which) return false;
  const A = ST[which].A; ST[which].an++;
  const frames = tl && tl.info && tl.info.frames;
  for (const p of info.participants) {
    const id = champId(p.championName); if (!id) continue;
    addBuild(A[id] || (A[id] = newAgg()), p, frames, '12', 60_000);
  }
  aramUsed++;
  return true;
}

console.log(`patch ${PATCH} (ddragon ${ver}), regions ${REGIONS.join(',')}`);
await riot(REGIONS[0], '/lol/status/v4/platform-data'); // fails fast with a clear message if the key is bad
outer:
for (const pf of REGIONS) {
  const rg = ROUTE[pf]; if (!rg) { console.warn('unknown region', pf); continue; }
  for (const elo of ELOS) {
    let puuids;
    try { puuids = await seeds(pf, elo); } catch (e) { if (e.message === 'MAX_REQ') { stopped = true; break outer; } throw e; }
    let used = 0;
    for (const pu of puuids) {
      let ids;
      try { ids = await riot(rg, `/lol/match/v5/matches/by-puuid/${pu}/ids?queue=420&type=ranked&startTime=${since}&count=${MATCHES}`); }
      catch (e) { if (e.message === 'MAX_REQ') { stopped = true; break outer; } throw e; }
      for (const id of ids || []) {
        if (seen.has(id)) continue; seen.add(id);
        try {
          const m = await riot(rg, `/lol/match/v5/matches/${id}`);
          const which = m && m.info ? patchOf(m) : '';
          if (!which || m.info.queueId !== 420 || m.info.gameDuration < 600) continue;
          const tl = BUILD_ELOS.has(elo) ? await riot(rg, `/lol/match/v5/matches/${id}/timeline`) : null;
          if (addMatch(m, elo, tl, which)) used++;
        } catch (e) { if (e.message === 'MAX_REQ') { stopped = true; break outer; } throw e; }
      }
      if (ARAM_MATCHES > 0) try {
        const aids = await riot(rg, `/lol/match/v5/matches/by-puuid/${pu}/ids?queue=450&startTime=${since}&count=${ARAM_MATCHES}`);
        for (const id of aids || []) {
          if (seen.has(id)) continue; seen.add(id);
          const m = await riot(rg, `/lol/match/v5/matches/${id}`);
          const which = m && m.info ? patchOf(m) : '';
          if (!which || m.info.queueId !== 450 || m.info.gameDuration < 480) continue;
          addAram(m, await riot(rg, `/lol/match/v5/matches/${id}/timeline`), which);
        }
      } catch (e) { if (e.message === 'MAX_REQ') { stopped = true; break outer; } throw e; }
    }
    console.log(`${pf} ${elo}: ${used} matches, ARAM so far ${aramUsed} (requests so far ${REQ})`);
  }
}
console.log(`total ${matchesUsed} matches (patch ${PATCH}: ${ST.cur.n}, patch ${PREV}: ${ST.prev.n}), ARAM ${aramUsed} (patch ${PATCH}: ${ST.cur.an}), ${REQ} requests${stopped ? ' (stopped at MAX_REQ)' : ''}`);
const usePrev = ST.cur.n < MIN_CURRENT;
T = usePrev ? deepAdd(deepAdd({}, ST.cur.T), ST.prev.T) : ST.cur.T;
B = usePrev ? deepAdd(deepAdd({}, ST.cur.B), ST.prev.B) : ST.cur.B;
MU = usePrev ? deepAdd(deepAdd({}, ST.cur.MU), ST.prev.MU) : ST.cur.MU;
DUR = usePrev ? deepAdd(deepAdd({}, ST.cur.DUR), ST.prev.DUR) : ST.cur.DUR;
const PATCH_LABEL = usePrev && ST.prev.n ? `${PREV}–${PATCH}` : PATCH;
const aramPrev = ST.cur.an * 10 < MIN_CURRENT; // ARAM has its own sample size: add the previous patch when it is thin
const AR = aramPrev ? deepAdd(deepAdd({}, ST.cur.A), ST.prev.A) : ST.cur.A;
const ARAM_LABEL = aramPrev && ST.prev.an ? `${PREV}–${PATCH}` : PATCH;
if (usePrev) console.log(`fewer than ${MIN_CURRENT} games on ${PATCH}: using ${PATCH_LABEL}`);
if (!DRY_RUN && matchesUsed < 200) { console.error('too few matches, nothing written'); process.exit(2); }

/* ---------- 3. tiers ---------- */
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const tiers = { patch: PATCH_LABEL, date: new Date().toISOString().slice(0, 10), src: 'riot', n: {}, lanes: {} };
for (const lane of ['top', 'jungle', 'mid', 'adc', 'support']) {
  tiers.lanes[lane] = {};
  for (const elo of ['all', ...ELOS]) {
    const tb = T[elo]; if (!tb || !tb._m) { tiers.lanes[lane][elo] = []; continue; }
    tiers.n[elo] = tb._m;
    let rows = Object.entries(tb[lane]).map(([id, c]) => ({ id, g: c.g, w: 100 * c.w / c.g, p: 100 * c.g / (2 * tb._m), b: 100 * (tb._b[id] || 0) / tb._m }))
      .filter(r => r.p >= 1 && r.g >= 8);
    rows.forEach(r => { const aw = 50 + (r.w - 50) * r.p / (r.p + 2); r.s = (aw - 50) * 1.2 + 1.1 * Math.log(r.p) + 0.035 * r.b; });
    rows.sort((a, b) => b.s - a.s);
    const n = rows.length;
    rows.forEach((r, i) => { const q = i / n; r.t = q < .07 ? 'S+' : q < .2 ? 'S' : q < .45 ? 'A' : q < .75 ? 'B' : 'C'; });
    tiers.lanes[lane][elo] = rows.map(r => [r.id, r.t, round(r.w), round(r.p), round(r.b)]);
  }
}

/* ---------- 4. builds (merge into existing file, keep why/tips) ---------- */
const bPath = path.join(ROOT, 'data/builds.js');
const bSrc = fs.readFileSync(bPath, 'utf8');
const ctx = { window: {} }; vm.runInNewContext(bSrc, ctx);
const OLD = ctx.window.MF_BUILDS;
const top = (o, n = 1) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
function mkBuild(L, old) {
  const pages = top(L.pages, 3).map(([k, n]) => [JSON.parse(k), n]);
  const runes = pages.length ? [pages[0][0]] : (old && old.runes) || [];
  for (const [pg, n] of pages.slice(1)) if (n >= L.g * 0.12 && (pg.ks !== runes[0].ks || pg.s !== runes[0].s)) { runes.push(pg); break; }
  const it = i => [+i, itemName(i)];
  const core = top(L.core)[0] ? top(L.core)[0][0].split(',').map(Number) : [];
  const used = new Set(core);
  const pick = (k, n) => top(L.slot[k], 6).map(([i]) => +i).filter(i => !used.has(i)).slice(0, n);
  const mid = [...new Set([...pick(3, 3), ...pick(4, 2)])].slice(0, 3); mid.forEach(i => used.add(i));
  const late = [...new Set([...pick(5, 3), ...pick(4, 3)])].filter(i => !used.has(i)).slice(0, 3);
  const O = (old && old.items) || {};
  const items = {
    start: top(L.start)[0] ? top(L.start)[0][0].split(',').map(Number).filter((v, i, a) => a.indexOf(v) === i).map(it) : O.start || [],
    boots: top(L.boots, 2).filter(([, n], i) => i === 0 || n >= L.g * 0.12).map(([i]) => it(i)),
    core: core.length === 3 ? core.map(it) : O.core || [],
    mid: mid.length ? mid.map(it) : O.mid || [],
    late: late.length ? late.map(it) : O.late || []
  };
  if (!items.boots.length) items.boots = O.boots || [];
  const oldSp = (old && old.spells) || ['SummonerFlash', 'SummonerHaste'];
  let spells = (top(L.spells)[0] || [oldSp.join(',')])[0].split(',').map(k => (Object.values(SPELLS).find(s => s.key === k) || {}).id || k);
  if (spells.some(s => /^\d+$/.test(s))) spells = oldSp;
  return { spells, runes, items, order: (top(L.order)[0] || [(old && old.order) || ''])[0] };
}
let replaced = 0;
const NEW = {};
for (const id of Object.keys(OLD)) {
  const old = OLD[id], lanes = B[id] || {};
  const total = Object.values(lanes).reduce((s, l) => s + l.g, 0);
  if (total < MIN_BUILD) { NEW[id] = old; continue; }
  const order = Object.entries(lanes).sort((a, b) => b[1].g - a[1].g);
  const lanesOut = order.filter(([, l]) => l.g >= total * 0.12).map(([k]) => LANE_LETTER[k]).slice(0, 3);
  const nu = { ...old, lanes: lanesOut.length ? lanesOut : old.lanes, patch: tiers.patch, src: 'riot', n: total, ...mkBuild(order[0][1], old) };
  // other common lanes (e.g. Cho'Gath jungle + top): their own build when the lane has enough games
  const byLane = {};
  for (const [k, l] of order.slice(1)) { const L = LANE_LETTER[k]; if (lanesOut.includes(L) && l.g >= MIN_LANE_BUILD) byLane[L] = { n: l.g, ...mkBuild(l, old) }; }
  if (Object.keys(byLane).length) nu.byLane = byLane; else delete nu.byLane;
  NEW[id] = nu; replaced++;
}
console.log(`builds replaced for ${replaced}/${Object.keys(OLD).length} champions (MIN_BUILD ${MIN_BUILD})`);

/* ---------- 4b. lane matchups (same position, opposite teams) ---------- */
const mus = { patch: PATCH_LABEL, date: tiers.date, src: 'riot', min: MIN_MU, n: matchesUsed, m: {} }; let muCount = 0;
for (const [x, o] of Object.entries(MU)) for (const [y, c] of Object.entries(o)) if (c.g >= MIN_MU) { (mus.m[x] || (mus.m[x] = {}))[y] = [c.g, c.w]; muCount++; }
console.log(`lane matchups with >= ${MIN_MU} games: ${muCount}`);
// win rate by game length: the site turns this into the early/mid/late power curve
const tot = [0, 1, 2].map(i => Object.values(DUR).reduce((a, d) => ({ g: a.g + d[i].g, w: a.w + d[i].w }), { g: 0, w: 0 }));
const curves = { patch: PATCH_LABEL, date: tiers.date, src: 'riot', min: MIN_CURVE, n: matchesUsed, base: tot.map(x => x.g ? +(100 * x.w / x.g).toFixed(2) : 50), c: {} };
for (const [id, d] of Object.entries(DUR)) if (d.every(x => x.g >= MIN_CURVE)) curves.c[id] = d.map(x => [x.g, x.w]);
console.log(`power curves with >= ${MIN_CURVE} games per game-length bucket: ${Object.keys(curves.c).length}`);

/* ---------- 4c. ARAM builds (Howling Abyss, queue 450) ---------- */
const aram = { patch: ARAM_LABEL, date: tiers.date, src: 'riot', min: MIN_ARAM, n: aramUsed, c: {} };
for (const [id, L] of Object.entries(AR)) if (L.g >= MIN_ARAM && Object.keys(L.pages).length) aram.c[id] = { n: L.g, w: L.w, ...mkBuild(L, null) };
console.log(`ARAM builds with >= ${MIN_ARAM} games: ${Object.keys(aram.c).length}/${Object.keys(champData).length}`);

/* ---------- 5. write ---------- */
if (DRY_RUN) {
  console.log('\nTEST MODE: nothing is written to the site. Sample of what the real run would produce:');
  for (const lane of ['top', 'jungle', 'mid', 'adc', 'support']) console.log(` ${lane} (all elos): ` + (tiers.lanes[lane].all || []).slice(0, 5).map(r => `${r[0]} ${r[1]} ${r[2]}%`).join(', '));
  const ex = Object.entries(B).sort((a, b) => Object.values(b[1]).reduce((s, l) => s + l.g, 0) - Object.values(a[1]).reduce((s, l) => s + l.g, 0))[0];
  if (ex) { const L = Object.values(ex[1]).sort((a, b) => b.g - a.g)[0]; console.log(` most played Emerald+ champion: ${ex[0]} (${L.g} games), core items: ${(top(L.core)[0] || ['?'])[0].split(',').map(i => itemName(+i) || i).join(' > ')}, skills: ${(top(L.order)[0] || ['?'])[0]}`); }
  const ex2 = Object.entries(MU).flatMap(([x, o]) => Object.entries(o).map(([y, c]) => [x, y, c])).sort((a, b) => b[2].g - a[2].g)[0];
  { const c = Object.entries(DUR).sort((a, b) => b[1].reduce((s, x) => s + x.g, 0) - a[1].reduce((s, x) => s + x.g, 0))[0]; if (c) console.log(` win rate by game length for ${c[0]}: ` + ['<25 min', '25-32 min', '>32 min'].map((l, i) => `${l} ${c[1][i].g ? Math.round(100 * c[1][i].w / c[1][i].g) : '-'}% (${c[1][i].g})`).join(', ')); }
  { const a = Object.entries(AR).sort((x, y) => y[1].g - x[1].g)[0]; if (a) { const b = mkBuild(a[1], null); console.log(` most played ARAM champion: ${a[0]} (${a[1].g} games), core items: ${b.items.core.map(x => x[1]).join(' > ') || '?'}, skills: ${b.order || '?'}`); } }
  if (ex2) console.log(` most common lane matchup: ${ex2[0]} vs ${ex2[1]}: ${ex2[2].g} games, ${ex2[0]} won ${Math.round(100 * ex2[2].w / ex2[2].g)}%`);
  console.log('\nAPI key works. With the production key the weekly run collects thousands of games.');
  process.exit(0);
}
const head = bSrc.slice(0, bSrc.indexOf('window.MF_BUILDS')).replace('Meta picks from op.gg ranked stats (Emerald+), patch noted per champion.', 'Meta picks from our own Riot API sample of ranked games (Emerald+); src "riot" + n = games. Older entries may still be op.gg based.');
const body = 'window.MF_BUILDS = {\n' + Object.entries(NEW).map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v)).join(',\n') + '\n};\n';
fs.writeFileSync(bPath, head + body);
fs.writeFileSync(path.join(ROOT, 'data/tiers.js'), `// Tier listesi: Riot API ile topladığımız ${matchesUsed} dereceli maçtan kendi puanlamamız (yama ${tiers.patch}, ${tiers.date})\nwindow.MF_TIERS=${JSON.stringify(tiers)};\n`);
fs.writeFileSync(path.join(ROOT, 'data/matchups.js'), `// Koridor eşleşmeleri: Riot API maçlarından (yama ${mus.patch}, ${mus.date}). m[A][B] = [maç, A'nın galibiyeti], A < B alfabetik\nwindow.MF_MATCHUPS=${JSON.stringify(mus)};\n`);
fs.writeFileSync(path.join(ROOT, 'data/curves.js'), `// Güç eğrisi: oyun süresine göre kazanma oranı (Riot API, yama ${curves.patch}, ${curves.date}). c[id] = [[maç, galibiyet] <25 dk, 25-32 dk, >32 dk]; base = tüm şampiyonların ortalaması\nwindow.MF_CURVES=${JSON.stringify(curves)};\n`);
if (ARAM_MATCHES > 0 && Object.keys(aram.c).length) fs.writeFileSync(path.join(ROOT, 'data/aram.js'), `// ARAM buildleri: Riot API ile topladığımız ${aramUsed} ARAM maçından (kuyruk 450, yama ${aram.patch}, ${aram.date}). c[id] = {n maç, w galibiyet, spells, runes, items, order}; en az ${MIN_ARAM} maçı olan şampiyonlar\nwindow.MF_ARAM=${JSON.stringify(aram)};\n`);
fs.writeFileSync(path.join(ROOT, 'scripts/riot/last-run.json'), JSON.stringify({ date: tiers.date, patch: tiers.patch, matches: matchesUsed, aramMatches: aramUsed, aramBuilds: Object.keys(aram.c).length, requests: REQ, buildsReplaced: replaced, laneMatchups: muCount, powerCurves: Object.keys(curves.c).length, perElo: tiers.n, stoppedEarly: stopped }, null, 1) + '\n');
console.log('done');
