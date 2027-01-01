'use strict';
/* Esquisse sur la carte : crayon à main levée, lignes, flèches, zones, textes et gomme.
   Un dessin = { t: 'pen' | 'line' | 'arrow' | 'area' | 'text', c: '#rrggbb', w: épaisseur, d: pointillé, s: texte, pts: [[lat, lng], …] } */
Pith.sketch = (() => {
  const px = w => 11 + w * 1.7;                                            // taille d'un texte selon l'épaisseur choisie
  /* Pointe d'une flèche, calculée à l'écran pour garder la même taille à tous les zooms */
  function head(map, pts, w) {
    const b = map.latLngToLayerPoint(pts[pts.length - 1]); let a = null;
    for (let i = pts.length - 2; i >= 0; i--) { const q = map.latLngToLayerPoint(pts[i]); if (q.distanceTo(b) > 3) { a = q; break; } }
    if (!a) return null; const g = Math.atan2(b.y - a.y, b.x - a.x), l = 9 + w * 2.2;
    return [g + 2.62, g - 2.62].map(x => map.layerPointToLatLng(L.point(b.x + l * Math.cos(x), b.y + l * Math.sin(x))));
  }
  /* Calque Leaflet d'une esquisse. hit : si fourni, chaque dessin est cliquable. */
  function layer(map, items, hit) {
    const g = L.layerGroup(), on = l => { if (hit) l.on('click', e => { L.DomEvent.stopPropagation(e); hit(e); }); return l.addTo(g); };
    for (const x of items) {
      const look = { color: x.c, weight: x.w, dashArray: x.d ? `${x.w * 2.2} ${x.w * 2}` : null, lineCap: 'round', lineJoin: 'round', interactive: !!hit, className: 'sk' };
      if (x.t === 'text') {
        const s = document.createElement('span'); s.textContent = x.s; s.style.color = x.c; s.style.fontSize = px(x.w) + 'px'; if (x.c === '#ffffff') s.className = 'dark';
        on(L.marker(x.pts[0], { icon: L.divIcon({ className: 'sk-text', html: s, iconSize: [0, 0] }), interactive: !!hit, keyboard: false }));
      } else if (x.t === 'area') on(L.polygon(x.pts, { ...look, fillColor: x.c, fillOpacity: .18 }));
      else {
        if (hit) on(L.polyline(x.pts, { className: 'shape-hit', weight: Math.max(20, x.w) }));
        on(L.polyline(x.pts, look));
        if (x.t === 'arrow') { const h = head(map, x.pts, x.w); if (h) on(L.polyline([h[0], x.pts[x.pts.length - 1], h[1]], { ...look, dashArray: null })); }
      }
    }
    return g;
  }
  const points = items => items.flatMap(x => x.pts);
  const WORD = { pen: 'tracé au crayon', line: 'ligne', arrow: 'flèche', area: 'zone', text: 'texte' };
  const describe = items => { const n = {}; items.forEach(x => { n[x.t] = (n[x.t] || 0) + 1; }); return Object.keys(WORD).filter(k => n[k]).map(k => `${n[k]} ${n[k] > 1 ? (k === 'pen' ? 'tracés au crayon' : WORD[k] + 's') : WORD[k]}`).join(', '); };
  return { layer, points, describe, px, head };
})();

Pith.sketcher = map => {
  const { config, utils, sketch, model } = Pith, { $, toast } = utils;
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const TOOLS = {
    hand: ['Déplacer la carte', '<path d="M12 3v18M3 12h18M12 3L9.500 5.500M12 3l2.500 2.500M12 21l-2.500-2.500M12 21l2.500-2.500M3 12l2.500-2.500M3 12l2.500 2.500M21 12l-2.500-2.500M21 12l-2.500 2.500"/>', 'Fais glisser la carte, puis reprends un outil.'],
    pen: ['Crayon', '<path d="M4 20l1-4.500L16.500 4a2.100 2.100 0 013 3L8 18.500z"/><path d="M14.500 6l3 3"/>', matchMedia('(pointer:fine)').matches ? 'Dessine à main levée, bouton de la souris enfoncé. La molette zoome.' : 'Dessine à main levée. Deux doigts pour déplacer la carte.'],
    line: ['Ligne', '<path d="M5 18L11 8l8 4"/><circle cx="5" cy="18" r="1.800"/><circle cx="11" cy="8" r="1.800"/><circle cx="19" cy="12" r="1.800"/>', 'Touche la carte pour chaque point, puis « Finir le trait ».'],
    arrow: ['Flèche', '<path d="M5 19L19 5M10 5h9v9"/>', 'Touche la carte pour chaque point : la pointe est au dernier.'],
    area: ['Zone', '<path d="M5 7l9-3 6 7-4 9H6z"/>', 'Touche la carte pour chaque coin, puis « Finir le trait ».'],
    text: ['Texte', '<path d="M5 6V4.500h14V6M12 4.500V19.500M9 19.500h6"/>', 'Touche la carte à l’endroit du texte.'],
    erase: ['Gomme', '<path d="M9 19.500h11M4.500 14.500l8.500-9a2 2 0 012.900 0l3.100 3.100a2 2 0 010 2.900l-8 8H8z"/><path d="M9 9.500l6 6"/>', 'Touche un dessin pour l’effacer.']
  };
  const COLORS = [['#c0392b', 'Rouge'], ['#e07b1a', 'Orange'], ['#d8b012', 'Jaune'], ['#2e7d4f', 'Vert'], ['#1f6fb5', 'Bleu'], ['#7a3ea0', 'Violet'], ['#20262b', 'Noir'], ['#ffffff', 'Blanc']];
  const WIDTHS = [[3, 'Fin'], [6, 'Moyen'], [11, 'Épais']];
  const bar = $('#skBar'), show = L.layerGroup().addTo(map); let S = null, drawn = null, ghost = null;
  $('#skTools').innerHTML = Object.entries(TOOLS).map(([k, t]) => `<button type="button" data-sk="${k}" title="${t[0]}" aria-label="${t[0]}">${svg(t[1])}</button>`).join('');
  $('#skColors').innerHTML = COLORS.map(([c, n]) => `<button type="button" data-skc="${c}" title="${n}" aria-label="${n}"><i></i></button>`).join('');
  $('#skColors').querySelectorAll('[data-skc]').forEach(b => { b.firstChild.style.backgroundColor = b.dataset.skc; });
  $('#skWidths').innerHTML = WIDTHS.map(([w, n]) => `<button type="button" data-skw="${w}" title="${n}" aria-label="Trait ${n.toLowerCase()}"><i class="w${w}"></i></button>`).join('') + '<button type="button" data-skd aria-label="Pointillés" title="Pointillés"><i class="dash"></i></button>';

  const need = () => S.tool === 'area' ? 3 : 2, multi = () => ['line', 'arrow', 'area'].includes(S.tool);
  const item = (pts, extra) => ({ t: S.tool, c: S.c, w: S.w, ...(S.d && S.tool !== 'text' ? { d: true } : {}), pts, ...extra });
  function paint() {
    bar.querySelectorAll('[data-sk]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sk === S.tool)));
    bar.querySelectorAll('[data-skc]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.skc === S.c)));
    bar.querySelectorAll('[data-skw]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.skw) === S.w))); bar.querySelector('[data-skd]').setAttribute('aria-pressed', String(S.d));
    $('#skTip').textContent = TOOLS[S.tool][2]; $('#skEnd').hidden = !multi() || S.cur.length < need(); $('#skUndo').disabled = !S.cur.length && !S.hist.length;
    document.body.classList.toggle('sk-pen', S.tool === 'pen'); S.tool === 'pen' ? map.dragging.disable() : map.dragging.enable();
    show.clearLayers(); ghost = null; sketch.layer(map, S.items).addTo(show); draft();
  }
  function draft() {                                                        // dessin en cours
    if (drawn) { show.removeLayer(drawn); drawn = null; } if (!S.cur.length) return;
    drawn = L.layerGroup().addTo(show); if (S.cur.length > 1) sketch.layer(map, [item(S.cur)].map(x => x.t === 'area' && x.pts.length < 3 ? { ...x, t: 'line' } : x)).addTo(drawn);
    if (multi()) S.cur.forEach(p => L.circleMarker(p, { radius: 5, color: S.c === '#ffffff' ? '#20262b' : S.c, weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(drawn));
  }
  function push(x) {
    if (S.items.length >= 80) return toast('80 dessins au maximum par fiche.', 'info');
    if (S.items.reduce((n, i) => n + i.pts.length, x.pts.length) > 4000) return toast('L’esquisse est trop détaillée : enlève quelques tracés.', 'info');
    S.hist.push(S.items); S.items = [...S.items, x];
  }
  function endShape() { if (multi() && S.cur.length >= need()) push(item(S.cur)); S.cur = []; }
  const inside = ll => config.BOUNDS.contains(ll) || (toast('Cet endroit est en dehors de Pithiviers.', 'info'), false);
  const at = ll => [+ll.lat.toFixed(6), +ll.lng.toFixed(6)];

  /* Crayon */
  let stroke = null; const box = map.getContainer(), down = new Set();
  box.addEventListener('pointerdown', ev => {
    if (!S || S.tool !== 'pen') return; down.add(ev.pointerId);
    if (down.size > 1) { stroke = null; S.cur = []; draft(); return; }       // deux doigts : on déplace ou on zoome, on ne dessine pas
    if (ev.button || ev.target.closest('.leaflet-control')) return; stroke = ev.pointerId; S.cur = [at(map.mouseEventToLatLng(ev))];
  });
  addEventListener('pointermove', ev => {
    if (!S || stroke !== ev.pointerId) return; const r = box.getBoundingClientRect(), ll = map.containerPointToLatLng(L.point(ev.clientX - r.left, ev.clientY - r.top)), last = S.cur[S.cur.length - 1];
    if (!config.BOUNDS.contains(ll) || map.latLngToContainerPoint(last).distanceTo(map.latLngToContainerPoint(ll)) < 2.5 || S.cur.length > 3000) return; S.cur.push(at(ll)); draft();
  });
  const up = ev => {
    down.delete(ev.pointerId); if (!S || stroke !== ev.pointerId) return; stroke = null; let p = S.cur; S.cur = [];
    if (ev.type === 'pointerup' && p.length > 1) { for (let tol = 1.2; ; tol *= 1.5) { const q = L.LineUtil.simplify(p.map(x => map.latLngToContainerPoint(x)), tol); if (q.length <= 400) { p = q.map(x => at(map.containerPointToLatLng(x))); break; } } if (p.length > 1) push(item(p)); }
    paint();
  };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);

  /* Distance (en pixels) entre un point touché et un dessin */
  function far(x, p) {
    if (x.t === 'text') { const q = map.latLngToContainerPoint(x.pts[0]); return Math.max(0, Math.abs(p.x - q.x) - x.s.length * sketch.px(x.w) * .28, Math.abs(p.y - q.y) - sketch.px(x.w) * .6); }
    if (x.t === 'area' && Pith.geo.inside([map.containerPointToLatLng(p).lat, map.containerPointToLatLng(p).lng], x.pts)) return 0;
    const q = x.pts.map(k => map.latLngToContainerPoint(k)); if (x.t === 'area') q.push(q[0]); let d = 1e9; for (let i = 1; i < q.length; i++) d = Math.min(d, L.LineUtil.pointToSegmentDistance(p, q[i - 1], q[i])); return Math.max(0, d - x.w / 2);
  }
  map.on('click', async e => {
    if (!S || S.tool === 'hand' || S.tool === 'pen') return;
    if (S.tool === 'erase') { let b = -1, m = 14; S.items.forEach((x, i) => { const d = far(x, e.containerPoint); if (d <= m) { m = d; b = i; } }); if (b < 0) return; S.hist.push(S.items); S.items = S.items.filter((_, i) => i !== b); return paint(); }
    if (!inside(e.latlng)) return;
    if (S.tool === 'text') { const s = await askText(); if (s && S) { push(item([at(e.latlng)], { t: 'text', s })); paint(); } return; }
    const last = S.cur[S.cur.length - 1]; if (last && map.latLngToContainerPoint(last).distanceTo(e.containerPoint) < 5) return; if (S.cur.length >= 300) return;
    S.cur = [...S.cur, at(e.latlng)]; paint();
  });
  map.on('dblclick', () => { if (S && multi() && S.cur.length >= need()) { endShape(); paint(); } });
  map.on('mousemove', e => { if (!S || !multi() || !S.cur.length) return; const l = [S.cur[S.cur.length - 1], e.latlng]; if (ghost) ghost.setLatLngs(l); else ghost = L.polyline(l, { color: S.c, weight: 2, dashArray: '4 6', interactive: false }).addTo(show); });
  map.on('zoomend', () => { if (S) paint(); });

  /* Petite fenêtre pour écrire un texte */
  function askText() {
    return new Promise(ok => {
      const d = $('#dlgText'), i = $('#skText'); i.value = ''; $('#skTextErr').textContent = ''; let v = '';
      $('#skTextForm').onsubmit = ev => { ev.preventDefault(); const t = i.value.trim(); if (!t) return d.close(); if (!model.sketch([{ t: 'text', c: '#000000', w: 3, s: t, pts: [config.CENTER] }])) return void ($('#skTextErr').textContent = 'Les caractères < et > ne sont pas autorisés.'); v = t; d.close(); };
      d.addEventListener('close', () => ok(v), { once: true }); d.showModal(); i.focus();
    });
  }
  bar.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!S || !b) return;
    if (b.dataset.sk) { endShape(); S.tool = b.dataset.sk; } else if (b.dataset.skc) S.c = b.dataset.skc; else if (b.dataset.skw) S.w = Number(b.dataset.skw); else if ('skd' in b.dataset) S.d = !S.d; else return;
    paint();
  });
  const undo = () => { if (S.cur.length) S.cur = S.cur.slice(0, -1); else if (S.hist.length) S.items = S.hist.pop(); paint(); };
  function stop() {
    if (!S) return; S = null; stroke = null; down.clear(); drawn = ghost = null; show.clearLayers(); bar.hidden = true; document.body.classList.remove('drawing', 'sketching', 'sk-pen');
    map.dragging.enable(); map.doubleClickZoom.enable();
  }
  function start(items, { done, cancel }) {
    S = { items: [...items], cur: [], hist: [], tool: 'pen', c: COLORS[0][0], w: 6, d: false, done, cancel };
    document.body.classList.add('drawing', 'sketching'); bar.hidden = false; map.doubleClickZoom.disable();
    if (items.length) { const b = L.latLngBounds(sketch.points(items)); if (!map.getBounds().contains(b)) map.fitBounds(b.pad(.2), { maxZoom: 18, animate: false }); }
    paint();
  }
  const quit = async () => { const s = S; if (!s) return; stop(); s.cancel(); };
  $('#skUndo').addEventListener('click', () => { if (S) undo(); }); $('#skEnd').addEventListener('click', () => { if (S) { endShape(); paint(); } });
  $('#skOk').addEventListener('click', () => { if (!S) return; endShape(); const s = S; stop(); s.done(s.items); }); $('#skNo').addEventListener('click', quit);
  document.addEventListener('keydown', e => {
    if (!S || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { e.preventDefault(); if (S.cur.length) { S.cur = []; paint(); } else setTimeout(quit, 0); } else if (e.key === 'Enter' && !e.target.closest('button')) { endShape(); paint(); } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); undo(); }
  });
  return { start, on: () => !!S };
};
