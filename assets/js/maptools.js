'use strict';
/* Outils de la carte : fonds (plan, photo aérienne), cadastre, zoom, mesures, dessin d'une ligne ou d'une zone. */
Pith.geo = (() => {
  const rad = Math.PI / 180, R = 6371008.8;
  const seg = (a, b) => Pith.utils.distance(a, b);
  const length = pts => pts.reduce((s, p, i) => i ? s + seg(pts[i - 1], p) : 0, 0);
  /* Surface au sol, en m² (formule sphérique) */
  function area(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += (b[1] - a[1]) * rad * (2 + Math.sin(a[0] * rad) + Math.sin(b[0] * rad)); }
    return Math.abs(s * R * R / 2);
  }
  const n = (v, d) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });
  const fmtLen = m => m >= 1000 ? n(m / 1000, 2) + '\u00a0km' : n(m, m < 100 ? 1 : 0) + '\u00a0m';
  const fmtArea = m => m >= 10000 ? `${n(m / 10000, 2)}\u00a0ha (${n(m, 0)}\u00a0m²)` : n(m, m < 100 ? 1 : 0) + '\u00a0m²';
  /* Point qui représente le tracé : milieu de la ligne, ou centre de la zone */
  function center(g) {
    const p = g.pts;
    if (g.type === 'line') {
      let left = length(p) / 2;
      for (let i = 1; i < p.length; i++) { const d = seg(p[i - 1], p[i]); if (d >= left && d > 0) { const k = left / d; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k]; } left -= d; }
      return p[0];
    }
    let a = 0, y = 0, x = 0; const o = p[0];
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length], y1 = p[i][0] - o[0], x1 = p[i][1] - o[1], y2 = q[0] - o[0], x2 = q[1] - o[1], c = x1 * y2 - x2 * y1; a += c; x += (x1 + x2) * c; y += (y1 + y2) * c; }
    if (Math.abs(a) < 1e-14) return p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
    return [o[0] + y / (3 * a), o[1] + x / (3 * a)];
  }
  const describe = g => g.type === 'line' ? `Longueur : ${fmtLen(length(g.pts))}` : `Surface : ${fmtArea(area(g.pts))} · contour : ${fmtLen(length([...g.pts, g.pts[0]]))}`;

  /* Parcelle cadastrale à un endroit (IGN, service public) : { ref: 'AN 135', surface: 3052, rings } ou null. */
  async function parcel(lat, lng) {
    const q = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=CADASTRALPARCELS.PARCELLAIRE_EXPRESS:parcelle&OUTPUTFORMAT=application/json&COUNT=1&CQL_FILTER=${encodeURIComponent(`INTERSECTS(geom,POINT(${lat.toFixed(7)} ${lng.toFixed(7)}))`)}`;
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try {
      const r = await fetch(q, { signal: c.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); if (!r.ok) throw new Error('http');
      const f = ((await r.json()).features || [])[0]; if (!f) return null;
      const p = f.properties || {}, sec = String(p.section || ''), num = String(p.numero || '');
      if (!/^[0-9A-Z]{1,3}$/.test(sec) || !/^\d{1,5}$/.test(num)) return null;
      const rings = (f.geometry && f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []).map(poly => (poly[0] || []).slice(0, 3000).map(c2 => [Number(c2[1]), Number(c2[0])]).filter(c2 => c2.every(isFinite)));
      return { ref: `${sec} ${Number(num)}`, surface: Math.max(0, Number(p.contenance) || 0), rings };
    } catch { throw new Error('Le cadastre ne répond pas, réessaie dans un instant.'); } finally { clearTimeout(t); }
  }
  return { length, area, fmtLen, fmtArea, center, describe, parcel };
})();

Pith.mapTools = map => {
  const { utils, config, geo } = Pith, { $, toast } = utils;
  const MAXZ = map.getMaxZoom(), KEY = 'pith_map';
  const ign = (layer, style, fmt) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${style}&FORMAT=${fmt}&TILEMATRIXSET=PM_0_19&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
  const IGN = '© <a href="https://www.ign.fr/" target="_blank" rel="noopener noreferrer">IGN</a>';
  const SRC = {
    plan: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', opt: { className: 'base-plan', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>' } },
    photo: { url: ign('ORTHOIMAGERY.ORTHOPHOTOS', 'normal', 'image/jpeg'), opt: { className: 'base-photo', attribution: IGN } },
    cadastre: { url: ign('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'PCI%20vecteur', 'image/png'), opt: { className: 'over-cadastre', attribution: 'Cadastre DGFiP', minZoom: 15, zIndex: 5 } }
  };
  /* Au-delà de 19, il n'existe pas d'image plus précise : celles de 19 sont agrandies (aucune requête en plus). */
  const lay = {}; for (const k in SRC) lay[k] = L.tileLayer(SRC[k].url, { maxNativeZoom: 19, maxZoom: MAXZ, ...SRC[k].opt });
  let st; try { st = JSON.parse(utils.safeGet(localStorage, KEY) || '{}') || {}; } catch { st = {}; }
  st = { base: st.base === 'photo' ? 'photo' : 'plan', cadastre: st.cadastre === true };

  /* ----- Barre d'outils ----- */
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const BTN = [
    ['in', 'Zoomer', '<path d="M12 5v14M5 12h14"/>'], ['out', 'Dézoomer', '<path d="M5 12h14"/>'],
    ['layers', 'Fond de carte et cadastre', '<path d="M12 3.500l8.500 4.500-8.500 4.500L3.500 8z"/><path d="M3.500 12l8.500 4.500 8.500-4.500M3.500 16l8.500 4.500 8.500-4.500"/>'],
    ['line', 'Mesurer une distance', '<path d="M3.500 15.500l12-12 5 5-12 12z"/><path d="M7 12l2 2M10 9l2.500 2.500M13 6l2 2"/>'],
    ['area', 'Mesurer une surface', '<path d="M5 7l9-2.500 5.500 6L16 19H6.500z"/><circle cx="5" cy="7" r="1.400"/><circle cx="14" cy="4.500" r="1.400"/><circle cx="19.500" cy="10.500" r="1.400"/><circle cx="16" cy="19" r="1.400"/><circle cx="6.500" cy="19" r="1.400"/>']
  ];
  const box = document.createElement('div'); box.className = 'maptools';
  box.innerHTML = `<div class="mt-pop" id="layerPop" role="group" aria-label="Fond de carte" hidden>
      <b>Fond de carte</b>
      <div class="mt-seg"><button type="button" data-base="plan">Plan</button><button type="button" data-base="photo">Photo aérienne</button></div>
      <label class="mt-check"><input type="checkbox" id="cadToggle"> <span>Cadastre<small>Limites et numéros des parcelles</small></span></label>
      <p class="hint" id="cadHint" hidden>Zoome encore un peu pour voir les parcelles.</p>
      <p class="hint" id="cadTip" hidden>Touche une parcelle pour voir son numéro et sa surface.</p></div>
    <div class="mt-bar">${BTN.map(([k, l, d]) => `<button type="button" data-tool="${k}" title="${l}" aria-label="${l}">${svg(d)}</button>`).join('')}</div>`;
  const ctl = L.control({ position: 'bottomright' }); ctl.onAdd = () => { L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box); return box; }; ctl.addTo(map);
  const q = s => box.querySelector(s), tool = k => q(`[data-tool="${k}"]`);
  function paintLayers() {
    for (const k of ['plan', 'photo']) st.base === k ? map.addLayer(lay[k]) : map.removeLayer(lay[k]);
    lay[st.base].bringToBack && lay[st.base].bringToBack();
    st.cadastre ? map.addLayer(lay.cadastre) : map.removeLayer(lay.cadastre);
    map.getContainer().classList.toggle('on-photo', st.base === 'photo');
    box.querySelectorAll('[data-base]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.base === st.base)));
    q('#cadToggle').checked = st.cadastre; tool('layers').classList.toggle('on', st.cadastre || st.base !== 'plan'); hints();
  }
  function hints() { const z = map.getZoom(); q('#cadHint').hidden = !st.cadastre || z >= 15; q('#cadTip').hidden = !st.cadastre || z < 15; tool('in').disabled = z >= MAXZ; tool('out').disabled = z <= map.getMinZoom(); }
  const keep = () => { utils.safeSet(localStorage, KEY, JSON.stringify(st)); paintLayers(); };
  const pop = on => { q('#layerPop').hidden = !on; tool('layers').setAttribute('aria-expanded', String(on)); };
  box.addEventListener('click', ev => {
    const b = ev.target.closest('[data-tool]'), s = ev.target.closest('[data-base]');
    if (s) { st.base = s.dataset.base === 'photo' ? 'photo' : 'plan'; return keep(); }
    if (!b) return;
    const k = b.dataset.tool;
    if (k === 'in') return map.zoomIn(); if (k === 'out') return map.zoomOut();
    if (k === 'layers') return pop(q('#layerPop').hidden);
    pop(false); if (job && job.measure && job.type === k) return stop(); if (job && !job.measure) return;
    start(k, { measure: true });
  });
  q('#cadToggle').addEventListener('change', ev => { st.cadastre = ev.target.checked; keep(); if (st.cadastre && map.getZoom() < 15) toast('Zoome encore un peu pour voir les parcelles.', 'info'); });
  map.on('zoomend', hints); map.on('mousedown', () => pop(false));

  /* ----- Dessin et mesures : on touche la carte, chaque point s'ajoute ----- */
  const draw = L.layerGroup().addTo(map), bar = $('#drawBar');
  let job = null, ghost = null;
  function start(type, opt = {}) {
    stop(); parcelOff();
    job = { type, pts: [], ...opt }; document.body.classList.add('drawing'); document.body.classList.toggle('measuring', !!opt.measure);
    map.doubleClickZoom.disable(); bar.hidden = false; tool(type).classList.toggle('on', !!opt.measure); paint();
  }
  function stop() {
    if (!job) return; job = null; ghost = null; draw.clearLayers(); bar.hidden = true;
    document.body.classList.remove('drawing', 'measuring'); map.doubleClickZoom.enable(); ['line', 'area'].forEach(k => tool(k).classList.remove('on'));
  }
  const min = () => job.type === 'area' ? 3 : 2;
  function paint() {
    draw.clearLayers(); ghost = null; const p = job.pts, cls = 'draw-shape';
    if (p.length > 1) (job.type === 'area' && p.length > 2 ? L.polygon : L.polyline)(p, { className: cls, weight: 3, interactive: false }).addTo(draw);
    p.forEach(x => L.circleMarker(x, { radius: 5, weight: 2, className: 'draw-dot', interactive: false }).addTo(draw));
    const what = job.type === 'line' ? 'la ligne' : 'la zone';
    $('#drawTxt').textContent = !p.length ? (job.measure ? `Touche la carte pour mesurer une ${job.type === 'line' ? 'distance' : 'surface'}` : `Touche la carte pour dessiner ${what}`)
      : p.length < min() ? `Ajoute encore ${min() - p.length > 1 ? min() - p.length + ' points' : 'un point'}` : geo.describe({ type: job.type, pts: p });
    $('#drawUndo').disabled = !p.length; $('#drawOk').hidden = !!job.measure; $('#drawOk').disabled = p.length < min(); $('#drawNo').textContent = job.measure ? 'Fermer' : 'Annuler';
  }
  map.on('click', e => {
    if (!job) return; const p = job.pts, last = p[p.length - 1];
    if (last && map.latLngToContainerPoint(last).distanceTo(e.containerPoint) < 4) return;              // double-clic : pas deux fois le même point
    if (p.length >= 100) return toast('100 points au maximum.', 'info');
    if (!job.measure && !config.BOUNDS.contains(e.latlng)) return toast('Cet endroit est en dehors de Pithiviers.', 'info');
    p.push([e.latlng.lat, e.latlng.lng]); paint();
  });
  map.on('dblclick', () => { if (job && !job.measure && job.pts.length >= min()) finish(); });
  map.on('mousemove', e => {                                                                             // à la souris : aperçu du trait suivant
    if (!job || !job.pts.length || matchMedia('(pointer:coarse)').matches) return;
    const p = [job.pts[job.pts.length - 1], [e.latlng.lat, e.latlng.lng]]; if (job.type === 'area' && job.pts.length > 1) p.push(job.pts[0]);
    ghost ? ghost.setLatLngs(p) : ghost = L.polyline(p, { className: 'draw-ghost', weight: 2, dashArray: '5 6', interactive: false }).addTo(draw);
  });
  function finish() { const j = job; if (!j || j.pts.length < min()) return; stop(); if (j.done) j.done({ type: j.type, pts: j.pts.map(p => [+p[0].toFixed(7), +p[1].toFixed(7)]) }); }
  function cancel() { const j = job; if (!j) return; stop(); if (j.cancel) j.cancel(); }
  $('#drawUndo').addEventListener('click', () => { if (job) { job.pts.pop(); paint(); } });
  $('#drawOk').addEventListener('click', finish); $('#drawNo').addEventListener('click', cancel);
  document.addEventListener('keydown', e => { if (!job || document.querySelector('dialog[open]')) return; if (e.key === 'Escape') { e.preventDefault(); setTimeout(cancel, 0); } else if (e.key === 'Enter' && !job.measure && !e.target.closest('button')) finish(); });

  /* ----- Parcelle touchée ----- */
  const plot = L.layerGroup().addTo(map); let ask = 0;
  const parcelOff = () => { ask++; plot.clearLayers(); map.closePopup(); };
  async function showParcel(ll) {
    parcelOff(); const mine = ask;
    let p; try { p = await geo.parcel(ll.lat, ll.lng); } catch (e) { return toast(e.message, 'error'); }
    if (mine !== ask || !st.cadastre) return; if (!p) return toast('Pas de parcelle ici (rue ou domaine public).', 'info');
    p.rings.forEach(r => L.polygon(r, { className: 'plot', weight: 3, interactive: false }).addTo(plot));
    const d = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span'); b.textContent = 'Parcelle ' + p.ref; s.textContent = p.surface.toLocaleString('fr-FR') + ' m²'; d.className = 'plot-pop'; d.append(b, s);
    L.popup({ closeButton: true, autoPan: true, className: 'plot-popup' }).setLatLng(ll).setContent(d).openOn(map);
  }
  map.on('popupclose', () => plot.clearLayers());

  /* ----- Image de la carte pour les PDF : mêmes fonds qu'à l'écran, avec le tracé ou le repère. null si les images ne viennent pas. ----- */
  async function snapshot(r, color, W = 1000, H = 520) {
    const g = r.geom, pts = g ? g.pts : [[r.lat, r.lng]];
    let z = 18; const px = (p, zz) => map.project(p, zz);
    if (g) for (z = 19; z > 12; z--) { const a = pts.map(p => px(p, z)), w = Math.max(...a.map(p => p.x)) - Math.min(...a.map(p => p.x)), h = Math.max(...a.map(p => p.y)) - Math.min(...a.map(p => p.y)); if (w < W * .7 && h < H * .7) break; }
    const all = pts.map(p => px(p, z)), cx = g ? (Math.max(...all.map(p => p.x)) + Math.min(...all.map(p => p.x))) / 2 : all[0].x, cy = g ? (Math.max(...all.map(p => p.y)) + Math.min(...all.map(p => p.y))) / 2 : all[0].y;
    const ox = cx - W / 2, oy = cy - H / 2, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#e4e8d8'; x.fillRect(0, 0, W, H);
    let got = 0;
    for (const k of st.cadastre ? [st.base, 'cadastre'] : [st.base]) {
      const jobs = [];
      for (let i = Math.floor(ox / 256); i * 256 < ox + W; i++) for (let j = Math.floor(oy / 256); j * 256 < oy + H; j++) jobs.push(new Promise(ok => {
        const im = new Image(); let t = setTimeout(() => ok(null), 9000); im.crossOrigin = 'anonymous'; im.referrerPolicy = 'strict-origin-when-cross-origin';
        im.onload = () => { clearTimeout(t); ok([im, i * 256 - ox, j * 256 - oy]); }; im.onerror = () => { clearTimeout(t); ok(null); };
        im.src = L.Util.template(SRC[k].url, { z, x: i, y: j });
      }));
      for (const t of await Promise.all(jobs)) if (t) { x.drawImage(t[0], Math.round(t[1]), Math.round(t[2])); got++; }
    }
    if (!got) return null;
    x.lineJoin = x.lineCap = 'round'; const P2 = all.map(p => [p.x - ox, p.y - oy]);
    if (g) { x.beginPath(); P2.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); if (g.type === 'area') { x.closePath(); x.globalAlpha = .25; x.fillStyle = color; x.fill(); x.globalAlpha = 1; } x.strokeStyle = '#fff'; x.lineWidth = 9; x.stroke(); x.strokeStyle = color; x.lineWidth = 5; x.stroke(); }
    else { const [a, b] = P2[0]; x.beginPath(); x.arc(a, b, 13, 0, 7); x.fillStyle = '#fff'; x.fill(); x.beginPath(); x.arc(a, b, 9, 0, 7); x.fillStyle = color; x.fill(); }
    try { return { data: c.toDataURL('image/jpeg', .85), w: W, h: H, credit: (st.base === 'plan' ? '© OpenStreetMap' : '© IGN') + (st.cadastre ? ', cadastre DGFiP' : '') }; } catch { return null; }
  }
  paintLayers();
  return { busy: () => !!job, start, stop, cancel, cadastre: () => st.cadastre && map.getZoom() >= 15, showParcel, parcelOff, snapshot };
};
