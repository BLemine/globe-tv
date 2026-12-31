import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
process.env.ALLOW_HTTP = '1';
const { browserCandidate, assemble, check, checkAll } = await import('../tools/channels.js');
const S = (url, more) => ({ channel: 'A.ma', url, quality: '720p', labels: [], ...more });

test('keeps only streams a web page could play', () => {
  assert.ok(browserCandidate(S('https://x.tv/live.m3u8?t=1')));
  for (const u of ['http://x.tv/a.m3u8', 'https://x.tv/a.mpd', 'https://1.2.3.4/a.m3u8', 'https://x.tv:8443/a.m3u8', 'nope']) assert.ok(!browserCandidate(S(u)), u);
  assert.ok(browserCandidate(S('https://live.x.tv:8443/a.m3u8'), 'https://www.x.tv/'));
  assert.ok(!browserCandidate(S('https://x.tv/a.m3u8', { referrer: 'https://y' })));
});

test('drops blocked, adult, closed and excluded channels', () => {
  const ch = (id, m) => ({ id, name: id, alt_names: [], country: 'MA', categories: ['news'], is_nsfw: false, closed: null, website: null, ...m });
  const channels = [ch('A.ma'), ch('B.ma'), ch('C.ma', { is_nsfw: true }), ch('D.ma', { closed: '2020' }), ch('E.ma')];
  const d = assemble({ channels, streams: channels.map(c => S('https://x.tv/a.m3u8', { channel: c.id })), blocklist: [{ channel: 'B.ma' }], countries: [{ code: 'MA', name: 'Morocco' }], feeds: [], logos: [], categories: [{ id: 'news', name: 'News' }], languages: [] }, ['E.ma']);
  assert.deepEqual(d.channels.map(c => c.id), ['A.ma']);
});

test('checks playlist, variant and segment the way a browser would', async t => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  const pages = {
    '/ok.m3u8': [200, cors, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8'], '/v.m3u8': [200, cors, '#EXTM3U\n#EXTINF:4,\nseg.ts'], '/seg.ts': [200, cors, 'x'],
    '/nocors.m3u8': [200, {}, '#EXTM3U'], '/badseg.m3u8': [200, cors, '#EXTM3U\n#EXTINF:4,\nlocked.ts'], '/locked.ts': [200, {}, 'x'],
    '/html.m3u8': [200, cors, '<html>'], '/drm.m3u8': [200, cors, '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery"\nseg.ts'],
    '/moved.m3u8': [302, { ...cors, Location: '/ok.m3u8' }, ''], '/moved2.m3u8': [302, { Location: '/ok.m3u8' }, ''],
  };
  const srv = http.createServer((q, r) => { const p = pages[q.url] || [404, cors, '']; r.writeHead(p[0], p[1]).end(p[2]); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const at = p => check(`http://127.0.0.1:${srv.address().port}/${p}.m3u8`, 'https://blemine.github.io');
  await at('ok'); await at('moved');
  for (const [p, why] of [['nocors', /CORS/], ['badseg', /CORS/], ['moved2', /CORS/], ['html', /not a playlist/], ['drm', /DRM/], ['gone', /404/]]) await assert.rejects(at(p), why, p);
});

test('is gentle with servers, and keeps channels that answer "too many requests"', async t => {
  let now = 0, most = 0; const asked = {};
  const srv = http.createServer(async (q, r) => {
    most = Math.max(most, ++now); await new Promise(f => setTimeout(f, 5)); now--;
    const h = { 'Access-Control-Allow-Origin': '*' }; asked[q.url] = (asked[q.url] || 0) + 1;
    if (q.url === '/busy' || (q.url === '/once' && asked[q.url] === 1)) return r.writeHead(429, h).end();
    if (q.url === '/gone') return r.writeHead(404, h).end();
    r.writeHead(200, h).end(q.url === '/seg' ? 'x' : '#EXTM3U\n#EXTINF:4,\nseg');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const u = p => ({ u: `http://127.0.0.1:${srv.address().port}/${p}` });
  const channels = ['busy', 'once', 'gone', ...Array.from({ length: 40 }, (_, i) => `ok${i}`)].map(p => ({ id: p, c: 'MA', s: [u(p)] }));
  const data = { channels, countries: { MA: 'Morocco' } };
  await checkAll(data, 'https://blemine.github.io', 5);
  const ids = data.channels.map(c => c.id);
  assert.ok(ids.includes('busy') && ids.includes('once') && !ids.includes('gone'));
  assert.equal(ids.length, 42);
  assert.ok(most <= 8, `${most} at once`);
});
