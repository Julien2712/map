'use strict';
/* Interface : carte, ruban de jours, liste, fiche, formulaire et modération. */
(() => {
  const { config, cats, utils, store, auth, ics } = Pith;
  const { $, esc, fmtDate, todayISO, addDays, toast } = utils;

  let events = store.load();
  const persist = () => store.save(events);
  const withWhen = e => ({ ...e, when: store.when(e) });

  /* ========= Icônes (SVG simples, couleur du texte) ========= */
  const svg = (d, fill = 'none') => `<svg class="ico" viewBox="0 0 20 20" fill="${fill}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ico = {
    cal: svg('<rect x="3" y="4.500" width="14" height="12" rx="2"/><path d="M3 8.500h14M7 3v3M13 3v3"/>'),
    pin: svg('<path d="M10 17.500s-5.500-5-5.500-9a5.500 5.500 0 0111 0c0 4-5.500 9-5.500 9z"/><circle cx="10" cy="8.500" r="2"/>'),
    walk: svg('<circle cx="11" cy="4" r="1.600"/><path d="M11 6.500L8.500 10l2.500 2 1 4.500M8.500 10L6 11.500M11 6.500l2.500 2.500 2 .5M11 12l-2 4.500"/>'),
    repeat: svg('<path d="M4 9V8a3 3 0 013-3h8l-2-2M16 11v1a3 3 0 01-3 3H5l2 2"/>'),
    user: svg('<circle cx="10" cy="7" r="3"/><path d="M4 16.500c.8-3 3-4.500 6-4.500s5.200 1.500 6 4.500"/>')
  };

  /* ========= Carte ========= */
  const map = L.map('map', {
    center: config.CENTER, zoom: 15, minZoom: 12, maxZoom: 19,
    maxBounds: config.BOUNDS.pad(0.2), maxBoundsViscosity: 0.9,
    zoomControl: false, attributionControl: false
  });
  L.control.attribution({ prefix: false, position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>'
  }).addTo(map);

  const layer = L.layerGroup().addTo(map);       // épingles
  const walkLayer = L.layerGroup().addTo(map);   // trait « à pied depuis le centre »
  let selectedId = null, picking = false, pickedLatLng = null, pickMarker = null, openedAt = 0;
  const filter = { cats: new Set(), q: '', day: null, price: null };

  const pinIcon = (e, active) => L.divIcon({
    className: `pin cat-${e.cat}` + (active ? ' active' : ''),
    html: `<span class="cat-${e.cat}"></span>` + (e.when === todayISO() ? '<i class="pulse"></i>' : ''),
    iconSize: [30, 30], iconAnchor: [15, 28]
  });

  /* ========= Données affichées ========= */
  const byWhen = (a, b) => (a.when + (a.time || '99')).localeCompare(b.when + (b.time || '99'));
  const byRaw = (a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99'));

  function visible(ignoreDay = false) {
    const q = filter.q.toLowerCase(), t = todayISO();
    return events.filter(e => e.status === 'approved').map(withWhen)
      .filter(e => e.when >= t)
      .filter(e => !filter.cats.size || filter.cats.has(e.cat))
      .filter(e => !filter.price || e.price === filter.price)
      .filter(e => !q || (e.title + ' ' + e.place + ' ' + e.org + ' ' + e.desc).toLowerCase().includes(q))
      .filter(e => ignoreDay || !filter.day || e.when === filter.day)
      .sort(byWhen);
  }

  function walkInfo(e) {
    const m = utils.distance(config.CENTER, [e.lat, e.lng]);
    if (m < 60) return { text: 'Au cœur du centre-ville', short: '' };
    const min = Math.max(1, Math.round(m / config.WALK_M_PER_MIN));
    return min <= 40
      ? { text: `≈ ${min} min à pied du centre-ville`, short: min >= 3 ? `${min} min à pied` : '' }
      : { text: `≈ ${(m / 1000).toFixed(1).replace('.', ',')} km du centre-ville`, short: `${(m / 1000).toFixed(1).replace('.', ',')} km` };
  }

  const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'lien'; } };
  const priceTag = e => e.price === 'free' ? '<span class="free-tag">Gratuit</span>' : e.price === 'paid' ? '<span class="free-tag paid">Payant</span>' : '';
  const recurText = e => `Tous les ${fmtDate(e.date, { weekday: 'long' })}s`;

  /* ========= Rendu ========= */
  function renderChips() {
    $('#chips').innerHTML = Object.entries(cats).map(([k, c]) =>
      `<button type="button" class="chip cat-${k}" data-cat="${k}" aria-pressed="${filter.cats.has(k)}"><i></i>${esc(c.label)}</button>`).join('')
      + '<span class="sep" aria-hidden="true"></span>'
      + `<button type="button" class="chip tog" data-price="free" aria-pressed="${filter.price === 'free'}">Gratuit</button>`
      + `<button type="button" class="chip tog" data-price="paid" aria-pressed="${filter.price === 'paid'}">Payant</button>`;
    $('#fCat').innerHTML = Object.entries(cats).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('');
  }

  function renderStrip() {
    const base = visible(true), t = todayISO();
    $('#strip').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(i), n = base.filter(e => e.when === day).length;
      const wd = i === 0 ? 'auj.' : fmtDate(day, { weekday: 'short' }).replace('.', '');
      return `<button type="button" class="day${day === t ? ' today' : ''}" data-day="${day}" aria-pressed="${filter.day === day}" aria-label="${esc(fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' }))} : ${n} sortie${n > 1 ? 's' : ''}">
        <span>${esc(wd)}</span><b>${esc(fmtDate(day, { day: 'numeric' }))}</b><i class="dots">${'<u></u>'.repeat(Math.min(n, 3))}</i></button>`;
    }).join('');
  }

  function renderList() {
    const list = visible();
    const n = list.length;
    $('#count').textContent = (filter.day ? fmtDate(filter.day, { weekday: 'long', day: 'numeric', month: 'long' }) + ' · ' : '')
      + `${n} sortie${n > 1 ? 's' : ''}`;
    $('#list').innerHTML = n ? list.map(e =>
      `<button type="button" class="evt cat-${e.cat}" data-id="${esc(e.id)}" aria-current="${e.id === selectedId}">
        <div class="date-badge"><b>${esc(fmtDate(e.when, { day: 'numeric' }))}</b><span>${esc(fmtDate(e.when, { month: 'short' }))}</span></div>
        <div class="evt-body"><h3>${esc(e.title)}${priceTag(e)}</h3>
        <p>${e.time ? esc(e.time) + ' · ' : ''}${esc(e.place)}${e.recur ? ' · chaque semaine' : ''}</p></div></button>`).join('')
      : '<div class="empty">Aucun événement ne correspond.<br>Pourquoi pas en proposer un ?</div>';
  }

  function renderMarkers() {
    layer.clearLayers();
    visible().forEach(e => {
      L.marker([e.lat, e.lng], { icon: pinIcon(e, e.id === selectedId), title: e.title, keyboard: true })
        .on('click', () => select(e.id, false)).addTo(layer);
    });
  }

  function renderWalk(e) {
    walkLayer.clearLayers();
    if (!e) return;
    const w = walkInfo(e);
    if (!w.short) return;
    L.circleMarker(config.CENTER, { radius: 5, color: '#fff', weight: 2, fillColor: '#2f4a3a', fillOpacity: 1, interactive: false })
      .bindTooltip('Centre-ville', { permanent: true, direction: 'bottom', offset: [0, 6], className: 'centre-tip' }).addTo(walkLayer);
    L.polyline([config.CENTER, [e.lat, e.lng]], { color: '#c0623a', weight: 3, dashArray: '2 8', lineCap: 'round', interactive: false })
      .bindTooltip(w.short, { permanent: true, direction: 'center', className: 'walk-tip' }).addTo(walkLayer);
  }

  function renderCard() {
    const raw = events.find(x => x.id === selectedId && x.status === 'approved');
    const card = $('#card');
    document.body.classList.toggle('has-card', !!raw);
    renderWalk(raw && withWhen(raw));
    if (!raw) { card.innerHTML = ''; return; }
    const e = withWhen(raw), c = cats[e.cat], w = walkInfo(e);
    card.className = `float card cat-${e.cat}`;
    card.innerHTML = `<div class="card-band"></div><div class="card-inner">
      <button class="btn small icon close" type="button" data-act="close" aria-label="Fermer la fiche">✕</button>
      <div class="tag-row"><span class="tag"><i></i>${esc(c.label)}</span>${priceTag(e)}</div>
      <h2>${esc(e.title)}</h2>
      <div class="meta">
        <span>${ico.cal}<span>${esc(fmtDate(e.when, { weekday: 'long', day: 'numeric', month: 'long' }))}${e.time ? ' · ' + esc(e.time) : ''}</span></span>
        ${e.recur ? `<span>${ico.repeat}<span>${esc(recurText(e))}</span></span>` : ''}
        <span>${ico.pin}<span>${esc(e.place)}</span></span>
        <span>${ico.walk}<span>${esc(w.text)}</span></span>
        ${e.org ? `<span>${ico.user}<span>${esc(e.org)}</span></span>` : ''}
      </div>
      ${e.desc ? `<p class="desc">${esc(e.desc)}</p>` : ''}
      <div class="card-actions">
        ${e.link ? `<a class="btn small primary" target="_blank" rel="noopener noreferrer nofollow" href="${esc(e.link)}">Voir le site · ${esc(hostOf(e.link))}</a>` : ''}
        <a class="btn small${e.link ? '' : ' primary'}" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/directions?to=${e.lat.toFixed(5)}%2C${e.lng.toFixed(5)}">Itinéraire</a>
        <button class="btn small" type="button" data-act="ics">Ajouter à mon agenda</button>
        <button class="btn small" type="button" data-act="share">Partager</button>
      </div></div>`;
  }

  const render = () => { renderMarkers(); renderStrip(); renderList(); renderCard(); };

  /* Lien direct vers un événement : #evt=identifiant */
  function setHash(id) {
    try { history.replaceState(null, '', id ? '#evt=' + encodeURIComponent(id) : location.pathname + location.search); } catch { /* file:// */ }
  }

  function select(id, fly = true) {
    selectedId = id; setHash(id);
    const e = events.find(x => x.id === id);
    render();
    if (e && fly) map.flyTo([e.lat, e.lng], Math.max(map.getZoom(), 16), { duration: .6 });
  }
  const deselect = () => { selectedId = null; setHash(null); render(); };

  /* ========= Filtres, liste, fiche ========= */
  $('#chips').addEventListener('click', ev => {
    const c = ev.target.closest('[data-cat]'), t = ev.target.closest('[data-price]');
    if (c) filter.cats.has(c.dataset.cat) ? filter.cats.delete(c.dataset.cat) : filter.cats.add(c.dataset.cat);
    else if (t) filter.price = filter.price === t.dataset.price ? null : t.dataset.price;
    else return;
    renderChips(); render();
  });
  $('#strip').addEventListener('click', ev => {
    const b = ev.target.closest('[data-day]'); if (!b) return;
    filter.day = filter.day === b.dataset.day ? null : b.dataset.day;
    render();
  });
  $('#search').addEventListener('input', ev => { filter.q = ev.target.value.trim().slice(0, 60); render(); });
  $('#list').addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b) select(b.dataset.id); });

  $('#card').addEventListener('click', ev => {
    const a = ev.target.closest('[data-act]'); if (!a) return;
    const raw = events.find(x => x.id === selectedId);
    if (a.dataset.act === 'close') return deselect();
    if (!raw) return;
    if (a.dataset.act === 'ics') { ics.download(withWhen(raw)); toast('Fichier d’agenda téléchargé : ouvre-le pour l’ajouter.'); }
    if (a.dataset.act === 'share') {
      const url = location.origin + location.pathname + '#evt=' + encodeURIComponent(raw.id);
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
        .then(() => toast('Lien copié.')).catch(() => toast(url));
    }
  });

  $('#btnSurprise').addEventListener('click', () => {
    const pool = visible().filter(e => e.id !== selectedId);
    if (!pool.length) return toast('Rien à te proposer avec ces filtres.');
    select(pool[Math.floor(Math.random() * pool.length)].id);
  });

  /* ========= Tiroir mobile : 3 positions (réduit / moitié / plein) ========= */
  const mq = matchMedia('(max-width:760px)');
  const panel = $('#panel'), sheetTop = $('#sheetTop');
  const root = document.documentElement;
  let snaps = [0, 0, 0], snapIdx = 1, drag = null;

  function computeSnaps() {
    const min = sheetTop.offsetHeight + 2, max = Math.round(innerHeight - 86);
    const mid = Math.round(Math.min(Math.max(innerHeight * 0.46, min + 120), max - 60));
    return [min, mid, max];
  }
  function setHeight(h) { panel.style.height = h + 'px'; root.style.setProperty('--sheet-h', h + 'px'); }
  function snapTo(i) { snaps = computeSnaps(); snapIdx = i; panel.classList.remove('dragging'); setHeight(snaps[i]); }
  function layoutSheet() {
    if (mq.matches) snapTo(snapIdx);
    else { panel.style.height = ''; root.style.removeProperty('--sheet-h'); }
  }
  const nearest = h => snaps.reduce((b, v, i) => Math.abs(v - h) < Math.abs(snaps[b] - h) ? i : b, 0);

  sheetTop.addEventListener('pointerdown', ev => {
    if (!mq.matches || ev.target.closest('button')) return;
    snaps = computeSnaps();
    drag = { y: ev.clientY, h: panel.offsetHeight, t: performance.now(), moved: false };
    sheetTop.setPointerCapture(ev.pointerId);
    panel.classList.add('dragging');
  });
  sheetTop.addEventListener('pointermove', ev => {
    if (!drag) return;
    const dy = drag.y - ev.clientY;
    if (Math.abs(dy) > 4) drag.moved = true;
    setHeight(Math.min(snaps[2], Math.max(snaps[0], drag.h + dy)));
  });
  function endDrag(ev) {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.moved) return snapTo(snapIdx === 2 ? 1 : 2);                    // simple tap : ouvre / referme
    const v = (d.y - ev.clientY) / Math.max(1, performance.now() - d.t);    // px/ms, > 0 = vers le haut
    const start = nearest(d.h);
    snapTo(Math.abs(v) > 0.5 ? Math.min(2, Math.max(0, start + (v > 0 ? 1 : -1))) : nearest(panel.offsetHeight));
  }
  sheetTop.addEventListener('pointerup', endDrag);
  sheetTop.addEventListener('pointercancel', endDrag);
  addEventListener('resize', layoutSheet);
  mq.addEventListener('change', layoutSheet);

  /* ========= Choix d'un point sur la carte ========= */
  map.on('click', e => {
    if (picking) { pickedLatLng = e.latlng; endPick(); return; }
    if (selectedId) deselect();
  });

  function showPicked() {
    if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; }
    if (pickedLatLng) {
      pickMarker = L.circleMarker(pickedLatLng, { radius: 9, color: '#fff', weight: 3, fillColor: '#c0623a', fillOpacity: 1, className: 'picked' }).addTo(map);
      $('#pickInfo').textContent = 'Point choisi ✓';
    } else $('#pickInfo').textContent = 'Par défaut : centre-ville';
  }
  function startPick() { picking = true; document.body.classList.add('picking'); $('#dlgForm').close(); }
  function endPick() { picking = false; document.body.classList.remove('picking'); showPicked(); $('#dlgForm').showModal(); }
  $('#pickBtn').addEventListener('click', startPick);
  $('#cancelPick').addEventListener('click', endPick);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && picking) endPick(); });

  /* ========= Proposer un événement ========= */
  $('#btnAdd').addEventListener('click', () => {
    $('#form').reset(); pickedLatLng = null; showPicked(); $('#formErr').textContent = '';
    $('#fDate').min = todayISO(); $('#fDate').value = addDays(7);
    $('#formLead').textContent = auth.isAdmin() ? 'Connecté en modération : publication immédiate.' : 'Il sera publié après validation par la modération.';
    openedAt = Date.now(); $('#dlgForm').showModal(); $('#fTitle').focus();
  });

  $('#form').addEventListener('submit', ev => {
    ev.preventDefault();
    const fd = new FormData(ev.target), err = $('#formErr');
    err.textContent = '';
    if (fd.get('website')) return;                                          // piège anti-robots
    if (Date.now() - openedAt < 3000) { err.textContent = 'Un instant… réessaie dans quelques secondes.'; return; }
    const last = Number(utils.safeGet(localStorage, 'pith_last_post') || 0);
    if (!auth.isAdmin() && Date.now() - last < config.POST_GAP_MS) { err.textContent = 'Merci de patienter un peu avant un nouvel envoi.'; return; }

    const ll = pickedLatLng || { lat: config.CENTER[0], lng: config.CENTER[1] };
    const e = store.clean({
      id: utils.uid(), title: fd.get('title'), cat: fd.get('cat'), date: fd.get('date'), time: fd.get('time') || '',
      place: fd.get('place'), org: fd.get('org') || '', link: fd.get('link') || '', price: fd.get('price') || '', recur: fd.get('recur') === 'on' ? 'weekly' : '',
      desc: fd.get('desc'), lat: ll.lat, lng: ll.lng, status: auth.isAdmin() ? 'approved' : 'pending'
    });
    if (!e || e.title.length < 3) { err.textContent = 'Renseigne au moins un titre (3 caractères) et une date.'; return; }
    if (!e.place) { err.textContent = 'Indique le lieu.'; return; }
    if (!e.price) { err.textContent = 'Indique si l\u2019événement est gratuit ou payant.'; return; }
    if (fd.get('link') && !e.link) { err.textContent = 'Le lien doit commencer par https:// (ex. https://monsite.fr).'; return; }
    if (e.date < todayISO()) { err.textContent = 'La date doit être aujourd’hui ou plus tard.'; return; }

    events.push(e); persist(); utils.safeSet(localStorage, 'pith_last_post', String(Date.now()));
    $('#dlgForm').close(); render();
    toast(e.status === 'approved' ? 'Événement publié.' : 'Merci ! Ton événement sera visible après validation.');
    if (e.status === 'approved') select(e.id);
  });

  /* ========= Modération ========= */
  $('#btnAdmin').addEventListener('click', () => {
    if (auth.isAdmin()) return openAdmin();
    $('#loginErr').textContent = ''; $('#lPass').value = ''; $('#dlgLogin').showModal(); $('#lPass').focus();
  });

  $('#loginForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const res = await auth.login($('#lPass').value);
    $('#lPass').value = '';
    if (res.ok) { $('#dlgLogin').close(); openAdmin(); } else $('#loginErr').textContent = res.message;
  });

  function adminRow(e, pending) {
    return `<div class="admin-item"><div><b>${esc(e.title)}</b><span>${esc(fmtDate(e.date, { day: 'numeric', month: 'short', year: 'numeric' }))}${e.recur ? ' · chaque semaine' : ''} · ${esc(e.place)}</span></div>
      <div class="btns">${pending ? `<button class="btn small primary" type="button" data-ok="${esc(e.id)}">Valider</button>` : ''}
      <button class="btn small danger" type="button" data-del="${esc(e.id)}">${pending ? 'Refuser' : 'Supprimer'}</button></div></div>`;
  }
  function renderAdmin() {
    const p = events.filter(e => e.status === 'pending').sort(byRaw), l = events.filter(e => e.status === 'approved').sort(byRaw);
    $('#adminPending').innerHTML = p.length ? p.map(e => adminRow(e, true)).join('') : '<span class="hint">Rien à valider.</span>';
    $('#adminLive').innerHTML = l.length ? l.map(e => adminRow(e, false)).join('') : '<span class="hint">Aucun événement publié.</span>';
  }
  function openAdmin() { renderAdmin(); if (!$('#dlgAdmin').open) $('#dlgAdmin').showModal(); }

  $('#dlgAdmin').addEventListener('click', ev => {
    const ok = ev.target.closest('[data-ok]'), del = ev.target.closest('[data-del]');
    if (!ok && !del) return;
    if (!auth.isAdmin()) { $('#dlgAdmin').close(); return toast('Session expirée.'); }
    if (ok) { const e = events.find(x => x.id === ok.dataset.ok); if (e) e.status = 'approved'; }
    else { events = events.filter(x => x.id !== del.dataset.del); if (selectedId === del.dataset.del) { selectedId = null; setHash(null); } }
    persist(); renderAdmin(); render();
  });
  $('#btnLogout').addEventListener('click', () => { auth.logout(); $('#dlgAdmin').close(); toast('Déconnecté.'); });

  /* ========= Divers ========= */
  document.querySelectorAll('dialog').forEach(d => {
    d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('[data-close]')) d.close(); });
  });
  addEventListener('storage', ev => { if (ev.key === config.STORE_KEY) { events = store.load(); render(); } });

  function openFromHash() {
    const m = /^#evt=(.+)$/.exec(location.hash);
    if (!m) return;
    let id; try { id = decodeURIComponent(m[1]); } catch { return; }
    if (events.some(e => e.id === id && e.status === 'approved')) select(id);
  }
  addEventListener('hashchange', openFromHash);

  renderChips(); render(); layoutSheet(); openFromHash();
})();
