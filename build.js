// Builds dist/ (the site) and dist/globe-tv-single.html (everything in one file, opens from disk).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';
const require = createRequire(import.meta.url);
const json = p => JSON.parse(fs.readFileSync(require.resolve(p)));

// Country shapes keyed by the two-letter codes the channel list uses (it says UK, not GB).
const countries = json('world-countries/countries.json');
const code = c => (c === 'GB' ? 'UK' : c);
const byNumber = new Map(countries.map(c => [c.ccn3, code(c.cca2)]));
const shapes = file => {
  const t = json(file);
  t.objects = { countries: t.objects.countries };
  for (const g of t.objects.countries.geometries) {
    const n = g.properties.name;
    g.id = n === 'Kosovo' ? 'XK' : byNumber.get(g.id) || n;
    delete g.properties;
  }
  return t;
};
const geo = {
  fine: shapes('world-atlas/countries-50m.json'),
  coarse: shapes('world-atlas/countries-110m.json'),
  names: Object.fromEntries(countries.map(c => [code(c.cca2), c.name.common])),
  points: Object.fromEntries(countries.map(c => [code(c.cca2), [c.latlng[1], c.latlng[0]]])),
};

fs.rmSync('dist', { recursive: true, force: true });
fs.cpSync('public', 'dist', { recursive: true });
fs.copyFileSync('THIRD_PARTY_NOTICES.txt', 'dist/THIRD_PARTY_NOTICES.txt');
fs.writeFileSync('dist/geo.json', JSON.stringify(geo));
await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', outfile: 'dist/app.js', target: 'es2021', legalComments: 'none' });
const fonts = 'node_modules/@fontsource-variable/archivo/files/';
for (const f of ['latin', 'latin-ext']) fs.copyFileSync(`${fonts}archivo-${f}-wdth-normal.woff2`, `dist/archivo-${f}.woff2`);
const css = fs.readFileSync('src/style.css', 'utf8'), html = fs.readFileSync('src/index.html', 'utf8');
fs.writeFileSync('dist/style.css', css);
fs.writeFileSync('dist/index.html', html);

// The offline copy: everything but the channel list, which changes daily and is handled apart.
const shell = ['index.html', 'app.js', 'style.css', 'geo.json', 'archivo-latin.woff2', 'archivo-latin-ext.woff2', 'manifest.webmanifest', 'icon.svg', 'icon-192.png'];
const hash = crypto.createHash('sha256').update(fs.readFileSync('src/sw.js'));
for (const f of shell) hash.update(f).update(fs.readFileSync(`dist/${f}`));
fs.writeFileSync('dist/sw.js', fs.readFileSync('src/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__SHELL__', JSON.stringify(shell)));

const read = f => fs.readFileSync(`dist/${f}`, 'utf8'), b64 = f => fs.readFileSync(`dist/${f}`).toString('base64');
const safe = s => s.replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--');
const swap = (s, a, b) => { if (!s.includes(a)) throw Error(`index.html is missing ${a}`); return s.replace(a, () => b); };
let one = swap(html, '<link rel="stylesheet" href="style.css">', `<style>${css.replace(/url\((archivo-[\w-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${b64(f)})`)}</style>`);
one = swap(one, 'href="icon.svg"', `href="data:image/svg+xml;base64,${b64('icon.svg')}"`);
one = swap(one, '<script src="app.js" defer></script>', '');
one = swap(one, '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icon-180.png">\n', '');
one = swap(one, '</body>', `<script>window.GLOBE_TV={geo:${safe(read('geo.json'))},tv:${safe(read('tv.json'))}}</script><script>${safe(read('app.js'))}</script></body>`);
fs.writeFileSync('dist/globe-tv-single.html', one);
for (const f of ['app.js', 'geo.json', 'tv.json', 'globe-tv-single.html']) console.log(f, (fs.statSync(`dist/${f}`).size / 1024).toFixed(0), 'KB');
