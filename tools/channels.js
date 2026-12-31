// Turns the public iptv-org lists into public/tv.json, the only data file the app loads.
//   node tools/channels.js          filter only (fast)
//   node tools/channels.js --check  also open every stream the way a browser would, keep what works
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const SOURCES = ['https://iptv-org.github.io/api', 'https://raw.githubusercontent.com/iptv-org/api/gh-pages'];
const OUT = new URL('../public/tv.json', import.meta.url);
const EXCLUDE = new URL('../exclude.json', import.meta.url);

async function load(name) {
  if (process.env.DATA_DIR) return JSON.parse(fs.readFileSync(`${process.env.DATA_DIR}/${name}.json`));
  for (const base of SOURCES) {
    try {
      const r = await fetch(`${base}/${name}.json`, { signal: AbortSignal.timeout(120000) });
      if (r.ok) return await r.json();
    } catch {}
  }
  throw Error(`Could not download ${name}.json`);
}

// A web page can only play https HLS, and can't send the custom headers some streams ask for.
// Bare IP addresses are dropped too, and odd ports unless the host is the channel's own domain:
// both are common signs of an unofficial restream.
const domain = h => h.split('.').slice(-2).join('.');
const ownHost = (u, site) => { try { return domain(new URL(site).hostname) === domain(u.hostname); } catch { return false; } };
export function browserCandidate(s, website) {
  if (!s.channel || s.referrer || s.user_agent) return false;
  let u;
  try { u = new URL(s.url); } catch { return false; }
  return u.protocol === 'https:' && (!u.port || ownHost(u, website)) && !/^[\d.]+$|^\[/.test(u.hostname) && /\.m3u8/i.test(u.pathname);
}

const WEIGHT = { general: 5, news: 4, public: 4, entertainment: 3, culture: 2, sports: 2, music: 2, movies: 2, kids: 2, shop: -3, religious: -1 };
const score = c => Math.max(0, ...c.g.map(g => WEIGHT[g] ?? 1)) + Math.min(0, ...c.g.map(g => WEIGHT[g] ?? 0)) + (c.i ? 2 : 0) + (c.w ? 1 : 0);

export function assemble({ channels, streams, blocklist, countries, feeds, logos, categories, languages }, exclude = []) {
  const barred = new Set([...blocklist.map(b => b.channel), ...exclude]);
  const info = new Map(channels.filter(c => !c.is_nsfw && !c.closed && !barred.has(c.id)).map(c => [c.id, c]));
  const feed = new Map();
  for (const f of feeds) if (f.is_main || !feed.has(f.channel)) feed.set(f.channel, f);
  const logo = new Map();
  for (const l of logos) if (l.in_use && l.url.startsWith('https://') && !logo.has(l.channel)) logo.set(l.channel, l.url);

  const out = new Map();
  for (const s of streams) {
    const c = info.get(s.channel);
    if (!c || !browserCandidate(s, c.website)) continue;
    if (!out.has(c.id)) {
      const f = feed.get(c.id);
      out.set(c.id, { id: c.id, n: c.name, a: c.alt_names.slice(0, 3), c: c.country, g: c.categories, l: f?.languages ?? [], z: f?.timezones?.[0], i: logo.get(c.id), w: c.website || undefined, s: [] });
    }
    out.get(c.id).s.push({ u: s.url, q: parseInt(s.quality) || 0, geo: s.labels?.includes('Geo-blocked') ? 1 : undefined, part: s.labels?.includes('Not 24/7') ? 1 : undefined });
  }
  const list = [...out.values()];
  for (const c of list) c.s.sort((a, b) => (a.geo ?? 0) - (b.geo ?? 0) || (a.part ?? 0) - (b.part ?? 0) || b.q - a.q);
  list.sort((a, b) => score(b) - score(a) || a.n.localeCompare(b.n));
  const used = f => new Set(list.flatMap(f));
  const cc = used(c => c.c), gs = used(c => c.g), ls = used(c => c.l);
  return {
    countries: Object.fromEntries(countries.filter(c => cc.has(c.code)).map(c => [c.code, c.name])),
    categories: Object.fromEntries(categories.filter(c => gs.has(c.id)).map(c => [c.id, c.name])),
    languages: Object.fromEntries(languages.filter(l => ls.has(l.code)).map(l => [l.code, l.name])),
    channels: list,
  };
}

// Follows redirects by hand, because a browser wants https and a CORS header on every hop.
async function open(url, origin, wantText) {
  for (let hop = 0; hop < 6; hop++) {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { Origin: origin, 'User-Agent': 'Mozilla/5.0 (globe-tv stream check)' } });
    const allow = r.headers.get('access-control-allow-origin');
    const next = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!next && !r.ok) { await r.body?.cancel(); throw Object.assign(Error(`HTTP ${r.status}`), { status: r.status }); }
    if (allow !== '*' && allow !== origin) { await r.body?.cancel(); throw Error('CORS'); }
    if (next) {
      await r.body?.cancel();
      url = new URL(next, url).href;
      if (!process.env.ALLOW_HTTP && !url.startsWith('https:')) throw Error('redirects to http');
      continue;
    }
    if (wantText) return { url, text: await r.text() };
    await r.body?.cancel();
    return { url };
  }
  throw Error('too many redirects');
}

export async function check(url, origin) {
  let list = await open(url, origin, true);
  for (let depth = 0; ; depth++) {
    if (!list.text.trimStart().startsWith('#EXTM3U')) throw Error('not a playlist');
    if (/KEYFORMAT="(?!identity)/.test(list.text)) throw Error('DRM');
    const first = list.text.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#'));
    if (!first) throw Error('empty playlist');
    const next = new URL(first, list.url).href;
    if (!process.env.ALLOW_HTTP && !next.startsWith('https:')) throw Error('http inside');
    if (!list.text.includes('#EXT-X-STREAM-INF') || depth > 2) return void await open(next, origin, false);
    list = await open(next, origin, true);
  }
}

export async function checkAll(data, origin, wait = 4000) {
  const jobs = data.channels.flatMap(c => c.s.map(s => ({ c, s }))), total = jobs.length, why = {};
  let done = 0, ok = 0;
  // Few at a time per server, or the big hosts answer "too many requests" for channels that are fine.
  const hosts = new Map();
  for (const j of jobs) { const h = domain(new URL(j.s.u).hostname); if (!hosts.has(h)) hosts.set(h, { list: [], busy: 0 }); hosts.get(h).list.push(j); }
  const take = () => {
    let best = null;
    for (const h of hosts.values()) if (h.list.length && h.busy < 8 && (!best || h.list.length > best.list.length)) best = h;
    if (best) best.busy++;
    return best && { host: best, j: best.list.pop() };
  };
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const patient = async url => {
    for (let n = 0; ; n++) try { return await check(url, origin); } catch (e) { if (e.status !== 429 || n === 2) throw e; await pause(wait * (n + 1)); }
  };
  const worker = async () => {
    while ([...hosts.values()].some(h => h.list.length)) {
      const t = take();
      if (!t) { await pause(50); continue; }
      const { j } = t;
      try { await patient(j.s.u); ok++; }
      catch (e) {
        // This runs from one place, so a region-locked stream that says "forbidden" may still work for others.
        // 429 only says that we asked too often, so it is no reason to drop a channel either.
        if (e.status !== 429 && !(j.s.geo && (e.status === 403 || e.status === 451))) j.s.dead = 1;
        const k = e.name === 'TimeoutError' ? 'timeout' : e.message === 'fetch failed' ? 'unreachable' : e.message;
        why[k] = (why[k] || 0) + 1;
      }
      t.host.busy--;
      if (++done % 500 === 0) console.log(`${done}/${total} checked, ${ok} working`);
    }
  };
  await Promise.all(Array.from({ length: 100 }, worker));
  for (const c of data.channels) c.s = c.s.filter(s => !s.dead);
  data.channels = data.channels.filter(c => c.s.length);
  const live = new Set(data.channels.map(c => c.c));
  data.countries = Object.fromEntries(Object.entries(data.countries).filter(([k]) => live.has(k)));
  console.log(`${ok} of ${total} streams work from ${origin}`, Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 10));
  if (ok < total * 0.05) throw Error('Almost nothing worked. Probably a network problem here, so tv.json was left alone.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = ['channels', 'streams', 'blocklist', 'countries', 'feeds', 'logos', 'categories', 'languages'];
  const raw = Object.fromEntries(await Promise.all(names.map(async n => [n, await load(n)])));
  const data = assemble(raw, JSON.parse(fs.readFileSync(EXCLUDE)));
  const checking = process.argv.includes('--check');
  if (checking) await checkAll(data, new URL(process.env.SITE_ORIGIN || 'https://blemine.github.io').origin);
  fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), checked: checking, ...data }));
  console.log(`${data.channels.length} channels in ${Object.keys(data.countries).length} countries, ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB`);
  process.exit(0);
}
