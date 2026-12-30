import { geoOrthographic, geoPath, geoGraticule10, geoContains, geoCentroid, geoArea, geoDistance } from 'd3-geo';
import { feature, mesh } from 'topojson-client';

const still = matchMedia('(prefers-reduced-motion: reduce)');

export function createGlobe(canvas, geo, { onPick, onHover }) {
  const ctx = canvas.getContext('2d'), proj = geoOrthographic().clipAngle(90).precision(0.5), path = geoPath(proj, ctx);
  const grid = geoGraticule10();
  // Western Sahara's northern line follows the 27°40′ parallel and is dashed, as in Globe Radio.
  // The source map splits it along the berm instead, so move the part of Morocco south of the line.
  const LAT = 27 + 2 / 3, sahara = (a, b) => [a.id, b.id].sort().join() === 'EH,MA';
  const cut = (ring, north) => {
    const out = [], inside = p => (north ? p[1] >= LAT : p[1] <= LAT);
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i], b = ring[i + 1];
      if (inside(a)) out.push(a);
      if (inside(a) !== inside(b)) out.push([a[0] + (b[0] - a[0]) * (LAT - a[1]) / (b[1] - a[1]), LAT]);
    }
    if (out.length) out.push(out[0]);
    return out;
  };
  const polys = f => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates);
  const prep = t => {
    const lands = feature(t, t.objects.countries).features, ma = lands.find(f => f.id === 'MA'), eh = lands.find(f => f.id === 'EH');
    const parts = north => polys(ma).map(p => [cut(p[0], north)]).filter(p => p[0].length > 3);
    const south = parts(false), xs = south.flat(2).filter(p => p[1] === LAT).map(p => p[0]);
    eh.geometry = { type: 'MultiPolygon', coordinates: [...polys(eh), ...south] };
    ma.geometry = { type: 'MultiPolygon', coordinates: parts(true) };
    return {
      lands,
      lines: mesh(t, t.objects.countries, (a, b) => a !== b && !sahara(a, b)),
      dash: { type: 'LineString', coordinates: xs.length ? [[Math.min(...xs), LAT], [Math.max(...xs), LAT]] : [] },
    };
  };
  const fine = prep(geo.fine), coarse = prep(geo.coarse);
  const shape = new Map(fine.lands.map(f => [f.id, f]));
  // Label and fly to the biggest landmass, so France doesn't end up in the Atlantic.
  const middle = new Map(), size = new Map();
  for (const f of fine.lands) {
    let best = f.geometry, area = geoArea(f);
    if (f.geometry.type === 'MultiPolygon') {
      area = 0;
      for (const c of f.geometry.coordinates) { const p = { type: 'Polygon', coordinates: c }, a = geoArea(p); if (a > area) { area = a; best = p; } }
    }
    if (area > (size.get(f.id) ?? 0)) { middle.set(f.id, geoCentroid(best)); size.set(f.id, area); }
  }
  const at = id => middle.get(id) || geo.points[id];

  let w = 0, h = 0, base = 1, zoom = 1, rot = [0, -20], colour = () => null, names = {}, dots = [], picked = null, live = null, moving = false, anim = 0, queued = 0;

  function resize() {
    const r = canvas.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
    if (!r.width || !r.height) return;
    w = r.width; h = r.height; canvas.width = w * d; canvas.height = h * d; ctx.setTransform(d, 0, 0, d, 0, 0);
    const foot = h < 400 ? 30 : 52;
    base = Math.min(w, h - foot) / 2 * (h < 400 ? 0.94 : 0.86);
    proj.translate([w / 2, (h - foot) / 2]);
    draw();
  }
  function ask() { if (!queued) queued = requestAnimationFrame(() => { queued = 0; draw(); }); }

  function draw() {
    if (!w) return;
    const set = moving ? coarse : fine, [cx, cy] = proj.translate(), R = base * zoom;
    proj.scale(R).rotate([rot[0], rot[1]]);
    ctx.clearRect(0, 0, w, h);
    // Crosshatch, lined up on the globe's centre
    const step = Math.max(38, base / 5);
    ctx.beginPath();
    for (let x = cx % step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = cy % step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 1; ctx.stroke();

    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fillStyle = '#0a0a0a'; ctx.fill();
    ctx.beginPath(); path(grid); ctx.strokeStyle = 'rgba(255,255,255,.1)'; ctx.stroke();
    for (const f of set.lands) {
      ctx.beginPath(); path(f);
      ctx.fillStyle = f.id === picked ? '#fff' : colour(f.id) || '#3b3d41';
      ctx.fill();
    }
    ctx.strokeStyle = '#0a0a0a'; ctx.lineWidth = zoom > 2 ? 1.2 : 0.8; ctx.lineJoin = 'round';
    ctx.beginPath(); path(set.lines); ctx.stroke();
    ctx.setLineDash([3, 3]); ctx.beginPath(); path(set.dash); ctx.stroke(); ctx.setLineDash([]);

    const facing = [-rot[0], -rot[1]], seen = p => geoDistance(p, facing) < 1.45;
    for (const id of dots) {
      const p = at(id); if (!seen(p)) continue;
      const [x, y] = proj(p), s = id === picked ? 7 : 5;
      ctx.fillStyle = '#0a0a0a'; ctx.fillRect(x - s - 1, y - s - 1, s * 2 + 2, s * 2 + 2);
      ctx.fillStyle = id === picked ? '#fff' : colour(id); ctx.fillRect(x - s, y - s, s * 2, s * 2);
    }
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();

    // Names, biggest first, skipping any that would touch
    const boxes = [];
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const order = Object.keys(names).concat(names[picked] || !geo.names[picked] ? [] : picked).filter(id => colour(id) || id === picked).sort((a, b) => (b === picked) - (a === picked) || (size.get(b) ?? 0) - (size.get(a) ?? 0));
    for (const id of order) {
      const p = at(id), room = Math.sqrt(size.get(id) ?? 0) * R;
      if (!p || geoDistance(p, facing) > 1.15) continue;
      ctx.font = `${id === picked ? 800 : 650} ${id === picked ? 16 : 13}px Archivo, system-ui, sans-serif`;
      const tw = ctx.measureText(names[id] || geo.names[id]).width;
      if (id !== picked && room < tw * 0.75) continue;
      let [x, y] = proj(p); if (dots.includes(id)) y -= 18;
      const b = [x - tw / 2 - 4, y - 10, x + tw / 2 + 4, y + 10];
      if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
      boxes.push(b);
      ctx.fillStyle = '#0a0a0a'; ctx.fillRect(b[0], b[1], b[2] - b[0], 20);
      ctx.fillStyle = '#fff'; ctx.fillText(names[id] || geo.names[id], x, y + 1);
    }
    if (live && live !== picked && at(live) && seen(at(live))) {
      const [x, y] = proj(at(live));
      ctx.beginPath(); ctx.arc(x, y, 22, 0, 7); ctx.strokeStyle = '#0a0a0a'; ctx.lineWidth = 6; ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
    }
  }

  function hit(x, y) {
    const [cx, cy] = proj.translate();
    if (Math.hypot(x - cx, y - cy) > proj.scale()) return null;
    const p = proj.invert([x, y]), facing = [-rot[0], -rot[1]];
    let near = null, gap = 16;
    for (const id of dots) { const q = at(id); if (geoDistance(q, facing) > 1.45) continue; const [a, b] = proj(q), g = Math.hypot(a - x, b - y); if (g < gap) { gap = g; near = id; } }
    if (near) return near;
    return fine.lands.find(f => geo.names[f.id] && geoContains(f, p))?.id ?? null;
  }

  function fly(id, whole) {
    const p = at(id); if (!p) return;
    if (whole) { rot = [-p[0], -p[1] * 0.7]; zoom = 1; return ask(); }
    cancelAnimationFrame(anim);
    const from = [...rot], to = [-p[0], Math.max(-70, Math.min(70, -p[1]))], z0 = zoom;
    const span = Math.sqrt(size.get(id) ?? 0.0005), z1 = Math.max(1, Math.min(2.6, 0.62 / Math.max(span, 0.09)));
    to[0] = from[0] + ((to[0] - from[0] + 540) % 360 + 360) % 360 - 180;
    if (still.matches) { rot = to; zoom = z1; return ask(); }
    const t0 = performance.now(), far = geoDistance([-from[0], -from[1]], p), ms = 450 + far * 300;
    moving = true;
    const tick = now => {
      const t = Math.min(1, Math.max(0, (now - t0) / ms)), e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      rot = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
      zoom = (z0 + (z1 - z0) * e) * (1 - Math.min(0.35, far * 0.25) * Math.sin(Math.PI * e));
      if (t === 1) moving = false;
      draw();
      if (t < 1) anim = requestAnimationFrame(tick);
    };
    anim = requestAnimationFrame(tick);
  }
  const setZoom = z => { zoom = Math.max(0.8, Math.min(9, z)); ask(); };

  const ptrs = new Map(); let start = null, speed = [0, 0], pinch = 0, last = 0;
  const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', e => {
    cancelAnimationFrame(anim); canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, pos(e));
    if (ptrs.size === 1) { start = pos(e); speed = [0, 0]; } else { start = null; pinch = 0; }
    onHover(null);
  });
  canvas.addEventListener('pointermove', e => {
    const p = pos(e), was = ptrs.get(e.pointerId);
    if (!was) { if (e.pointerType === 'mouse') { const id = hit(...p); canvas.classList.toggle('hit', !!id); onHover(id, ...p); } return; }
    ptrs.set(e.pointerId, p);
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) setZoom(zoom * d / pinch); pinch = d; return;
    }
    if (start && Math.hypot(p[0] - start[0], p[1] - start[1]) < 6) return;
    start = null; moving = true; canvas.classList.add('drag');
    const k = 57.3 / (base * zoom), dx = (p[0] - was[0]) * k, dy = (p[1] - was[1]) * k;
    speed = [dx, dy]; last = performance.now();
    rot = [rot[0] + dx, Math.max(-85, Math.min(85, rot[1] - dy))]; ask();
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    canvas.classList.remove('drag'); pinch = 0;
    if (ptrs.size) return;
    if (start && e.type === 'pointerup') { const id = hit(...start); start = null; moving = false; ask(); if (id) onPick(id); return; }
    const glide = () => {
      speed = speed.map(v => v * 0.93);
      if (still.matches || Math.hypot(...speed) < 0.02) { moving = false; return ask(); }
      rot = [rot[0] + speed[0], Math.max(-85, Math.min(85, rot[1] - speed[1]))]; draw(); anim = requestAnimationFrame(glide);
    };
    if (performance.now() - last > 80) speed = [0, 0];
    glide();
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => onHover(null));
  canvas.addEventListener('wheel', e => { e.preventDefault(); cancelAnimationFrame(anim); moving = false; setZoom(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
  new ResizeObserver(resize).observe(canvas);
  document.fonts?.ready.then(ask);

  return {
    fly, has: id => !!at(id), zoomBy: f => setZoom(zoom * f),
    setNames(n) { names = n; dots = Object.keys(n).filter(id => at(id) && (!shape.has(id) || size.get(id) < 0.0002)); ask(); },
    paint(fn) { colour = fn; ask(); },
    mark(id, on) { picked = id; live = on; ask(); },
    where: id => { const p = at(id); return p && geoDistance(p, [-rot[0], -rot[1]]) < 1.45 ? proj(p) : null; },
  };
}
