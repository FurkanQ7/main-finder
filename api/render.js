// Serves index.html with each page's own <title>, description, canonical and a short readable summary
// already in the HTML, so search engines see the right page without running JavaScript.
// The single-page app takes over in the browser exactly as before. Any error falls back to plain index.html.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SITE = 'https://main-finder.vercel.app';
const ROOT = path.join(__dirname, '..');
let C = null;

function literalAfter(src, marker) { // object literal that follows "marker" (brace matched, strings skipped)
  const i = src.indexOf(marker); if (i < 0) return null;
  let j = src.indexOf('{', i), d = 0, q = null;
  for (let k = j; k < src.length; k++) {
    const ch = src[k];
    if (q) { if (ch === '\\') k++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') q = ch;
    else if (ch === '{') d++;
    else if (ch === '}' && --d === 0) return vm.runInNewContext('(' + src.slice(j, k + 1) + ')');
  }
  return null;
}

function load() {
  if (C) return C;
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const win = {};
  for (const f of ['builds', 'counters', 'patch']) {
    try { vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data', f + '.js'), 'utf8'), { window: win }); } catch (e) { /* optional */ }
  }
  const a = html.indexOf('const SNAP=`') + 12, b = html.indexOf('`', a);
  const champs = html.slice(a, b).trim().split('\n').map(l => { const p = l.split('|'); return { id: p[0], name: p[1], tags: (p[3] || '').split(',') }; });
  let en = {};
  try { const s = html.indexOf('/*I18N*/') + 8, e = html.indexOf('/*END*/'); en = JSON.parse(html.slice(s, e)).en || {}; } catch (e) { /* keep Turkish keys */ }
  C = {
    html, champs, en,
    B: win.MF_BUILDS || {}, CNT: win.MF_COUNTERS || {}, P: (win.MF_PATCH && win.MF_PATCH.patch) || '',
    RS: literalAfter(html, 'const RSNAP=') || { trees: {}, r: {} },
    SP: literalAfter(html, 'const SPSNAP=') || {},
    CR: literalAfter(html, 'const CREASON=') || {}
  };
  return C;
}

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LANE = { T: 'Top', J: 'Jungle', M: 'Mid', A: 'Bot (ADC)', S: 'Support' };
const cpath = id => '/champion/' + id.toLowerCase();

function meta(D, a, b) {
  const t = (k, v) => { let s = D.en[k] || k; for (const [x, y] of Object.entries(v || {})) s = s.split('{' + x + '}').join(y); return s; };
  const nm = id => { const c = D.champs.find(x => x.id === id); return c ? c.name : id; };
  const M = {
    test: ['Main Şampiyonunu Bul: LoL Oyun Tarzı Testi', 'Kısa bir oyun tarzı testi ve üç mini oyunla sana en uygun League of Legends şampiyonlarını bul.'],
    champions: ['Tüm LoL Şampiyonları: Buildler ve Rünler', 'Tüm League of Legends şampiyonları için rünler, eşya buildleri, yetenek sırası ve counterlar.'],
    tiers: ['LoL Tier Listesi', 'Her koridor ve elo için güncel League of Legends tier listesi: kazanma, seçilme ve yasaklanma oranları.'],
    patch: ['LoL Yama Notları: Buff ve Nerfler', 'Son League of Legends yamasında güçlenen ve zayıflayan şampiyonlar, kısa ve anlaşılır.'],
    compare: ['LoL Eşleşme Rehberi', 'Kendi şampiyonunu ve rakibini seç: avantajlar, dikkat edilecek yetenekler ve maç planı.'],
    games: ['LoL Oyunları: Günlük Bulmaca ve Draft', 'League of Legends bilgini oynayarak geliştir: günlük şampiyon bulmacası ve draft oyunu.'],
    daily: ['Günlük LoL Bulmacası', 'Her gün 3 yeni bulmaca: buildden, counterlardan ve kostümden şampiyonu bul.'],
    draft: ['Draft Koçu Oyunu', 'Yapay zekâya karşı draft yap, counter mantığını oynayarak öğren.'],
    random: ['ARAM Random Build', 'ARAM şampiyonun için off-meta ya da tamamen rastgele rün ve eşya buildi çevir.'],
    builds: ['Buildlerim', 'Kendi League of Legends buildini oluştur ve kaydet.']
  };
  M.build = M.builds;
  if (a === 'champion') return [t('{c} Build, Rünler ve Counterlar', { c: nm(b) }), t('{c} için güncel rünler, eşya buildi, yetenek sırası, counterlar ve ipuçları. Yama {p}.', { c: nm(b), p: D.P })];
  if (a === 'compare' && b) { const [x, y] = b.split('-'); return [t('{a} vs {b} Eşleşme Rehberi', { a: nm(x), b: nm(y) }), t('{a} ile {b} karşı karşıya: kim avantajlı, dikkat edilecek yetenekler, maç planı ve eşyalar.', { a: nm(x), b: nm(y) })]; }
  const m = M[a]; if (!m) return null;
  let ti = t(m[0]); if ((a === 'tiers' || a === 'patch') && D.P) ti += ' · ' + t('Yama') + ' ' + D.P;
  return [ti, t(m[1])];
}

function maxOrder(o) {
  const n = { Q: 0, W: 0, E: 0 }, done = [];
  for (const k of String(o || '')) if (k in n && ++n[k] === 5) done.push(k);
  return [...done, ...['Q', 'W', 'E'].filter(k => !done.includes(k)).sort((x, y) => n[y] - n[x])];
}

function champBody(D, c, ti, de) {
  const b = D.B[c.id] || {}, m = D.CNT[c.id];
  const link = id => { const x = D.champs.find(y => y.id === id); return x ? `<a href="${cpath(x.id)}">${esc(x.name)}</a>` : esc(id); };
  const names = l => (l || []).map(x => esc(x[1])).join(', ');
  let h = `<p class="crumb"><a href="/champions">Champions</a> › ${esc(c.name)}</p><h1>${esc(ti)}</h1><p>${esc(de)}</p>`;
  h += `<p>${esc(c.tags.join(', '))}${b.lanes ? ' · ' + b.lanes.map(l => LANE[l]).filter(Boolean).join(', ') : ''}</p>`;
  const R = (Array.isArray(b.runes) ? b.runes : [b.runes]).filter(Boolean);
  if (R.length) h += '<h2>Runes</h2><ul>' + R.map(r => `<li>${esc(D.RS.r[r.ks] || '')} (${esc(D.RS.trees[r.p] || '')}): ${(r.pr || []).map(x => esc(D.RS.r[x] || '')).join(', ')} · ${esc(D.RS.trees[r.s] || '')}: ${(r.sr || []).map(x => esc(D.RS.r[x] || '')).join(', ')}</li>`).join('') + '</ul>';
  if (b.spells) h += `<h2>Summoner spells</h2><p>${b.spells.map(s => esc(D.SP[s] || s.replace('Summoner', ''))).join(', ')}</p>`;
  const I = b.items || {};
  if (I.core) h += `<h2>Items</h2><ul><li>Start: ${names(I.start)}</li><li>Core: ${names(I.core)}</li><li>Boots: ${names(I.boots)}</li>${I.mid && I.mid.length ? `<li>Next: ${names(I.mid)}</li>` : ''}${I.late && I.late.length ? `<li>Late: ${names(I.late)}</li>` : ''}</ul>`;
  if (b.order) h += `<h2>Skill order</h2><p>Max ${maxOrder(b.order).join(' › ')} · first levels ${esc(b.order.slice(0, 3).split('').join(' › '))}</p>`;
  if (m) {
    const row = ([id, r]) => `<li>${link(id)}: ${esc(D.en[D.CR[r]] || '')} (<a href="/compare/${esc(c.id)}-${esc(id)}">matchup</a>)</li>`;
    h += `<h2>Hard matchups</h2><ul>${m.w.map(row).join('')}</ul><h2>Good matchups</h2><ul>${m.s.map(row).join('')}</ul>`;
  }
  const same = D.champs.filter(x => x.tags[0] === c.tags[0]), at = same.findIndex(x => x.id === c.id); // neighbours in the class, so links spread over every page
  const sim = same.slice(at + 1).concat(same.slice(0, at)).slice(0, 12);
  if (sim.length) h += `<h2>Other ${esc(c.tags[0])} champions</h2><p>${sim.map(x => link(x.id)).join(' · ')}</p>`;
  return h;
}

function allLinks(D) { return `<h2>All champions</h2><p>${D.champs.map(x => `<a href="${cpath(x.id)}">${esc(x.name)}</a>`).join(' · ')}</p>`; }
const NAV = '<p><a href="/champions">Champions</a> · <a href="/tiers">Tier list</a> · <a href="/compare">Matchups</a> · <a href="/patch">Patch notes</a> · <a href="/test">Find your main</a> · <a href="/games">Games</a></p>';

function render(p) {
  const D = load();
  const seg = String(p || '').replace(/^\/+|\/+$/g, '').split('/');
  let a = (seg[0] || 'home').toLowerCase(), b = seg.slice(1).join('/');
  let html = D.html, canon = '/', ti, de, body = '', robots = 'index,follow';
  if (a === 'champion') {
    const c = D.champs.find(x => x.id.toLowerCase() === b.toLowerCase());
    if (!c) return { status: 404, html };
    [ti, de] = meta(D, 'champion', c.id); canon = cpath(c.id); body = champBody(D, c, ti, de) + NAV;
  } else if (a === 'compare' && b) {
    const ids = b.split('-'), x = D.champs.find(y => y.id.toLowerCase() === (ids[0] || '').toLowerCase()), y = D.champs.find(z => z.id.toLowerCase() === (ids[1] || '').toLowerCase());
    if (!x || !y) return { status: 404, html };
    [ti, de] = meta(D, 'compare', x.id + '-' + y.id); canon = '/compare/' + x.id + '-' + y.id;
    body = `<h1>${esc(ti)}</h1><p>${esc(de)}</p><p><a href="${cpath(x.id)}">${esc(x.name)}</a> · <a href="${cpath(y.id)}">${esc(y.name)}</a></p>` + NAV;
  } else if (a === 'home') return { status: 200, html };
  else {
    const m = meta(D, a, b); if (!m) return { status: 404, html };
    [ti, de] = m; canon = '/' + a; body = `<h1>${esc(ti)}</h1><p>${esc(de)}</p>` + NAV + (a === 'champions' ? allLinks(D) : '');
    if (a === 'builds' || a === 'build') robots = 'noindex,follow';
  }
  const full = ti + ' | Main Finder', url = SITE + canon;
  const rep = (re, s) => { html = html.replace(re, s); };
  rep(/<title>[^<]*<\/title>/, `<title>${esc(full)}</title>`);
  rep(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(de)}">`);
  rep(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(full)}">`);
  rep(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(de)}">`);
  rep(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`);
  rep(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`);
  rep(/<meta name="robots" content="[^"]*">/, `<meta name="robots" content="${robots}">`);
  rep(/<html lang="[^"]*">/, '<html lang="en">');
  rep('<div id="site" class="band hide"></div>', `<div id="site" class="band"><div class="ssr">${body}</div></div>`);
  return { status: 200, html };
}

module.exports = (req, res) => {
  let out;
  try {
    const q = req.query && req.query.p != null ? req.query.p : new URL(req.url, SITE).searchParams.get('p');
    out = render(Array.isArray(q) ? q.join('/') : q);
  } catch (e) {
    try { out = { status: 200, html: fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8') }; } catch (e2) { res.statusCode = 500; return res.end('error'); }
  }
  res.statusCode = out.status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
  res.end(out.html);
};
module.exports.render = render;
