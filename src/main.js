import { createGlobe } from './globe.js';
import { createPlayer } from './player.js';
import { setupApp } from './pwa.js';

const $ = id => document.getElementById(id), body = document.body;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const plural = n => `${n.toLocaleString('en')} channel${n === 1 ? '' : 's'}`;
const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4.500L6 20z"/></svg>';

// Colour bars in broadcast order. Each step down is darker, so brighter always means more channels.
const BARS = [['#f3d92f', 1], ['#35c3d1', 1], ['#2fa84f', 0], ['#c23fa8', 0], ['#d63a2f', 0], ['#2f51d6', 0]];
const STEPS_ALL = [300, 100, 40, 15, 5, 1], STEPS_GENRE = [40, 20, 10, 5, 2, 1];

let names = {}, tv, globe, player, byId, saved = new Set(store.get('globe-tv-saved', [])), dead = new Set();
let country = null, genre = '', savedOnly = false, shown = [], drawn = 0, queue = [], now = null, skipping = 0;


async function boot() {
  const get = async f => { const r = await fetch(f); if (!r.ok) throw Error(`${f}: ${r.status}`); return r.json(); };
  const all = window.GLOBE_TV || Object.fromEntries(await Promise.all(['geo', 'tv'].map(async f => [f, await get(`${f}.json`)])));
  tv = all.tv; names = { ...all.geo.names, ...tv.countries };
  for (const c of tv.channels) c.k = plain([c.n, ...c.a].join(' '));
  byId = new Map(tv.channels.map(c => [c.id, c]));
  $('total').textContent = `${tv.channels.length.toLocaleString('en')} channels, ${Object.keys(tv.countries).length} countries`;
  $('total').title = `List updated ${new Date(tv.updated).toLocaleDateString()}`;

  const sorted = o => Object.entries(o).sort((a, b) => a[1].localeCompare(b[1]));
  $('country').append(new Option('All countries', ''), ...sorted(tv.countries).map(([k, v]) => new Option(v, k)));
  $('genre').append(new Option('Everything', ''), ...sorted(tv.categories).map(([k, v]) => new Option(v, k)));

  player = createPlayer($('video'), { tuning, playing, fail, blocked, muted });
  globe = createGlobe($('globe'), all.geo, { onPick: id => pick(id, false), onHover: hover });
  globe.setNames(tv.countries);
  events();
  paint();
  message(el('p', { textContent: 'Pick a country, then a channel.' }));

  const first = byId.get(decodeURIComponent(location.hash.slice(1)));
  const go = new URLSearchParams(location.search).get('go'); // home screen shortcuts
  if (first) { pick(first.c); tune(first); }
  else if (go === 'random') surprise();
  else if (go === 'saved') { globe.fly(home() ?? 'MA', true); $('saved').click(); } else { pick(home(), false); globe.fly(country ?? 'MA', true); }
}

// Start where the viewer's clock says they are. No location request needed.
function home() {
  const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return tv.channels.find(c => c.z === z)?.c ?? null;
}

function events() {
  const input = $('q');
  input.oninput = () => { savedOnly = false; render(); };
  $('country').onchange = e => pick(e.target.value || null);
  $('genre').onchange = e => { genre = e.target.value; paint(); render(); };
  $('saved').onclick = () => { savedOnly = !savedOnly; input.value = ''; render(); };
  $('random').onclick = surprise;
  $('zin').onclick = () => globe.zoomBy(1.4); $('zout').onclick = () => globe.zoomBy(1 / 1.4);
  $('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
  $('save').onclick = () => now && toggleSave(now);
  $('big').onclick = big;
  $('list').onscroll = e => { const l = e.target; if (l.scrollTop + l.clientHeight > l.scrollHeight - 600) more(); };
  addEventListener('hashchange', () => { const c = byId.get(decodeURIComponent(location.hash.slice(1))); if (c && c !== now) { pick(c.c); tune(c); } });
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches('input,select')) { if (e.key === 'Escape') { if (e.target === input) { input.value = ''; render(); } e.target.blur(); } return; }
    const v = $('video');
    const act = { '/': () => input.focus(), r: surprise, b: () => now && big(), s: () => now && toggleSave(now), m: () => { v.muted = !v.muted; },
      f: () => now && (document.fullscreenElement ? document.exitFullscreen() : v.requestFullscreen?.()), Escape: () => body.classList.contains('big') && big(),
      ...(e.target === v ? {} : { ArrowLeft: () => step(-1), ArrowRight: () => step(1) }),
      ...(e.target.matches('button,a,video') ? {} : { ' ': () => now && (v.paused ? v.play() : v.pause()) }) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (act) { e.preventDefault(); act(); }
  });
}

function pick(id, move = true) {
  country = id; savedOnly = false; $('q').value = '';
  $('country').value = tv.countries[id] ? id : '';
  globe.mark(country, now?.c);
  if (id && move) globe.fly(id);
  render();
}

function counts() { const n = {}; for (const c of tv.channels) if (!genre || c.g.includes(genre)) n[c.c] = (n[c.c] || 0) + 1; return n; }
let tally = {};
function paint() {
  tally = counts();
  const steps = genre ? STEPS_GENRE : STEPS_ALL;
  globe.paint(id => tally[id] ? BARS[steps.findIndex(s => tally[id] >= s)][0] : null);
  $('bars').replaceChildren(...BARS.map(([c, dark], i) => {
    const li = el('li', { innerHTML: i === 0 ? `${steps[0]}+<span>&nbsp;channels</span>` : steps[i] === steps[i - 1] - 1 ? `${steps[i]}` : `${steps[i]}–${steps[i - 1] - 1}`, className: dark ? 'dk' : '' });
    li.style.background = c; return li;
  }));
}
function hover(id, x, y) {
  const t = $('tip'); t.hidden = !id; if (!id) return;
  t.textContent = `${names[id]}, ${plural(tally[id] || 0)}`;
  t.style.transform = `translate(${Math.min(x + 14, $('card').clientWidth - t.offsetWidth - 4)}px,${Math.max(4, y - 40)}px)`;
}

function render() {
  const q = plain($('q').value.trim()), places = [];
  let list = tv.channels, title, note;
  if (genre) list = list.filter(c => c.g.includes(genre));
  if (savedOnly) {
    list = [...saved].reverse().map(id => byId.get(id)).filter(c => c && (!genre || c.g.includes(genre)));
    title = 'Saved'; note = plural(list.length);
  } else if (q) {
    list = list.filter(c => c.k.includes(q)).sort((a, b) => b.k.startsWith(q) - a.k.startsWith(q));
    for (const [k, v] of Object.entries(tv.countries)) if (plain(v).startsWith(q)) places.push(k);
    title = 'Search'; note = `${plural(list.length)} worldwide`;
  } else if (country) {
    list = list.filter(c => c.c === country);
    title = names[country]; const t = clock(country); note = plural(list.length) + (t ? `. It’s ${t} there` : '');
  } else { title = 'Everywhere'; note = plural(list.length); }
  shown = list; drawn = 0;
  $('where').textContent = title; $('count').textContent = note;
  $('saved').setAttribute('aria-pressed', savedOnly);
  $('list').replaceChildren(...places.map(k => {
    const b = el('button', { className: 'ch', onclick: () => pick(k) }, el('div', {}, el('b', { textContent: tv.countries[k] }), el('small', { textContent: `Go to country, ${plural(tally[k] || 0)}` })));
    return el('li', { className: 'place' }, b);
  }));
  if (!list.length && !places.length) $('list').append(el('li', { className: 'none', textContent:
    savedOnly ? 'Nothing saved yet. Use the bookmark next to a channel to keep it here.' : q ? 'No channel or country has that name. Try fewer letters.' : country && !tv.countries[country] ? 'None of the known channels here can play in a browser.' : 'No channels of this type here. Choose Everything, or pick a brighter country.' }));
  $('list').scrollTop = 0; more();
}
function more() {
  const part = shown.slice(drawn, drawn += 60); if (part.length) $('list').append(...part.map(row));
}
function row(c) {
  const logo = el('span', { className: 'logo', ariaHidden: 'true' }), letters = c.n.replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  if (c.i) logo.append(el('img', { loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', alt: '', onerror() { logo.textContent = letters; }, src: c.i })); else logo.textContent = letters;
  const local = country && !savedOnly && !$('q').value.trim();
  const b = el('button', { className: 'ch', onclick: () => { queue = shown; tune(c); } }, logo, el('div', {}, el('b', { textContent: c.n, dir: 'auto' }), el('small', { textContent: about(c, !local) })));
  const s = el('button', { className: 'star', innerHTML: MARK, onclick: () => toggleSave(c) });
  s.setAttribute('aria-label', `Save ${c.n}`); s.setAttribute('aria-pressed', saved.has(c.id));
  const li = el('li', {}, b, s); li.dataset.id = c.id; dress(li);
  return li;
}
function dress(li) { const id = li.dataset.id; li.classList.toggle('on', id === now?.id); li.classList.toggle('off', dead.has(id)); if (id === now?.id) li.firstChild.setAttribute('aria-current', 'true'); else li.firstChild?.removeAttribute('aria-current'); }
function about(c, withCountry) {
  if (dead.has(c.id)) return 'Didn’t play last time';
  const bits = c.g.slice(0, 2).map(g => tv.categories[g]);
  if (!bits.length && c.l[0]) bits.push(tv.languages[c.l[0]]);
  if (withCountry) bits.unshift(tv.countries[c.c]);
  if (c.s.every(s => s.geo)) bits.push('may be region-locked');
  return bits.filter(Boolean).join(', ') || 'Live';
}
function refreshRows() { for (const li of $('list').children) if (li.dataset.id) { dress(li); const c = byId.get(li.dataset.id); li.querySelector('small').textContent = about(c, !country || savedOnly || !!$('q').value.trim()); li.querySelector('.star').setAttribute('aria-pressed', saved.has(c.id)); } }
function clock(cc) {
  const z = tv.channels.find(c => c.c === cc && c.z)?.z;
  try { return z && new Intl.DateTimeFormat(undefined, { timeZone: z, hour: 'numeric', minute: '2-digit' }).format(); } catch { return null; }
}
function toggleSave(c) {
  saved.has(c.id) ? saved.delete(c.id) : saved.add(c.id); store.set('globe-tv-saved', [...saved]);
  $('save').setAttribute('aria-pressed', saved.has(now?.id)); savedOnly ? render() : refreshRows();
}
function big() { const on = body.classList.toggle('big'); $('big').setAttribute('aria-pressed', on); $('big').setAttribute('aria-label', on ? 'Back to the globe' : 'Big screen'); }

/* Watching */
const btn = (text, fn, cls = '') => el('button', { textContent: text, onclick: fn, className: cls });
const actions = (...b) => el('div', {}, ...b);
const message = (...kids) => $('message').replaceChildren(...kids);
const state = s => { for (const k of ['idle', 'tuning', 'failed']) body.classList.toggle(k, k === s); static_(s === 'tuning'); };

function tune(c, auto = false) {
  if (!auto) skipping = 0;
  if (!queue.includes(c)) queue = shown.includes(c) ? shown : tv.channels.filter(x => x.c === c.c);
  now = c; history.replaceState(null, '', `#${encodeURIComponent(c.id)}`);
  document.title = `${c.n} on Globe TV`;
  $('nowname').textContent = c.n; $('nowmeta').textContent = [tv.countries[c.c], tv.languages[c.l[0]]].filter(Boolean).join(', ');
  $('save').setAttribute('aria-pressed', saved.has(c.id));
  globe.mark(country, c.c); refreshRows();
  if ('mediaSession' in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: c.n, artist: tv.countries[c.c], artwork: c.i ? [{ src: c.i }] : [] });
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1)); navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  }
  player.play(c.s);
}
function step(d) {
  if (!queue.length) queue = shown; if (!queue.length) return;
  const i = queue.indexOf(now);
  for (let n = 1; n <= queue.length; n++) { const c = queue[(((i < 0 ? (d > 0 ? -1 : 0) : i) + d * n) % queue.length + queue.length) % queue.length]; if (!dead.has(c.id) && c !== now) return reveal(c); }
}
function reveal(c) { tune(c); const i = shown.indexOf(c); if (i < 0) return; while (drawn <= i) more(); [...$('list').children].find(li => li.dataset.id === c.id)?.scrollIntoView({ block: 'nearest' }); }

// Random picks a country first, so big countries don't win every time.
function surprise() { skipping = 6; jump(); }
function jump() {
  const pool = {}; for (const c of tv.channels) if ((!genre || c.g.includes(genre)) && !dead.has(c.id) && c !== now && !c.s.every(s => s.geo)) (pool[c.c] ||= []).push(c);
  const any = a => a[Math.floor(Math.random() * a.length)], cc = any(Object.keys(pool)); if (!cc) return;
  const c = any(pool[cc]); queue = []; pick(cc); tune(c, true); reveal2(c);
}
function reveal2(c) { const i = shown.indexOf(c); while (drawn <= i && drawn < shown.length) more(); refreshRows(); [...$('list').children].find(li => li.dataset.id === c.id)?.scrollIntoView({ block: 'nearest' }); }

function tuning(i, n) { state('tuning'); message(el('p', { textContent: i ? `Trying another way, ${i + 1} of ${n}` : `Tuning in to ${now.n}` })); }
function playing() { skipping = 0; dead.delete(now.id); state(''); if ($('message').querySelector('p')) message(); refreshRows(); }
function blocked() { state(''); message(actions(btn(`Play ${now.n}`, () => $('video').play(), 'hot'))); }
function muted() {
  const v = $('video'), done = () => { v.removeEventListener('volumechange', heard); message(); }, heard = () => { if (!v.muted) done(); };
  v.addEventListener('volumechange', heard);
  state(''); message(actions(btn('Turn sound on', () => { v.muted = false; done(); }, 'hot')));
}
function fail(why = []) {
  if (!navigator.onLine) { // not the channel's fault, so don't mark it as dead
    skipping = 0; state('failed');
    return message(el('p', { textContent: 'You’re offline. Channels need an internet connection.' }), actions(btn('Try again', () => tune(now), 'hot')));
  }
  console.info('Globe TV:', now.id, why);
  dead.add(now.id); refreshRows();
  if (skipping-- > 1) return jump();
  state('failed');
  const more = [btn('Next channel', () => step(1), 'hot'), btn('Try again', () => tune(now))];
  if (/^https?:\/\//.test(now.w || '')) more.push(el('a', { href: now.w, target: '_blank', rel: 'noopener', textContent: 'Open its website' }));
  message(el('p', { textContent: `${now.n} didn’t play. It may be off air, or blocked in your region or on other sites.` }), actions(...more), el('small', { textContent: why.at(-1) ?? 'This browser can’t play live streams.' }));
}

// Analogue snow while a channel loads
let snow = 0;
function static_(on) {
  clearInterval(snow); if (!on) return;
  const c = $('noise').getContext('2d'), img = c.createImageData(160, 90), px = new Uint32Array(img.data.buffer);
  const frame = () => { for (let i = 0; i < px.length; i++) { const v = Math.random() * 110 | 0; px[i] = 0xff000000 | v << 16 | v << 8 | v; } c.putImageData(img, 0, 0); };
  frame(); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) snow = setInterval(frame, 60);
}

boot().catch(e => { console.error(e); $('total').textContent = 'Channels didn’t load. Check your connection and reload.'; });
setupApp({ idle: () => !now || $('video').paused });
