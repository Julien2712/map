'use strict';
/* Interface : carte, liste, fiche, votes, doublons, comptes et administration.
   Règle d'or : tout texte venant d'un utilisateur passe par esc() avant d'entrer dans le HTML. */
(() => {
  const { config, domains, tabs, criteria, severities, sevOf, catOf, tone, tabOf, iconOf, icons, PROJECTS, geo, docs, output, utils, model, api } = Pith;
  const { $, esc, toast, isUuid, ago } = utils;

  let reports = [], myIds = new Set(), myVotes = new Map(), myFlags = new Set(), user = { id: '', anonymous: true, email: null, role: null, member: false, sensitive: false, rights: {} };
  let selectedId = null, picking = false, pickedLatLng = null, pickMarker = null, pickedAddress = null, geoKey = '', autoPlace = '', editingId = null, pending = null, busy = false;
  const MAX_PHOTOS = 4;
  let newPhotos = [], keptPhotos = [], photoBusy = false;          // photos à envoyer / déjà en ligne (modification)
  const filter = { tabs: new Set(), cats: new Set(), sev: null, mine: false, q: '', sort: 'prio', date: '', from: '', to: '' };   // tabs et date : sur l'accueil seulement
  /* Administration : section ouverte, filtres de « Fiches », nombre de lignes affichées par liste, fiche dépliée, position au retour */
  const ADM_STEP = { flag: 10, all: 30, users: 20, access: 30 };
  let admSec = 'todo', admSort = 'recent', admQ = '', admState = '', admUserQ = '', admMax = { ...ADM_STEP }, admOpen = '', admBack = null, admUsers = [];
  const isAdmin = () => user.role === 'admin';
  let tab = 'accueil', sub = '';                                         // onglet affiché ; dans « Projets » : un type de projet, ou tous ('')
  let pickedGeom = null, drawing = false, shaping = null, formDomain = 'voirie';
  let picks = [], pickedIcon = null, pickedSketch = [], picking2 = null;  // formulaire : repères en plus, icône choisie, esquisse, sauvegarde pendant l'ajout de repères
  const sheets = new Map();                                              // critères, documents et commentaires des fiches déjà ouvertes
  const drafts = new Map();                                              // commentaires commencés mais pas envoyés
  /* Droits (vérifiés aussi par la base) : 0 rien, 1 lecture, 2 modification */
  const lvl = d => isAdmin() ? 2 : Number(user.rights[domains[d].right]) || 0;
  const tabLvl = t => t === 'accueil' ? 1 : lvl(tabs[t].domains[0]);
  const canEdit = r => lvl(r.domain) === 2;
  const canDelete = r => isAdmin() || (canEdit(r) && myIds.has(r.id));
  const isProj = d => PROJECTS.includes(d), votes = d => !!domains[d].votes;
  const curDomain = () => tab === 'projets' ? sub || 'projet_muni' : tab;
  /* L'accueil n'est pas une rubrique : il montre les fiches de tous les onglets */
  const HOME = { one: 'fiche', many: 'fiches', add: 'Ajouter une fiche', sevLabel: 'Urgence', done: 'Réglé', cats: {} };
  const dom = () => tab === 'accueil' ? HOME : domains[curDomain()];
  const inTab = r => tabs[tab].domains.includes(r.domain) && (tab !== 'projets' || !sub || r.domain === sub);
  const toneOf = r => tab === 'accueil' ? tabs[tabOf(r.domain)].tone : tone(r.domain, r.category);   // sur l'accueil, la couleur dit l'onglet
  const catClass = r => 'cat-' + toneOf(r);
  const kind = r => (tab === 'accueil' || isProj(r.domain) ? domains[r.domain].long + ' · ' : '') + catOf(r).label;
  const plural = (n, w) => `${n} ${w}${n > 1 && !/[sx]$/.test(w) ? 's' : ''}`;
  const nb = (n, d) => `${n} ${n > 1 ? d.many : d.one}`;

  /* ========= Icônes (SVG simples) ========= */
  const svg = (d, extra = '') => `<svg class="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;
  const thumb = '<path d="M6.500 9v8H4a1 1 0 01-1-1v-6a1 1 0 011-1zm0 0l3-6a1.800 1.800 0 012 2.300L10.800 8H16a1.500 1.500 0 011.500 1.800l-1 5.500A2 2 0 0114.500 17H6.500"/>';
  const ico = {
    cal: svg('<rect x="3" y="4.500" width="14" height="12" rx="2"/><path d="M3 8.500h14M7 3v3M13 3v3"/>'),
    pin: svg('<path d="M10 17.500s-5.500-5-5.500-9a5.500 5.500 0 0111 0c0 4-5.500 9-5.500 9z"/><circle cx="10" cy="8.500" r="2"/>'),
    shape: svg('<path d="M4 6.500l7-2.500 5.500 5L13 16H5z"/>'),
    file: svg('<path d="M5 2.500h6.500L16 7v9.500a1 1 0 01-1 1H5a1 1 0 01-1-1v-13a1 1 0 011-1z"/><path d="M11.500 2.500V7H16"/>'),
    link: svg('<path d="M8.500 11.500a3 3 0 004.500.300l2.500-2.500a3 3 0 00-4.300-4.300l-1.200 1.200M11.500 8.500a3 3 0 00-4.500-.300l-2.500 2.500a3 3 0 004.300 4.300l1.200-1.200"/>'),
    up: svg(thumb),
    down: svg(`<g transform="rotate(180 10 10)">${thumb}</g>`)
  };
  const glyph = k => icons[k] && icons[k].d ? svg(icons[k].d) : ico.pin;

  /* ========= Carte ========= */
  const map = L.map('map', {
    center: config.CENTER, zoom: 15, minZoom: 12, maxZoom: 22,
    maxBounds: config.BOUNDS.pad(0.2), maxBoundsViscosity: 0.9, zoomControl: false, attributionControl: false
  });
  L.control.attribution({ prefix: false, position: 'bottomright' }).addTo(map);
  const tools = Pith.mapTools(map);                                      // fonds de carte, cadastre, zoom, mesures, dessin
  const sketcher = Pith.sketcher(map);                                   // esquisses à main levée
  const layer = L.layerGroup().addTo(map);
  const meLayer = L.layerGroup().addTo(map);

  /* Repère : la goutte classique, ou une pastille avec le dessin choisi */
  const pinIcon = (r, active, k) => {
    const drop = k === 'goutte', c = catClass(r);
    return L.divIcon({
      className: `pin ${c}${drop ? '' : ' badge'}${active ? ' active' : ''}${r.status === 'resolved' ? ' resolved' : ''}`,
      html: `<span class="${c}">${drop ? '' : svg(icons[k].d)}</span>` + (r.severity === 3 && r.status === 'open' && !domains[r.domain].noStatus ? '<i class="pulse"></i>' : ''),
      iconSize: drop ? [30, 30] : [34, 40], iconAnchor: drop ? [15, 28] : [17, 39]
    });
  };
  /* Tous les repères d'une fiche : le principal, puis les autres */
  const spots = r => [{ at: [r.lat, r.lng], i: iconOf(r) }, ...r.points.map(p => ({ at: p.p, i: p.i || iconOf(r) }))];
  const extent = r => [...spots(r).map(x => x.at), ...(r.geom ? geo.points(r.geom) : []), ...Pith.sketch.points(r.sketch)];

  /* ========= Données affichées ========= */
  const byPriority = (a, b) => (b.severity - a.severity) || ((b.up - b.down) - (a.up - a.down)) || b.createdAt.localeCompare(a.createdAt);

  /* Tris disponibles (liste et administration). Chaque tri départage les égalités par priorité puis par date. */
  const net = r => r.up - r.down;
  const newest = (a, b) => b.createdAt.localeCompare(a.createdAt);
  const SORT_LABELS = {
    prio: 'Priorité', recent: 'Plus récents', oldest: 'Plus anciens',
    confirmed: 'Plus confirmés', unconfirmed: 'Moins confirmés', votes: 'Plus d’avis',
    sev: 'Plus dangereux', sevlow: 'Moins graves', photo: 'Avec photo', place: 'Lieu (A → Z)'
  };
  const SORTS = {
    prio: byPriority,
    recent: newest,
    oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
    confirmed: (a, b) => (model.confidence(b).level - model.confidence(a).level) || (net(b) - net(a)) || byPriority(a, b),
    unconfirmed: (a, b) => (model.confidence(a).level - model.confidence(b).level) || (net(a) - net(b)) || byPriority(a, b),
    votes: (a, b) => ((b.up + b.down) - (a.up + a.down)) || byPriority(a, b),
    sev: (a, b) => (b.severity - a.severity) || newest(a, b),
    sevlow: (a, b) => (a.severity - b.severity) || newest(a, b),
    photo: (a, b) => ((b.photos.length > 0) - (a.photos.length > 0)) || byPriority(a, b),
    place: (a, b) => a.place.localeCompare(b.place, 'fr', { sensitivity: 'base' }) || newest(a, b)
  };
  /* Seuls la voirie et les bâtiments ont des avis, et « dangereux » ne se dit que pour la voirie */
  const sortLabels = () => {
    const l = { ...SORT_LABELS }; if (tab === 'accueil') { l.sev = 'Plus urgents'; l.sevlow = 'Moins urgents'; } else if (tab !== 'voirie') { l.sev = 'Plus importants'; l.sevlow = 'Moins importants'; }
    if (!tabs[tab].domains.every(votes)) { delete l.confirmed; delete l.unconfirmed; delete l.votes; } return l;
  };
  function paintSorts() {
    const l = sortLabels(); if (!l[filter.sort]) filter.sort = 'prio'; if (!l[admSort]) admSort = 'recent';
    $('#sort').innerHTML = sortOptions(filter.sort); $('#admSort').innerHTML = sortOptions(admSort);
  }
  const sortOptions = sel => Object.entries(sortLabels()).map(([k, l]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');

  /* Recherche sans tenir compte des accents ni des majuscules */
  const plain = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const matches = (r, q) => plain([r.title, r.place, r.address, catOf(r).label, domains[r.domain].long, r.description, r.geom && r.geom.type === 'parcels' ? geo.info(r.geom).refs : ''].join(' ')).includes(q);
  const canSee = r => lvl(r.domain) >= 1 && (!r.hidden || isAdmin() || myIds.has(r.id));      // masqué : seulement son auteur et les admins
  /* Affichée d'office : tout sauf les fiches masquées et, en voirie, les signalements réparés */
  const shownRule = r => !r.hidden && (r.domain !== 'voirie' || r.status !== 'resolved');
  function inPeriod(r) {
    if (!filter.date) return true; const t = new Date(r.createdAt).getTime();
    if (filter.date !== 'x') return Date.now() - t < Number(filter.date) * 864e5;
    return (!filter.from || t >= new Date(filter.from + 'T00:00:00').getTime()) && (!filter.to || t <= new Date(filter.to + 'T23:59:59').getTime());
  }
  function visible(ignoreSeverity = false) {
    const q = plain(filter.q), home = tab === 'accueil';
    return reports
      .filter(inTab)
      .filter(r => shownRule(r) || (filter.mine && myIds.has(r.id)))       // « Mes fiches » montre aussi les miennes réparées ou masquées
      .filter(r => !home || ((!filter.tabs.size || filter.tabs.has(tabOf(r.domain))) && inPeriod(r)))
      .filter(r => !filter.cats.size || filter.cats.has(catKey(r)))
      .filter(r => !filter.mine || myIds.has(r.id))
      .filter(r => !q || matches(r, q))
      .filter(r => ignoreSeverity || !filter.sev || r.severity === filter.sev)
      .sort(SORTS[filter.sort] || byPriority);
  }
  /* Sur l'accueil, les projets se filtrent par type de projet (municipal, CCDP…) ; ailleurs, par type de la rubrique */
  const catKey = r => tab === 'accueil' && isProj(r.domain) ? r.domain : r.category;

  /* ========= Rendu ========= */
  const chip = (attr, k, label, c, on) => `<button type="button" class="chip cat-${c}" ${attr}="${k}" aria-pressed="${on}"><i></i>${esc(label)}</button>`;
  function renderChips() {
    const home = tab === 'accueil', one = home && filter.tabs.size === 1 ? [...filter.tabs][0] : '';
    $('#chips').innerHTML = home ? myTabs().filter(k => k !== 'accueil').map(k => chip('data-ftab', k, tabs[k].short || tabs[k].label, tabs[k].tone, filter.tabs.has(k))).join('')
      : Object.entries(dom().cats).map(([k, c]) => chip('data-cat', k, c.label, tone(curDomain(), k), filter.cats.has(k))).join('');
    $('#subChips').hidden = !one;                                          // accueil : un seul onglet choisi, on propose aussi ses types
    $('#subChips').innerHTML = !one ? '' : one === 'projets' ? PROJECTS.map(k => chip('data-cat', k, domains[k].label, tabs.projets.tone, filter.cats.has(k))).join('') : Object.entries(domains[one].cats).map(([k, c]) => chip('data-cat', k, c.label, tabs[one].tone, filter.cats.has(k))).join('');
    $('#mineSlot').innerHTML = `<button type="button" class="chip tog" data-tog="mine" aria-pressed="${filter.mine}">${tab === 'voirie' ? 'Mes signalements' : 'Mes fiches'}</button>`;
    $('#dateRow').hidden = !home; $('#period').hidden = !home || filter.date !== 'x'; $('#fltDate').value = filter.date;
    $('#btnReset').hidden = !filtered();
  }
  function renderStrip() {
    const base = visible(true), d = dom();
    $('#strip').innerHTML = Object.keys(severities).map(k => {
      const s = sevOf(tab === 'accueil' ? '' : curDomain(), k), n = base.filter(r => r.severity === Number(k)).length;
      return `<button type="button" class="day" data-sev="${k}" aria-pressed="${filter.sev === Number(k)}" aria-label="${esc(s.label)} : ${nb(n, d)}">
        <span>${esc(s.label)}</span><b>${n}</b><i class="dots">${'<u class="sev"></u>'.repeat(Number(k))}</i></button>`;
    }).join('');
  }

  const purgeIn = r => { const t = r.resolvedAt ? new Date(r.resolvedAt).getTime() : NaN; return isNaN(t) ? 24 : Math.max(1, Math.ceil((t + 864e5 - Date.now()) / 36e5)); };
  const sevTag = r => r.hidden ? '<span class="state-tag">Masquée</span>' : r.status === 'resolved'
    ? `<span class="state-tag">${esc(domains[r.domain].done)}</span>`
    : `<span class="sev-tag sev-${r.severity}">${esc(sevOf(r.domain, r.severity).label)}</span>`;
  const progWord = r => r.domain === 'voirie' ? 'Pris en charge' : 'En cours';

  /* Premier chargement : 'wait' → 'slow' (15 s sans réponse) ou 'fail' → 'ok'. Sans ça, une connexion lente ressemble à « aucun signalement ». */
  let loadState = 'wait';
  const setNet = v => { loadState = v; if (v !== 'ok') renderList(); };
  const slowTimer = setTimeout(() => { if (loadState === 'wait') setNet('slow'); }, 15000);
  const filtered = () => !!(filter.cats.size || filter.tabs.size || filter.sev || filter.mine || filter.q || filter.date);
  function clearFilters() { filter.cats.clear(); filter.tabs.clear(); filter.sev = null; filter.mine = false; filter.q = filter.date = filter.from = filter.to = ''; $('#search').value = $('#fltFrom').value = $('#fltTo').value = ''; }
  function asideText() {                                                 // seulement pour les administrateurs : eux les voient dans l'administration
    if (!isAdmin()) return ''; const l = reports.filter(r => inTab(r) && !shownRule(r)), m = l.filter(r => r.hidden).length, d = l.length - m;
    const t = [m && plural(m, 'masquée'), d && plural(d, 'réparée')].filter(Boolean);
    return t.length ? `${plural(l.length, 'fiche')} hors de la carte : ${t.join(', ')}.<br><button type="button" class="btn small" data-openadm>Voir dans l’administration</button>` : '';
  }
  function emptyText() {
    if (loadState === 'wait') return '<span class="spin" aria-hidden="true"></span>Chargement des fiches…';
    if (loadState !== 'ok') return (loadState === 'slow' ? 'Ta connexion est lente, le chargement continue…' : 'Impossible de charger les fiches.<br>Vérifie ta connexion internet.') + '<br><button type="button" class="btn small" data-retry>Réessayer</button>';
    if (filter.mine && !reports.some(r => inTab(r) && myIds.has(r.id))) return (tab === 'accueil' ? 'Tu n’as pas encore ajouté de fiche.' : 'Rien de toi dans cet onglet.') + '<br><button type="button" class="btn small" data-allrep>Voir toutes les fiches</button>';
    if (filtered()) {
      const n = reports.filter(r => inTab(r) && shownRule(r)).length;
      return (filter.q ? `Rien ne correspond à « ${esc(filter.q)} ».` : 'Rien ne correspond à ces filtres.') + (n ? `<br>${plural(n, 'fiche')} ${n > 1 ? 'sont cachées' : 'est cachée'} par ${filter.q ? 'la recherche' : 'les filtres'}.<br><button type="button" class="btn small" data-allrep>Tout afficher</button>` : '');
    }
    if (tab === 'accueil' && myTabs().length < 2) return 'Ton compte est bien actif, mais aucun onglet ne t’est encore ouvert.<br>Demande à un administrateur.';
    const aside = asideText(); if (aside) return aside;
    return (tab === 'accueil' ? 'Aucune fiche pour le moment.' : tab === 'voirie' ? 'Aucun signalement ouvert.' : `Aucun${tab === 'orient' ? 'e' : ''} ${dom().one} pour le moment.`) + (canAdd() ? '<br>Ajoute le premier avec le bouton ＋ en haut.'.replace('le premier', tab === 'accueil' || tab === 'orient' ? 'la première' : 'le premier') : '');
  }
  function renderList() {
    const list = visible(), n = list.length;
    $('#count').textContent = loadState !== 'ok' && !n ? (loadState === 'fail' ? 'Connexion impossible' : 'Chargement…') : nb(n, dom()) + (tab !== 'voirie' || filter.mine ? '' : ' ouvert' + (n > 1 ? 's' : ''));
    if (loadState === 'ok' && filtered()) { const all = reports.filter(r => inTab(r) && shownRule(r)).length; if (all > n) $('#count').textContent += ` sur ${all}`; }
    $('#btnList').disabled = !n;
    $('#list').innerHTML = n ? list.map(r =>
      `<button type="button" class="evt ${catClass(r)}${r.status === 'resolved' ? ' resolved' : ''}" data-id="${esc(r.id)}" aria-current="${r.id === selectedId}">
        <div class="date-badge">${tab === 'accueil' ? glyph(iconOf(r)) : !votes(r.domain) ? `<b>${new Date(r.createdAt).getDate()}</b><span>${esc(new Date(r.createdAt).toLocaleDateString('fr-FR', { month: 'short' }))}</span>` : `<b>${r.up}</b><span>avis</span>`}</div>
        <div class="evt-body"><h3>${esc(r.title)}${sevTag(r)}</h3><p>${r.status === 'progress' ? `<b class="prog">${progWord(r)}</b> · ` : ''}${tab === 'accueil' ? `<b class="in-tab">${esc(isProj(r.domain) ? domains[r.domain].long : tabs[tabOf(r.domain)].short || tabs[tabOf(r.domain)].label)}</b> · ` : ''}${esc(r.place)} · ${esc(ago(r.createdAt))}</p></div></button>`).join('')
      : `<div class="empty">${emptyText()}</div>`;
  }

  /* Regroupement des pastilles proches quand on est dézoomé (grille de 46 px) ; la fiche ouverte reste toujours visible. */
  const clusterIcon = (n, sev) => L.divIcon({ className: `cluster sev-${sev}`, html: `<span>${n}</span>`, iconSize: [40, 40], iconAnchor: [20, 20] });
  function renderMarkers() {
    layer.clearLayers();
    const hit = (r, e) => { if (tools.busy()) return; if (picking) return pickAt(e.latlng); select(r.id, false); };
    const list = visible(), z = map.getZoom(), cells = new Map(), single = [], all = tools.allShapes();
    const open = reports.find(r => r.id === selectedId && canSee(r)); if (open && !list.includes(open)) list.push(open);   // fiche ouverte : son repère est toujours sur la carte
    list.forEach(r => spots(r).forEach(x => {
      const s = { r, ...x }; if (z >= 17 || r.id === selectedId) return single.push(s);
      const p = map.project(x.at, z), k = Math.floor(p.x / 46) + ':' + Math.floor(p.y / 46);
      (cells.get(k) || cells.set(k, []).get(k)).push(s);
    }));
    cells.forEach(g => g.length === 1 ? single.push(g[0]) : addCluster(g));
    /* Une zone, une ligne ou une esquisse est réduite à son repère ; elle apparaît quand on sélectionne la fiche (ou avec « Tous les tracés ») */
    list.filter(r => r.id !== shaping && (r.id === selectedId || all)).forEach(r => {
      const on = r.id === selectedId, go = e => { L.DomEvent.stopPropagation(e); hit(r, e); };
      if (r.geom) {
        const pts = geo.latlngs(r.geom), look = `shape ${catClass(r)}${on ? ' active' : ''}${r.status === 'resolved' ? ' resolved' : ''}`, make = r.geom.type === 'line' ? L.polyline : L.polygon;
        if (r.geom.type === 'line') L.polyline(pts, { className: 'shape-hit', weight: 22 }).on('click', go).addTo(layer);   // zone de clic plus large que le trait
        make(pts, { className: look, weight: on ? 6 : 4 }).on('click', go).bindTooltip(document.createTextNode(r.title), { sticky: true, className: 'shape-tip' }).addTo(layer);
      }
      if (r.sketch.length) Pith.sketch.layer(map, r.sketch, e => hit(r, e)).addTo(layer);
      if (on) r.points.forEach(p => L.polyline([[r.lat, r.lng], p.p], { className: 'tie ' + catClass(r), weight: 2, dashArray: '3 7', interactive: false }).addTo(layer));   // relie les repères d'une même fiche
    });
    single.forEach(({ r, at, i }) => L.marker(at, { icon: pinIcon(r, r.id === selectedId, i), title: r.title, keyboard: true, zIndexOffset: r.id === selectedId ? 1000 : 0 }).on('click', e => hit(r, e)).addTo(layer));
  }
  function addCluster(g) {
    const lat = g.reduce((a, x) => a + x.at[0], 0) / g.length, lng = g.reduce((a, x) => a + x.at[1], 0) / g.length, ids = new Set(g.map(x => x.r.id));
    if (ids.size === 1) { const x = g[0]; return L.marker(x.at, { icon: pinIcon(x.r, false, x.i), title: x.r.title, keyboard: true }).on('click', e => { if (tools.busy()) return; if (picking) return pickAt(e.latlng); select(x.r.id, false); }).addTo(layer); }   // plusieurs repères de la même fiche : un seul dessin
    const sev = Math.max(...g.map(x => x.r.status !== 'resolved' ? x.r.severity : 1));
    L.marker([lat, lng], { icon: clusterIcon(ids.size, sev), title: plural(ids.size, 'fiche'), keyboard: true })
      .on('click', () => {
        if (tools.busy()) return;
        if (picking) return pickAt(L.latLng(lat, lng));
        const b = L.latLngBounds(g.map(x => x.at));
        b.getNorthEast().equals(b.getSouthWest()) ? map.flyTo([lat, lng], Math.min(map.getMaxZoom(), map.getZoom() + 2)) : map.flyToBounds(b, { maxZoom: 18, padding: [70, 70], duration: .5 });
      }).addTo(layer);
  }
  document.addEventListener('pith:shapes', renderMarkers);
  map.on('zoomend', renderMarkers);

  /* Galerie : jusqu'à 4 photos, chacune cliquable pour l'agrandir. */
  const gallery = r => !r.photos.length ? '' : `<div class="gallery n${r.photos.length}">${r.photos.map((p, i) => `<div class="photo-wrap"><img class="photo" src="${esc(p.url)}" alt="Photo ${i + 1} sur ${r.photos.length} de la fiche" loading="lazy" referrerpolicy="no-referrer"></div>`).join('')}</div>`;
  /* Statuts : ouvert → pris en charge → réparé (droit de modification, vérifié par la base). */
  const STATUS_OF = { resolve: 'resolved', progress: 'progress', reopen: 'open' };
  const statusBtn = (r, attr, extra = '') => r.status === 'progress'
    ? `<button class="btn small" type="button" ${attr}="reopen"${extra}>${isProj(r.domain) ? 'Remettre à venir' : 'Remettre ouvert'}</button>`
    : `<button class="btn small" type="button" ${attr}="progress"${extra}>${r.domain === 'voirie' ? 'Prendre en charge' : 'Marquer en cours'}</button>`;
  /* Critères de la fiche (administratif, technique…). Les groupes « secret » n'arrivent de la base que pour les personnes autorisées. */
  const LOCK = svg('<rect x="4" y="9" width="12" height="8" rx="2"/><path d="M6.500 9V6.500a3.500 3.500 0 017 0V9"/>');
  const secretTag = '<span class="secret" title="Visible seulement par les administrateurs et les personnes autorisées">' + LOCK + 'Sensible</span>';
  function critHtml(r) {
    const s = sheets.get(r.id), groups = criteria[r.domain]; if (!groups || !s) return '';
    if (s.failed) return '<p class="hint">Les critères n’ont pas pu être chargés. <button type="button" class="linkbtn" data-act="reload">Réessayer</button></p>';
    const parts = groups.map(g => {
      const f = g.fields.filter(x => s.details && s.details[x.k] !== undefined);
      return f.length ? `<section class="crit"><h3>${esc(g.title)}${g.secret ? secretTag : ''}</h3><dl>${f.map(x => `<div${x.type === 'area' ? ' class="wide"' : ''}><dt>${esc(x.label)}</dt><dd>${x.type === 'multi' ? `<ul>${s.details[x.k].map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : esc(model.show(x, s.details[x.k]))}</dd></div>`).join('')}</dl></section>` : '';
    }).join('');
    return parts || (canEdit(r) ? '<button class="btn small fill" type="button" data-act="edit">Compléter la fiche</button>' : '');
  }
  /* Documents joints */
  function docsHtml(r) {
    const s = sheets.get(r.id), edit = canEdit(r), sens = user.sensitive; if (!s || s.failed || (!s.docs.length && !edit)) return '';
    return `<section class="docs"><h3>Documents${s.docs.length ? ` <span>${s.docs.length}</span>` : ''}</h3>
      ${s.docs.map(d => `<div class="doc"><button type="button" class="doc-open" data-doc="${esc(d.id)}" title="Voir le document"><i class="ext x-${esc(d.ext.slice(0, 3))}">${esc(d.ext)}</i><span><b>${esc(d.name)}</b><small>${esc(docs.fmtSize(d.size))}${d.isPublic ? '' : ' · sensible'}</small></span></button>${edit ? `${sens ? `<button type="button" class="doc-b${d.isPublic ? '' : ' on'}" data-docpub="${esc(d.id)}" aria-pressed="${!d.isPublic}" title="${d.isPublic ? 'Visible par tous ceux qui ont accès à cet onglet. Toucher pour le réserver aux personnes autorisées' : 'Document sensible. Toucher pour l’ouvrir à tous ceux qui ont accès à cet onglet'}" aria-label="Document sensible">${LOCK}</button>` : ''}<button type="button" class="doc-b" data-docdel="${esc(d.id)}" title="Retirer" aria-label="Retirer « ${esc(d.name)} »">×</button>` : ''}</div>`).join('')}
      ${edit ? `<label class="doc-add">${s.sending ? 'Envoi en cours…' : '＋ Ajouter des documents'}<input type="file" id="docFile" accept=".pdf,.docx,.xlsx,.pptx,.doc,.xls,.ppt" multiple${s.sending ? ' disabled' : ''}></label><p class="hint">PDF, Word, Excel ou PowerPoint, 20 Mo maximum.${sens ? (secretDocs(r.domain) ? ' Ajouté comme document sensible : touche le cadenas pour l’ouvrir à tout l’onglet.' : ' Touche le cadenas pour réserver un document aux personnes autorisées.') : ''}</p>` : ''}</section>`;
  }
  const secretDocs = d => user.sensitive && (criteria[d] || []).some(g => g.secret);   // ces rubriques portent sur des biens privés : un document y est sensible par défaut
  /* Commentaires : une discussion par fiche, signée et datée par la base */
  function commentsHtml(r) {
    const s = sheets.get(r.id), edit = canEdit(r); if (!s || s.failed) return ''; const l = s.comments || [];
    if (!l.length && !edit) return '';
    return `<section class="comments"><h3>Commentaires${l.length ? ` <span>${l.length}</span>` : ''}</h3>
      ${l.length ? `<div class="cm-list">${l.map(c => `<div class="cm${c.author === user.id ? ' me' : ''}"><p><b>${esc(c.name)}</b><small>${esc(ago(c.at))}</small>${isAdmin() || c.author === user.id ? `<button type="button" class="cm-x" data-cdel="${esc(c.id)}" title="Supprimer" aria-label="Supprimer ce commentaire">×</button>` : ''}</p><div>${esc(c.body)}</div></div>`).join('')}</div>` : ''}
      ${edit ? `<form class="cm-form" id="cmForm"><textarea id="cmText" maxlength="1000" rows="2" placeholder="Écrire un commentaire…" aria-label="Ton commentaire">${esc(drafts.get(r.id) || '')}</textarea><button class="btn small primary" type="submit">Envoyer</button></form>` : ''}</section>`;
  }
  /* Lien entre un signalement et un projet en cours */
  function linkHtml(r) {
    const row = (x, t) => `<button type="button" class="tie-row" data-goto="${esc(x.id)}">${ico.link}<span><small>${esc(t)}</small><b>${esc(x.title)}</b></span></button>`;
    if (isProj(r.domain)) { const l = reports.filter(x => x.project === r.id && canSee(x)); return l.length ? `<section class="ties"><h3>Signalements liés <span>${l.length}</span></h3>${l.map(x => row(x, output.status(x) + ' · ' + x.place)).join('')}</section>` : ''; }
    const p = r.project && reports.find(x => x.id === r.project && canSee(x)); return p ? `<section class="ties">${row(p, domains[p.domain].long + ' lié')}</section>` : '';
  }
  async function loadSheet(id, force) {
    if (sheets.has(id) && !force && !sheets.get(id).failed) return sheets.get(id);
    const r = reports.find(x => x.id === id), [all, cm] = await Promise.all([api.sheets([id]), api.comments(id)]), got = all.get(id) || { details: null, docs: [] };
    got.details = r && got.details ? model.details(r.domain, got.details) : null; got.comments = cm; sheets.set(id, got); return got;
  }
  function needSheet(id) { loadSheet(id).then(() => { if (selectedId === id) renderCard(); }).catch(e => { sheets.set(id, { details: null, docs: [], failed: true }); if (selectedId === id) renderCard(); toast(e.message, 'error'); }); }

  function renderCard() {
    const r = reports.find(x => x.id === selectedId && canSee(x));
    const card = $('#card');
    document.body.classList.toggle('has-card', !!r);
    if (!r) { card.innerHTML = ''; if ($('#dlgBig').open) $('#dlgBig').close(); return; }
    const big = $('#dlgBig').open, typing = document.activeElement && document.activeElement.id === 'cmText' ? [$('#cmText').selectionStart, $('#cmText').selectionEnd] : null;
    const d = domains[r.domain], conf = model.confidence(r), mine = myIds.has(r.id), v = myVotes.get(r.id) || 0;
    card.className = `float card ${catClass(r)}${r.photos.some(p => p.url) ? ' has-ph' : ''}`;
    const state = r.hidden ? `<p class="banner-state"><b>Masquée.</b> ${isAdmin() ? 'Seuls son auteur et les administrateurs la voient.' : 'Elle est en cours d’examen par un administrateur ; les autres ne la voient plus.'}</p>`
      : r.domain !== 'voirie' ? (r.status === 'resolved' ? `<p class="banner-state"><b>${esc(d.done)}.</b> La fiche reste consultable.</p>` : r.status === 'progress' ? '<p class="banner-state prog"><b>En cours.</b></p>' : '')
      : r.status === 'resolved'
      ? `<p class="banner-state">${r.resolvedBy === 'admin' ? 'Marqué comme réparé.' : 'Probablement réparé : plusieurs personnes disent que ce n’est plus le cas.'} Il sera supprimé automatiquement dans ${purgeIn(r)} h.</p>`
      : r.status === 'progress' ? '<p class="banner-state prog"><b>Pris en charge.</b> Il reste affiché jusqu’à la réparation.</p>' : '';
    card.innerHTML = `<div class="card-band"></div><div class="card-inner">
      <button class="btn small icon grow${big ? ' on' : ''}" type="button" data-act="big" aria-label="${big ? 'Réduire la fiche' : 'Voir en grand'}" title="${big ? 'Réduire la fiche' : 'Voir en grand'}"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${big ? 'M16 4l-5 5M11 5v4h4M4 16l5-5M9 15v-4H5' : 'M11 4h5v5M16 4l-5.500 5.500M9 16H4v-5M4 16l5.500-5.500'}"/></svg></button>
      <button class="btn small icon close" type="button" data-act="close" aria-label="${big ? 'Fermer la grande fiche' : 'Fermer la fiche'}">✕</button>
      <div class="tag-row"><span class="tag"><i></i>${esc(kind(r))}</span>${sevTag(r)}</div>
      <h2>${esc(r.title)}</h2>
      <div class="meta">
        <span>${ico.pin}<span>${esc(r.place)}${r.address ? `<small class="addr">${esc(r.address)}</small>` : ''}</span></span>
        ${r.geom ? `<span>${ico.shape}<span>${esc(geo.describe(r.geom))}</span></span>` : ''}
        ${r.points.length ? `<span>${ico.pin}<span>${r.points.length + 1} repères sur la carte</span></span>` : ''}
        ${r.sketch.length ? `<span>${ico.shape}<span>Esquisse : ${esc(Pith.sketch.describe(r.sketch))}</span></span>` : ''}
        <span>${ico.cal}<span>${r.domain === 'voirie' ? 'Signalé' : 'Ajouté'} ${esc(ago(r.createdAt))}</span></span>
      </div>
      ${linkHtml(r)}
      ${state}
      ${gallery(r)}
      ${!votes(r.domain) ? '' : `<div class="trust">
        <div class="trust-head"><span>Indice de confiance</span><b>${esc(r.status === 'resolved' ? (r.resolvedBy === 'admin' ? d.done : d.done + ' ?') : conf.label)}</b></div>
        <div class="meter l${conf.level}${r.status === 'resolved' ? ' resolved' : ''}"><i class="on"></i><i${conf.level >= 2 ? ' class="on"' : ''}></i><i${conf.level >= 3 ? ' class="on"' : ''}></i></div>
      </div>`}
      ${r.hidden || !votes(r.domain) ? '' : `<div class="votes">
        <button class="vote up" type="button" data-act="up" aria-pressed="${v === 1}">${ico.up}<span>${esc(d.up)}</span><b>${r.up}</b></button>
        <button class="vote down" type="button" data-act="down" aria-pressed="${v === -1}">${ico.down}<span>${esc(d.down)}</span><b>${r.down}</b></button>
      </div>`}
      ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
      ${critHtml(r)}
      ${docsHtml(r)}
      ${commentsHtml(r)}
      <div class="card-actions">
        <div class="act-group">
          <a class="btn small primary" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/directions?to=${r.lat.toFixed(5)}%2C${r.lng.toFixed(5)}">Itinéraire</a>
          ${r.hidden ? '' : '<button class="btn small" type="button" data-act="share">Partager</button>'}
          <button class="btn small" type="button" data-act="pdf">Fiche en PDF</button>
          <button class="btn small" type="button" data-act="mail">Envoyer par e-mail</button>
        </div>
        ${canEdit(r) ? `<div class="act-label">${isAdmin() ? 'Administration' : 'Gérer la fiche'}</div>
        <div class="act-group">
          <button class="btn small" type="button" data-act="edit">Modifier</button>
          ${r.geom ? `<button class="btn small" type="button" data-act="shape">${r.geom.type === 'parcels' ? 'Modifier les parcelles' : 'Bouger les points'}</button>` : ''}
          ${d.sketch ? `<button class="btn small" type="button" data-act="sketch">${r.sketch.length ? 'Modifier l’esquisse' : 'Dessiner une esquisse'}</button>` : ''}
          ${r.hidden ? (isAdmin() ? '<button class="btn small" type="button" data-act="unhide">Réafficher</button>' : '') : `${d.noStatus ? '' : `${r.status === 'resolved' ? '' : statusBtn(r, 'data-act')}<button class="btn small" type="button" data-act="${r.status === 'resolved' ? 'reopen' : 'resolve'}">${r.status === 'resolved' ? 'Rouvrir' : esc(d.doneAct)}</button>`}${isAdmin() ? '<button class="btn small" type="button" data-act="hide">Masquer</button>' : ''}`}
          ${canDelete(r) ? '<button class="btn small danger" type="button" data-act="delete">Supprimer</button>' : ''}
        </div>` : ''}
        ${!mine && !r.hidden && !isAdmin() ? `<button class="act-flag" type="button" data-act="flag"${myFlags.has(r.id) ? ' disabled' : ''}>${myFlags.has(r.id) ? '⚑ Problème signalé' : '⚑ Signaler un contenu à un administrateur'}</button>` : ''}
      </div></div>`;
    if (typing && $('#cmText')) { $('#cmText').focus({ preventScroll: true }); $('#cmText').setSelectionRange(...typing); }   // la fiche vient d'être redessinée pendant la saisie
  }

  /* ========= Onglets ========= */
  const myTabs = () => Object.keys(tabs).filter(k => tabLvl(k) >= 1);
  const addable = () => Object.keys(tabs).filter(k => k !== 'accueil' && tabLvl(k) === 2);
  const canAdd = () => tab === 'accueil' ? addable().length > 0 : tabLvl(tab) === 2;
  const LBL = { accueil: ['Toutes les fiches', 'Rechercher partout…', 'Onglets'], voirie: ['Signalements', 'Rechercher une rue, un problème…'], muni: ['', 'Rechercher un bâtiment, une rue…'], prive: ['', 'Rechercher un bâtiment, une rue…'], verrue: ['', 'Rechercher un site, une rue…'], local: ['', 'Rechercher un local, une rue…'], projets: ['', 'Rechercher un projet, une rue…'], orient: ['', 'Rechercher une orientation…'] };
  function paintTabs() {
    $('#tabs').innerHTML = myTabs().map(k => { const t = tabs[k]; return `<button type="button" data-tab="${k}" aria-pressed="${k === tab}" aria-label="${esc(t.label)}">${t.short ? `<span class="tl">${esc(t.label)}</span><span class="ts">${esc(t.short)}</span>` : esc(t.label)}</button>`; }).join('');
    const on = $('#tabs [aria-pressed=true]'), box = $('#tabs'); if (on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
    const d = dom(), l = LBL[tab];
    $('#listTitle').textContent = l[0] || tabs[tab].label;
    $('#btnAdd .lbl').textContent = d.add; $('#btnAdd').setAttribute('aria-label', d.add); $('#btnAdd').title = d.add; $('#btnAdd').hidden = !canAdd();
    $('#search').placeholder = l[1];
    $('#strip').setAttribute('aria-label', 'Filtrer par ' + d.sevLabel.toLowerCase()); $('#catLabel').textContent = l[2] || (tab === 'projets' ? 'Nature du projet' : d.catLabel);
    $('#subTabs').hidden = tab !== 'projets'; if (tab === 'projets') $('#subTabs').innerHTML = ['', ...PROJECTS].map(k => `<button type="button" data-sub="${k}" aria-pressed="${k === sub}">${k ? esc(domains[k].label) : 'Tous'}</button>`).join('');
    $('#chips').setAttribute('aria-label', 'Filtrer par ' + $('#catLabel').textContent.toLowerCase()); paintSorts(); layoutTop(); layoutSheet();
  }
  /* La barre du haut peut prendre une ou deux lignes : tout le reste se place dessous */
  function layoutTop() { const b = document.querySelector('.topbar').getBoundingClientRect().bottom; if (b > 0) document.documentElement.style.setProperty('--top', Math.round(b + 10) + 'px'); }
  addEventListener('resize', layoutTop);
  function showTab(t, keep) {
    if (!tabs[t] || tabLvl(t) < 1) t = 'accueil';
    tab = t; sub = ''; clearFilters();
    if (!keep) { selectedId = null; setHash(null); }
    paintTabs(); renderChips(); $('#list').scrollTop = 0; $('#panel').scrollTop = 0; if (!keep) render();
  }
  /* Au démarrage et au changement d'onglet : la carte se place pour montrer les fiches, sans qu'aucune reste cachée sous un panneau.
     Si la personne a elle-même bougé la carte, on ne recadre que lorsqu'il n'y a plus rien à voir. */
  let moved = false;
  ['pointerdown', 'wheel', 'keydown'].forEach(t => map.getContainer().addEventListener(t, () => { moved = true; }, { passive: true, capture: true }));
  function frameTab() {
    if (selectedId || drawing || picking || tools.busy()) return;
    const list = visible().filter(canSee); if (!list.length) return;
    const a = clearArea(), pts = list.flatMap(r => tools.allShapes() ? extent(r) : spots(r).map(x => x.at)), box = a.box;
    if (a.right - a.left < 80 || a.bottom - a.top < 80) return;
    if (pts[moved ? 'some' : 'every'](q => { const p = map.latLngToContainerPoint(q), x = p.x + box.left, y = p.y + box.top; return x > a.left + 10 && x < a.right - 60 && y > a.top + 40 && y < a.bottom - 6; })) return;
    map.flyToBounds(L.latLngBounds(pts), { paddingTopLeft: [a.left - box.left + 40, a.top - box.top + 50], paddingBottomRight: [box.right - a.right + 70, box.bottom - a.bottom + 30], maxZoom: 16, duration: .6 });
    moved = false;
  }
  $('#tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-tab]'); if (b && b.dataset.tab !== tab) { tools.stop(); showTab(b.dataset.tab); frameTab(); } });
  $('#subTabs').addEventListener('click', ev => { const b = ev.target.closest('[data-sub]'); if (!b) return; sub = domains[b.dataset.sub] ? b.dataset.sub : ''; filter.cats.clear(); if (selectedId) { selectedId = null; setHash(null); } paintTabs(); renderChips(); render(); frameTab(); });

  const render = () => { renderMarkers(); renderStrip(); renderList(); renderCard(); paintBadge(); };

  function setHash(id) {
    try { history.replaceState(null, '', id ? '#r=' + encodeURIComponent(id) : location.pathname + location.search); } catch { /* file:// */ }
  }
  /* Centre un point dans la partie de la carte réellement visible : entre la liste et la fiche sur PC, au-dessus de la fiche (ou de la liste) sur téléphone. */
  function clearArea() {
    const box = map.getContainer().getBoundingClientRect(), rect = s => { const e = $(s), r = e && e.getBoundingClientRect(); return r && r.width && r.height ? r : null; };
    const card = rect('#card'), panel = rect('.panel'), bar = matchMedia('(max-width:760px)').matches ? rect('#tabs') : rect('.topbar');
    let left = box.left, right = box.right, bottom = box.bottom;
    if (matchMedia('(max-width:760px)').matches) bottom = (card || panel || box).top || box.bottom;
    else { if (panel) left = panel.right; if (card) right = card.left; }
    return { box, left, right, bottom, top: bar ? bar.bottom : box.top };
  }
  function flyToVisible(ll, zoom) {
    const { box, left, right, top, bottom } = clearArea();
    if (right - left < 80 || bottom - top < 80) return map.flyTo(ll, zoom, { duration: .6 });
    const shift = L.point((box.left + box.right - left - right) / 2, (box.top + box.bottom - top - bottom) / 2 - 16);   // 16 px : la pointe du repère est sous son dessin
    map.flyTo(map.unproject(map.project(ll, zoom).add(shift), zoom), zoom, { duration: .6 });
  }
  function select(id, fly = true) {
    if (!drawing) tools.stop();                                          // une mesure en cours cacherait la fiche
    const fresh = selectedId !== id;
    selectedId = id; setHash(id);
    const r = reports.find(x => x.id === id);
    if (r && !inTab(r)) showTab(tabOf(r.domain), true);
    tools.parcelOff(); render(); if (fresh) $('#card').scrollTop = 0;      // une autre fiche se lit depuis le début
    if (!r) return;
    if (!sheets.has(id)) needSheet(id);
    const e = extent(r);
    if (e.length > 1 && fly) {                                            // tous ses repères, sa zone et son esquisse tiennent dans la partie visible de la carte
      const a = clearArea(), w = Math.max(80, a.right - a.left - 110), h = Math.max(80, a.bottom - a.top - 90), c = L.latLngBounds(e).getCenter(); let z = 18;
      for (; z > 13; z--) { const q = e.map(x => map.project(x, z)), sp = k => Math.max(...q.map(x => x[k])) - Math.min(...q.map(x => x[k])); if (sp('x') <= w && sp('y') <= h) break; }
      return flyToVisible([c.lat, c.lng], z);
    }
    if (fly) return flyToVisible([r.lat, r.lng], Math.max(map.getZoom(), 17));
    const a = clearArea(), p = map.latLngToContainerPoint([r.lat, r.lng]), x = p.x + a.box.left, y = p.y + a.box.top;   // point touché mais caché par sa fiche : on le dégage, sans changer le zoom
    if (x < a.left + 20 || x > a.right - 20 || y < a.top + 50 || y > a.bottom - 6) flyToVisible([r.lat, r.lng], map.getZoom());
  }
  const deselect = () => { selectedId = null; setHash(null); render(); };
  const replace = r => { if (!r) return; const i = reports.findIndex(x => x.id === r.id); i >= 0 ? reports[i] = r : reports.unshift(r); };

  async function guarded(fn, fallback) {
    if (busy) return void toast('Un instant, l’action précédente n’est pas terminée…', 'info'); busy = true;
    try { return await fn(); } catch (e) { toast(e && e.message ? e.message : fallback || 'Une erreur est survenue.', 'error'); } finally { busy = false; }
  }

  /* Prévient l'auteur quand un de ses signalements a été pris en charge ou réparé depuis sa dernière visite */
  function notifyStatus(status, key, one, many) {
    let seen; try { seen = new Set(JSON.parse(utils.safeGet(localStorage, key) || '[]').filter(isUuid)); } catch { seen = new Set(); }
    const first = !utils.safeGet(localStorage, key);
    const now = reports.filter(r => r.domain === 'voirie' && r.status === status && myIds.has(r.id)), fresh = now.filter(r => !seen.has(r.id));
    if (fresh.length || first) utils.safeSet(localStorage, key, JSON.stringify(now.map(r => r.id).slice(0, 200)));
    if (!fresh.length || first) return false;
    toast(fresh.length === 1 ? `Bonne nouvelle : « ${fresh[0].title} » ${one}.` : `Bonne nouvelle : ${fresh.length} de tes signalements ${many}.`);
    return true;
  }
  function notifyRepaired() {
    const shown = notifyStatus('progress', 'pith_seen_progress', 'est pris en charge', 'sont pris en charge');
    const done = () => notifyStatus('resolved', 'pith_seen_resolved', 'est marqué comme réparé', 'sont marqués comme réparés');
    shown ? setTimeout(done, 5000) : done();                               // l'une après l'autre, pour que les deux soient lues
  }

  /* Si plusieurs chargements se chevauchent, seul le dernier lancé compte (un ancien résultat n'écrase jamais un plus récent). */
  let loading = null, starting = true, lastWho = {}, lastStart = 0;
  function loadAll() {
    lastWho = api.user(); lastStart = Date.now();
    const p = fetchAll(() => loading === p, () => loading); loading = p;
    p.catch(() => { if (loading === p) lastStart = 0; });
    return p;
  }
  async function fetchAll(isLast, last) {
    const who = api.user();
    if (!who.member) { reports = []; myIds = new Set(); myVotes = new Map(); myFlags = new Set(); sheets.clear(); drafts.clear(); user = who; loadState = 'ok'; clearTimeout(slowTimer); closeEverything(); render(); return gate(who); }
    const [rs, ids, vs, fs] = await Promise.all([api.listReports(rows => { if (loadState === 'ok' || !isLast()) return; user = who; loadState = 'ok'; clearTimeout(slowTimer); reports = rows; gate(who); paintTabs(); renderChips(); render(); }), api.myReportIds(), api.myVotes(), api.myFlags()]);
    if (!isLast()) return last();
    loadState = 'ok'; clearTimeout(slowTimer); user = who; reports = rs; myIds = ids; myVotes = vs; myFlags = fs;
    $('#btnAdminOpen').hidden = !isAdmin(); sheets.clear(); gate(who);
    if (tabLvl(tab) < 1) showTab('accueil', true);
    paintTabs(); renderChips();
    if (selectedId && !reports.some(r => r.id === selectedId)) { selectedId = null; setHash(null); }
    render(); if (selectedId) needSheet(selectedId);
    notifyRepaired(); lastLoad = Date.now();
  }
  function closeEverything() { tools.stop(); document.querySelectorAll('dialog[open]').forEach(d => { if (!['dlgNewPass', 'dlgVerify', 'dlgLegal'].includes(d.id)) d.close(); }); selectedId = null; }

  /* ========= Écran d'accueil : connexion, puis vérification de l'invitation ========= */
  let wantHash = location.hash;                                          // lien vers une fiche ouvert avant la connexion : on y va juste après
  function gate(u) {
    const open = !!u && u.member; if (open) return enter();
    document.body.classList.add('gated');
    const step = !u ? 'load' : !u.id || u.anonymous ? 'guest' : 'wait'; document.querySelectorAll('#gate [data-gate]').forEach(e => { e.hidden = e.dataset.gate !== step; });
    if (step !== 'wait') return; $('#gwErr').textContent = '';
    $('#gwTitle').textContent = u.setup ? 'Dernière étape' : 'Il manque ton invitation';
    $('#gwText').textContent = u.setup ? (u.role === 'admin' ? 'Le nouveau site est prêt, mais la base de données n’a pas encore été mise à jour. Dans Supabase, ouvre SQL Editor, colle tout le fichier SQL reçu, appuie sur Run, puis reviens ici.' : 'Le site est en cours de mise à jour. Réessaie un peu plus tard.')
      : `Ton compte (${u.email || ''}) est bien créé, mais il n’a pas encore accès au site. Demande à un administrateur d’inviter exactement cette adresse, puis vérifie à nouveau.`;
  }
  function enter() {
    if (!document.body.classList.contains('gated')) return; document.body.classList.remove('gated');
    layoutTop(); layoutSheet(); map.invalidateSize({ animate: false });
    if (!utils.safeGet(localStorage, HELP_SEEN)) openHelp(); else showNotice();
    setTimeout(() => { if (wantHash) { const h = wantHash; wantHash = ''; if (/^#r=/.test(h) && !location.hash) { try { history.replaceState(null, '', h); } catch { /* file:// */ } } openFromHash(); } if (!moved) frameTab(); }, 0);
  }
  $('#gwRetry').addEventListener('click', () => guarded(async () => { const b = $('#gwRetry'); b.disabled = true; try { await api.refresh(); await loadAll(); if (!api.user().member) $('#gwErr').textContent = 'Toujours pas d’accès pour le moment.'; } finally { b.disabled = false; } }));
  $('#gwOut').addEventListener('click', () => guarded(async () => { await api.signOut(); await loadAll(); }));

  /* Les liens de photos sont temporaires (2 h) : on recharge au retour sur l'onglet s'ils vieillissent. */
  let lastLoad = Date.now();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastLoad > 3600e3 && !busy) loadAll().catch(() => {}); });

  /* ========= Filtres, liste, fiche ========= */
  const onFilterClick = ev => {
    const c = ev.target.closest('[data-cat]'), t = ev.target.closest('[data-tog]'), f = ev.target.closest('[data-ftab]');
    if (f) { filter.tabs.has(f.dataset.ftab) ? filter.tabs.delete(f.dataset.ftab) : filter.tabs.add(f.dataset.ftab); filter.cats.clear(); }
    else if (c) filter.cats.has(c.dataset.cat) ? filter.cats.delete(c.dataset.cat) : filter.cats.add(c.dataset.cat);
    else if (t) { filter[t.dataset.tog] = !filter[t.dataset.tog]; if (filter[t.dataset.tog]) showList(); }
    else return;
    renderChips(); render();
  };
  $('#chips').addEventListener('click', onFilterClick); $('#subChips').addEventListener('click', onFilterClick);
  $('#fltDate').addEventListener('change', ev => { filter.date = ev.target.value; renderChips(); render(); });
  ['From', 'To'].forEach(k => $('#flt' + k).addEventListener('change', ev => { filter[k.toLowerCase()] = /^\d{4}-\d{2}-\d{2}$/.test(ev.target.value) ? ev.target.value : ''; renderChips(); render(); }));
  $('#mineSlot').addEventListener('click', onFilterClick);
  $('#btnReset').addEventListener('click', () => { clearFilters(); renderChips(); render(); });
  $('#strip').addEventListener('click', ev => {
    const b = ev.target.closest('[data-sev]'); if (!b) return;
    const s = Number(b.dataset.sev); filter.sev = filter.sev === s ? null : s; renderChips(); render();
  });
  $('#sort').addEventListener('change', ev => { filter.sort = SORTS[ev.target.value] ? ev.target.value : 'prio'; render(); });
  /* Le navigateur ou un gestionnaire de mots de passe écrit parfois l'e-mail du compte dans cette case : tout serait filtré sans raison.
     On n'accepte donc que ce que la personne tape elle-même. */
  $('#searchForm').addEventListener('submit', ev => { ev.preventDefault(); $('#search').blur(); });
  $('#search').addEventListener('input', ev => {
    const s = ev.target, v = s.value.trim().slice(0, 60);
    if (v && (document.activeElement !== s || (user.email && v.toLowerCase() === user.email.toLowerCase()))) { s.value = filter.q; return; }
    filter.q = v; renderChips(); render();
  });
  $('#list').addEventListener('click', ev => {
    if (ev.target.closest('[data-retry]')) return location.reload();
    if (ev.target.closest('[data-openadm]')) {
      if (!isAdmin()) return; const l = reports.filter(r => inTab(r) && !shownRule(r));      // on ouvre directement la section où elles sont rangées
      return openAdmin('fiches', l.some(r => r.hidden) ? 'hidden' : 'resolved');
    }
    if (ev.target.closest('[data-allrep]')) { clearFilters(); renderChips(); return render(); }
    const b = ev.target.closest('[data-id]'); if (b && isUuid(b.dataset.id)) select(b.dataset.id); });

  /* Fiche en grand (PC) : la même fiche est déplacée dans une fenêtre, avec les images à gauche et les infos à droite. */
  function openBig() { $('#dlgBig').appendChild($('#card')); $('#dlgBig').showModal(); renderCard(); $('#card [data-act=big]').focus(); }
  $('#dlgBig').addEventListener('close', () => { $('#panel').after($('#card')); renderCard(); });
  $('#card').addEventListener('input', ev => { if (ev.target.id === 'cmText') drafts.set(selectedId, ev.target.value); });
  $('#card').addEventListener('submit', ev => {
    if (ev.target.id !== 'cmForm') return; ev.preventDefault(); const id = selectedId, v = model.comment(drafts.get(id)); if (v.error) return void toast(v.error, 'info');
    guarded(async () => { await api.addComment(id, v.value); drafts.delete(id); const s = sheets.get(id); if (s) s.comments = await api.comments(id); if (selectedId === id) { $('#cmText').blur(); renderCard(); } toast('Commentaire ajouté.'); });
  });
  $('#card').addEventListener('click', ev => {
    const go = ev.target.closest('[data-goto]'); if (go) return isUuid(go.dataset.goto) ? select(go.dataset.goto) : undefined;
    const cd = ev.target.closest('[data-cdel]');
    if (cd) return void guarded(async () => { const id = selectedId; if (!isUuid(cd.dataset.cdel) || !await ask({ title: 'Supprimer ce commentaire ?', text: 'Il disparaîtra pour tout le monde.', tone: 'danger', ok: 'Supprimer' })) return; await api.removeComment(cd.dataset.cdel); const s = sheets.get(id); if (s) s.comments = await api.comments(id); if (selectedId === id) renderCard(); });
    const dq = ev.target.closest('[data-doc],[data-docpub],[data-docdel]');
    if (dq) {
      const s = sheets.get(selectedId), id = dq.dataset.doc || dq.dataset.docpub || dq.dataset.docdel, d = s && s.docs.find(x => x.id === id), rid = selectedId; if (!d) return;
      if (dq.dataset.doc) return void docs.open(d, () => api.docBlob(d));
      return void guarded(async () => {
        if (dq.dataset.docpub) { if (!d.isPublic && !await ask({ title: 'Ouvrir ce document à tout l’onglet ?', text: `« ${d.name} » pourra être lu par toutes les personnes qui ont accès à cet onglet, même sans l’autorisation « infos sensibles ».`, tone: 'warn', ok: 'Ouvrir' })) return; await api.setDocPublic(d, !d.isPublic); toast(d.isPublic ? 'Document réservé aux personnes autorisées.' : 'Document visible par tout l’onglet.'); }
        else { if (!await ask({ title: 'Retirer ce document ?', text: `« ${d.name} » sera supprimé définitivement.`, tone: 'danger', ok: 'Supprimer' })) return; await api.removeDoc(d); toast('Document supprimé.'); }
        await loadSheet(rid, true); renderCard();
      });
    }
    const a = ev.target.closest('[data-act]'); if (!a) return;
    const r = reports.find(x => x.id === selectedId); if (!r) return;
    const act = a.dataset.act;
    if (act === 'big') return $('#dlgBig').open ? $('#dlgBig').close() : openBig();
    if (act === 'close') return $('#dlgBig').open ? $('#dlgBig').close() : deselect();
    if (act === 'share') {
      const url = location.origin + location.pathname + '#r=' + encodeURIComponent(r.id);
      if (navigator.share && matchMedia('(pointer:coarse)').matches) return navigator.share({ title: r.title, text: `${r.title} — ${r.place}`, url }).catch(() => {});
      return (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Lien copié.')).catch(() => toast(url, 'info'));
    }
    if (act === 'edit') return void guarded(async () => { if (criteria[r.domain]) await loadSheet(r.id); if ($('#dlgBig').open) $('#dlgBig').close(); openForm(r); });
    if (act === 'shape') return r.geom && canEdit(r) ? editShape(r) : undefined;
    if (act === 'sketch') return canEdit(r) ? editSketch(r) : undefined;
    if (act === 'reload') { sheets.delete(r.id); return needSheet(r.id); }
    if (act === 'pdf') return void makePdf(r, a).then(f => { if (f) { docs.save(f.blob, f.name); toast('Fiche enregistrée dans tes téléchargements.'); } });
    if (act === 'mail') return openMail(r);
    guarded(async () => {
      if (act === 'up' || act === 'down') {
        const want = act === 'up' ? 1 : -1, cur = myVotes.get(r.id) || 0, next = cur === want ? 0 : want;
        replace(await api.vote(r.id, next)); next ? myVotes.set(r.id, next) : myVotes.delete(r.id);
        if (next) toast(next === 1 ? 'Merci, ton avis renforce cette fiche.' : `Merci, ton avis « ${domains[r.domain].down} » est pris en compte.`);
      } else if (act === 'flag') {
        if (!await ask({ title: 'Signaler ce contenu ?', text: 'Erreur, hors sujet, données personnelles… Un administrateur l’examinera.', tone: 'warn', ok: 'Signaler' })) return;
        const after = await api.flag(r.id); myFlags.add(r.id);
        if (after) replace(after); else reports = reports.filter(x => x.id !== r.id);     // masqué automatiquement : il quitte la carte tout de suite
        toast('Merci, le contenu sera examiné.');
        if (r.hidden || (reports.find(x => x.id === r.id) || {}).hidden) { selectedId = null; setHash(null); }
      } else if (act === 'delete') {
        if (!await ask({ title: 'Supprimer cette fiche ?', text: 'Elle disparaîtra définitivement de la carte, avec ses photos et ses documents. Cette action est irréversible.', tone: 'danger', ok: 'Supprimer' })) return;
        await api.deleteReport(r.id); reports = reports.filter(x => x.id !== r.id); selectedId = null; setHash(null); toast('Fiche supprimée.');
      } else if (['resolve', 'progress', 'reopen'].includes(act)) {
        replace(await api.updateReport(r.id, { status: STATUS_OF[act] }));
        toast(r.domain !== 'voirie' ? 'Suivi mis à jour.' : { progress: 'Marqué « pris en charge ».', resolve: 'Marqué réparé. Il sera supprimé dans 24 h, tu peux le rouvrir d’ici là.', reopen: 'Signalement remis ouvert.' }[act]);
      } else if (act === 'hide') {
        replace(await api.updateReport(r.id, { hidden: true })); selectedId = null; setHash(null); toast('Fiche masquée. Tu la retrouves dans Administration.');
      } else if (act === 'unhide') {
        replace(await api.updateReport(r.id, { hidden: false })); toast('Fiche de nouveau visible.');
      }
      render();
    });
  });

  /* Ajout de documents dans la fiche ouverte */
  $('#card').addEventListener('change', async ev => {
    if (ev.target.id !== 'docFile') return; const files = [...ev.target.files], rid = selectedId, s = sheets.get(rid); ev.target.value = ''; if (!files.length || !s || s.sending) return;
    s.sending = true; renderCard(); let ok = 0; const bad = [];
    for (const f of files.slice(0, 20)) { try { const c = await docs.check(f); await api.addDoc(rid, f, c.name, c.ext, c.mime, !secretDocs((reports.find(x => x.id === rid) || { domain: 'voirie' }).domain)); ok++; } catch (e) { bad.push(e.message); } }
    s.sending = false; try { await loadSheet(rid, true); } catch { /* la liste se rechargera */ } if (selectedId === rid) renderCard();
    if (bad.length) toast((ok ? plural(ok, 'document') + (ok > 1 ? ' ajoutés. ' : ' ajouté. ') : '') + bad[0], 'error'); else toast(ok > 1 ? ok + ' documents ajoutés.' : 'Document ajouté.');
  });

  /* ========= Fiche en PDF, e-mail, liste résumée ========= */
  async function makePdf(r, btn) {
    const old = btn && btn.textContent; if (btn) { btn.disabled = true; btn.textContent = 'Préparation…'; }
    try { const [s, snap] = await Promise.all([loadSheet(r.id), tools.snapshot(r, output.color(r)).catch(() => null)]); return { blob: await output.sheetPdf(r, s, snap), name: output.fileName('Fiche ' + r.title) + '.pdf' }; }
    catch (e) { console.warn('pdf', e); toast(/Failed|import|outil/.test(e.message) ? 'Un outil du site n’a pas pu se charger. Vérifie ta connexion.' : 'Impossible de créer le PDF.', 'error'); return null; }
    finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
  }
  let mailFor = null, mailPdf = null;
  function openMail(r) {
    const t = output.mailText(r); mailFor = r; mailPdf = null; $('#mTo').value = ''; $('#mSub').value = t.subject; $('#mBody').value = t.body; $('#mErr').textContent = '';
    $('#mShare').hidden = true; $('#mPdf').textContent = 'Préparation de la fiche en PDF…'; $('#dlgMail').showModal();
    document.querySelectorAll('#dlgMail [data-mail]').forEach(b => { b.disabled = true; });
    makePdf(r).then(f => {
      if (mailFor !== r) return; mailPdf = f; document.querySelectorAll('#dlgMail [data-mail]').forEach(b => { b.disabled = !f; });
      $('#mPdf').textContent = f ? `Pièce jointe : ${f.name} (${docs.fmtSize(f.blob.size)})` : 'Le PDF n’a pas pu être créé.';
      if (f && navigator.canShare) { try { $('#mShare').hidden = !navigator.canShare({ files: [new File([f.blob], f.name, { type: 'application/pdf' })] }); } catch { /* pas de partage de fichiers */ } }
    });
  }
  $('#dlgMail').addEventListener('close', () => { mailFor = mailPdf = null; });
  $('#dlgMail').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-mail]'); if (!b || !mailPdf) return;
    const to = $('#mTo').value.split(/[,;\s]+/).filter(Boolean), sub = $('#mSub').value.trim(), body = $('#mBody').value;
    if (to.some(x => !EMAIL.test(x))) return void ($('#mErr').textContent = 'Une adresse e-mail n’est pas valide.'); $('#mErr').textContent = '';
    if (b.dataset.mail === 'share') return navigator.share({ files: [new File([mailPdf.blob], mailPdf.name, { type: 'application/pdf' })], title: sub, text: body }).then(() => $('#dlgMail').close()).catch(e => { if (e.name !== 'AbortError') $('#mErr').textContent = 'Le partage n’a pas marché, essaie un autre bouton.'; });
    if (b.dataset.mail === 'eml') { docs.save(await output.eml(to.join(', '), sub, body, mailPdf.blob, mailPdf.name), mailPdf.name.replace(/\.pdf$/, '.eml')); toast('Brouillon téléchargé : ouvre-le, le PDF est déjà joint.'); return; }
    docs.save(mailPdf.blob, mailPdf.name);
    const a = document.createElement('a'); a.href = `mailto:${to.map(encodeURIComponent).join(',').replace(/%40/g, '@')}?subject=${encodeURIComponent(sub)}&body=${encodeURIComponent(body.slice(0, 1200).replace(/\n/g, '\r\n'))}`; a.click();
    toast('PDF téléchargé : ajoute-le en pièce jointe dans ton message.');
  });

  let listNow = []; const listSheets = new Map();                       // critères chargés pour la liste (sans les commentaires)
  const listTitle = () => (tab === 'projets' && sub ? domains[sub].long : tab === 'accueil' ? 'toutes les fiches' : tab === 'voirie' ? domains.voirie.long : tabs[tab].label);
  const listNote = () => filtered() ? 'Seulement les fiches correspondant aux filtres choisis.' : '';
  $('#btnList').addEventListener('click', () => guarded(async () => {
    listNow = visible().filter(r => !r.hidden).sort(byPriority); if (!listNow.length) return toast('Rien à lister ici.', 'info');
    if (listNow.some(r => criteria[r.domain])) { const b = $('#btnList'); b.textContent = 'Chargement…'; let got; try { got = await api.sheets(listNow.map(r => r.id)); } finally { b.textContent = 'Liste'; } listNow.forEach(r => { const g = got.get(r.id); if (g) { g.details = g.details ? model.details(r.domain, g.details) : null; const o = sheets.get(r.id); if (o) g.comments = o.comments; listSheets.set(r.id, g); } }); }
    $('#lsTitle').textContent = 'Liste résumée : ' + listTitle(); $('#lsLead').textContent = `${plural(listNow.length, 'fiche')}, de la plus importante à la moins importante. ${listNote()}`;
    $('#lsRows').innerHTML = listNow.map((r, i) => `<button type="button" class="ls ${catClass(r)}" data-id="${esc(r.id)}"><b class="n">${i + 1}</b><span class="t"><b>${esc(r.title)}</b><small>${esc(r.place)} · ${esc(kind(r))}${r.status === 'open' ? '' : ' · ' + esc(output.status(r))}</small></span><span class="sev-tag sev-${r.severity}">${esc(sevOf(r.domain, r.severity).label)}</span></button>`).join('');
    $('#dlgList').showModal(); $('#lsRows').scrollTop = 0;
  }));
  $('#lsRows').addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b && isUuid(b.dataset.id)) { $('#dlgList').close(); select(b.dataset.id); } });
  $('#lsPdf').addEventListener('click', async ev => { const b = ev.currentTarget; b.disabled = true; try { docs.save(await output.listPdf('Liste résumée : ' + listTitle(), listNote(), listNow, listSheets), output.fileName('Liste ' + listTitle()) + '.pdf'); toast('Liste enregistrée dans tes téléchargements.'); } catch (e) { console.warn('liste', e); toast('Impossible de créer le PDF.', 'error'); } finally { b.disabled = false; } });
  $('#lsCsv').addEventListener('click', () => { docs.save(output.listCsv(listNow, listSheets), output.fileName('Liste ' + listTitle()) + '.csv'); toast('Tableur enregistré dans tes téléchargements.'); });

  /* ========= Géolocalisation (uniquement sur clic, jamais envoyée au serveur) ========= */
  function locate(done, end = () => {}) {
    if (!navigator.geolocation) return end(toast('La localisation n’est pas disponible sur cet appareil.', 'error'));
    navigator.geolocation.getCurrentPosition(p => {
      end(); const ll = L.latLng(p.coords.latitude, p.coords.longitude);
      if (!config.BOUNDS.contains(ll)) return toast('Tu n’es pas à Pithiviers : place le point à la main sur la carte.', 'info');
      done(ll);
    }, () => { end(); toast('Localisation refusée ou indisponible.', 'error'); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
  $('#btnLocate').addEventListener('click', () => locate(ll => {
    meLayer.clearLayers();
    L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#3e6f8e', fillOpacity: 1, interactive: false }).addTo(meLayer);
    flyToVisible(ll, 17);
  }));

  /* ========= Tiroir mobile : 3 positions (réduit / moitié / plein) ========= */
  const mq = matchMedia('(max-width:760px)');
  const panel = $('#panel'), sheetTop = $('#sheetTop'), root = document.documentElement;
  let snaps = [0, 0, 0], snapIdx = 1, drag = null;
  function computeSnaps() {
    const min = sheetTop.offsetHeight + 2, max = Math.round(innerHeight - 132);
    return [min, Math.round(Math.min(Math.max(innerHeight * 0.46, min + 120), max - 60)), max];
  }
  function setHeight(h) { panel.style.height = h + 'px'; root.style.setProperty('--sheet-h', h + 'px'); }
  function snapTo(i) { snaps = computeSnaps(); snapIdx = i; panel.classList.remove('dragging'); setHeight(snaps[i]); }
  function layoutSheet() {
    if (mq.matches) snapTo(snapIdx); else { panel.style.height = ''; root.style.removeProperty('--sheet-h'); }
  }
  const showList = () => { if (mq.matches) snapTo(2); };                   // téléphone : la liste est sous les filtres, on ouvre le panneau en grand pour la voir
  let beforePop = null;
  document.addEventListener('pith:pop', ev => {
    if (!mq.matches) return; if (ev.detail) { if (beforePop === null) beforePop = snapIdx; snapTo(0); } else if (beforePop !== null) { snapTo(beforePop); beforePop = null; }
  });
  const nearest = h => snaps.reduce((b, v, i) => Math.abs(v - h) < Math.abs(snaps[b] - h) ? i : b, 0);
  sheetTop.addEventListener('pointerdown', ev => {
    if (!mq.matches || ev.target.closest('button')) return;
    snaps = computeSnaps(); drag = { y: ev.clientY, h: panel.offsetHeight, t: performance.now(), moved: false };
    sheetTop.setPointerCapture(ev.pointerId); panel.classList.add('dragging');
  });
  sheetTop.addEventListener('pointermove', ev => {
    if (!drag) return; const dy = drag.y - ev.clientY; if (Math.abs(dy) > 4) drag.moved = true;
    setHeight(Math.min(snaps[2], Math.max(snaps[0], drag.h + dy)));
  });
  function endDrag(ev) {
    if (!drag) return; const d = drag; drag = null;
    if (!d.moved) return snapTo(snapIdx === 2 ? 1 : 2);
    const v = (d.y - ev.clientY) / Math.max(1, performance.now() - d.t), start = nearest(d.h);
    snapTo(Math.abs(v) > 0.5 ? Math.min(2, Math.max(0, start + (v > 0 ? 1 : -1))) : nearest(panel.offsetHeight));
  }
  sheetTop.addEventListener('pointerup', endDrag); sheetTop.addEventListener('pointercancel', endDrag);
  addEventListener('resize', layoutSheet); mq.addEventListener('change', layoutSheet);

  /* ========= Choix d'un point sur la carte ========= */
  map.on('click', e => {
    if (tools.busy()) return;
    if (picking) return pickAt(e.latlng);
    if (selectedId) return deselect();
    if (tools.info()) tools.showPlace(e.latlng);
  });
  /* Clic droit sur la carte (ordinateur) : nouvelle fiche exactement à cet endroit */
  map.on('contextmenu', e => {
    if (!matchMedia('(pointer:fine)').matches || tools.busy() || picking || drawing || !canAdd()) return; L.DomEvent.preventDefault(e.originalEvent);
    if (!config.BOUNDS.contains(e.latlng)) return toast('Cet endroit est en dehors de Pithiviers.', 'info'); addFiche(e.latlng);
  });
  /* Depuis l'accueil, il faut d'abord dire dans quel onglet ranger la fiche */
  let whereAt = null;
  function addFiche(at) {
    if (tab !== 'accueil') return openForm(null, { at }); const l = addable(); if (!l.length) return; if (l.length === 1) return openForm(null, { domain: firstDomain(l[0]), at });
    whereAt = at || null; $('#whLead').textContent = at ? 'La fiche sera placée à l’endroit du clic. Choisis l’onglet où la ranger.' : 'Choisis l’onglet où ranger la fiche.';
    $('#whList').innerHTML = l.map(k => `<button type="button" class="cat-${tabs[k].tone}" data-where="${k}"><i>${glyph(domains[tabs[k].domains[0]].icon)}</i><span>${esc(tabs[k].label)}</span></button>`).join(''); $('#dlgWhere').showModal();
  }
  const firstDomain = k => tabs[k].domains[0];
  $('#whList').addEventListener('click', ev => { const b = ev.target.closest('[data-where]'); if (!b || !tabs[b.dataset.where]) return; const at = whereAt; $('#dlgWhere').close(); openForm(null, { domain: firstDomain(b.dataset.where), at }); });
  const pickedText = () => pickedGeom ? (pickedGeom.type === 'parcels' ? '' : `${pickedGeom.type === 'line' ? 'Ligne' : 'Zone'} dessinée ✓ · `) + geo.describe(pickedGeom) : 'Position choisie ✓';
  function showPicked() {
    $('#shapeBtn').hidden = !pickedGeom; if (pickedGeom) $('#shapeBtn').textContent = pickedGeom.type === 'parcels' ? 'Modifier les parcelles' : 'Bouger les points';
    if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; }
    const ok = pickedText(); paintMore();
    if (pickedLatLng) {
      pickMarker = L.layerGroup().addTo(map);
      if (pickedGeom) (pickedGeom.type === 'line' ? L.polyline : L.polygon)(geo.latlngs(pickedGeom), { className: 'draw-shape', weight: 4, interactive: false }).addTo(pickMarker);
      if (pickedSketch.length) Pith.sketch.layer(map, pickedSketch).addTo(pickMarker);
      [pickedLatLng, ...picks.map(x => x.p)].forEach(x => L.circleMarker(x, { radius: 9, color: '#fff', weight: 3, fillColor: '#c0623a', fillOpacity: 1, className: 'picked', interactive: false }).addTo(pickMarker));
      const key = pickedLatLng.lat.toFixed(6) + ',' + pickedLatLng.lng.toFixed(6);
      if (key !== geoKey) { geoKey = key; pickedAddress = null; addrJob = resolveAddress(pickedLatLng, key); }
      $('#pickInfo').textContent = pickedAddress ? ok + ' · ' + pickedAddress : ok;
    } else { $('#pickInfo').textContent = 'Aucune position choisie'; pickedAddress = null; geoKey = ''; }
  }
  /* Retrouve « 5 Rue Jean Jaurès, 45300 Pithiviers » à partir du point (API Adresse, service public). Un échec ne bloque rien. */
  let addrJob = null;                                                    // recherche d'adresse en cours (4 s maximum)
  async function resolveAddress(ll, key) {
    const a = await utils.reverseAddress(ll.lat, ll.lng);
    if (key !== geoKey || !a) return;
    pickedAddress = a;
    $('#pickInfo').textContent = pickedText() + ' · ' + a;
    const pl = $('#fPlace'), street = a.split(',')[0];
    if (!pl.value.trim() || pl.value === autoPlace) { pl.value = street.slice(0, 80); autoPlace = pl.value; }
  }
  function startPick(more) {
    picking = more ? 'more' : 'main'; picking2 = [...picks]; document.body.classList.add('picking'); $('#dlgForm').close(); bannerText(); if (more) showPicked();
  }
  function bannerText() {
    const more = picking === 'more', n = picks.length; $('#pickOk').hidden = !more; $('#pickUndo').hidden = !more || !n;
    $('#bannerTxt').textContent = more ? `Touche la carte pour chaque repère en plus${n ? ` (${n})` : ''}` : `Touche la carte pour placer ${domains[formDomain].place}`;
  }
  /* Un endroit vient d'être touché : repère principal, ou un repère de plus */
  function pickAt(ll) {
    if (picking === 'more') {
      if (!config.BOUNDS.contains(ll)) return toast('Cet endroit est en dehors de Pithiviers.', 'info'); if (picks.length >= 30) return toast('30 repères en plus au maximum.', 'info');
      picks.push({ p: [+ll.lat.toFixed(7), +ll.lng.toFixed(7)] }); formDirty = true; showPicked(); return bannerText();
    }
    pickedLatLng = ll; pickedGeom = null; formDirty = true; endPick();
  }
  function endPick() { picking = false; picking2 = null; document.body.classList.remove('picking'); showPicked(); $('#dlgForm').showModal(); }
  const cancelPicking = () => { if (picking === 'more') picks = picking2; endPick(); };
  $('#pickBtn').addEventListener('click', () => startPick());
  $('#pickOk').addEventListener('click', endPick); $('#pickUndo').addEventListener('click', () => { picks.pop(); showPicked(); bannerText(); });
  /* Plusieurs repères pour une même fiche, chacun avec sa forme */
  $('#moreBtn').addEventListener('click', () => { if (!pickedLatLng) return void toast('Place d’abord le premier repère.', 'info'); startPick(true); });
  function paintMore() {
    $('#moreList').innerHTML = picks.map((x, i) => `<div class="more"><i>${glyph(x.i || pickedIcon || catIcon())}</i><b>Repère ${i + 2}</b><select data-mi="${i}" aria-label="Forme du repère ${i + 2}"><option value="">Même forme</option>${Object.entries(icons).map(([k, c]) => `<option value="${k}"${x.i === k ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select><button type="button" data-mx="${i}" aria-label="Retirer le repère ${i + 2}">×</button></div>`).join('');
  }
  $('#moreList').addEventListener('click', ev => { const b = ev.target.closest('[data-mx]'); if (!b) return; picks.splice(Number(b.dataset.mx), 1); formDirty = true; showPicked(); });
  $('#moreList').addEventListener('change', ev => { const x = picks[Number(ev.target.dataset.mi)]; if (!x) return; if (icons[ev.target.value]) x.i = ev.target.value; else delete x.i; paintMore(); });
  /* Forme du repère : celle du type choisi, ou une autre au choix */
  const catIcon = () => { const d = domains[formDomain], c = d.cats[$('#fCat').value]; return (c && c.icon) || d.icon; };
  function paintIcons() {
    const on = pickedIcon || catIcon();
    $('#iconPick').innerHTML = Object.entries(icons).map(([k, c]) => `<button type="button" role="radio" data-icon="${k}" aria-checked="${k === on}" tabindex="${k === on ? 0 : -1}" title="${esc(c.label)}" aria-label="${esc(c.label)}">${glyph(k)}</button>`).join('');
  }
  const setIcon = k => { if (!icons[k]) return; pickedIcon = k === catIcon() ? null : k; formDirty = true; paintIcons(); paintMore(); };
  $('#iconPick').addEventListener('click', ev => { const b = ev.target.closest('[data-icon]'); if (b) setIcon(b.dataset.icon); });
  $('#iconPick').addEventListener('keydown', ev => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key]; if (!d) return; ev.preventDefault(); const k = Object.keys(icons);
    setIcon(k[(k.indexOf(pickedIcon || catIcon()) + d + k.length) % k.length]); $('#iconPick [aria-checked=true]').focus();
  });
  $('#fCat').addEventListener('change', () => { paintIcons(); paintMore(); });
  /* Esquisse (onglet Grandes orientations) */
  const sketchPos = l => { const b = L.latLngBounds(Pith.sketch.points(l)).getCenter(); return L.latLng(+b.lat.toFixed(7), +b.lng.toFixed(7)); };
  function paintSketch() { $('#sketchBtn').textContent = pickedSketch.length ? 'Modifier le dessin' : 'Dessiner sur la carte'; $('#sketchInfo').textContent = pickedSketch.length ? 'Dessiné ✓ · ' + Pith.sketch.describe(pickedSketch) : 'Crayon, lignes, flèches, zones et textes, en couleur.'; }
  $('#sketchBtn').addEventListener('click', () => {
    drawing = true; $('#dlgForm').close(); if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; }
    const back = () => { drawing = false; paintSketch(); showPicked(); $('#dlgForm').showModal(); };
    sketcher.start(pickedSketch, { cancel: back, done: l => { pickedSketch = l; formDirty = true; if (!pickedLatLng && l.length) pickedLatLng = sketchPos(l); back(); } });
  });
  function editSketch(r) {
    if ($('#dlgBig').open) $('#dlgBig').close(); const back = () => { shaping = null; drawing = false; render(); };
    shaping = r.id; drawing = true; renderMarkers();
    sketcher.start(r.sketch, { cancel: back, done: l => { back(); guarded(async () => { const ok = l.length ? model.sketch(l) : null; if (l.length && !ok) throw new Error('Cette esquisse ne peut pas être enregistrée.'); replace(await api.updateReport(r.id, { sketch: ok })); toast(l.length ? 'Esquisse enregistrée.' : 'Esquisse effacée.'); select(r.id, false); }); } });
  }
  /* Dessiner une ligne ou une zone à la place du repère */
  function startDraw(type, from) {
    drawing = true; $('#dlgForm').close(); if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; }
    const back = () => { drawing = false; showPicked(); $('#dlgForm').showModal(); };
    tools.start(type, { ...(from ? { edit: type !== 'parcels', pts: from.pts, items: from.items } : {}), done: g => { pickedGeom = g; formDirty = true; const c = geo.center(g); pickedLatLng = L.latLng(c[0], c[1]); back(); fillParcels(g); }, cancel: back });
  }
  /* Numéros et surface totale des parcelles choisies, recopiés dans les critères */
  function fillParcels(g) {
    if (g.type !== 'parcels' || !$('#c_parcelle')) return; const i = geo.info(g);
    $('#c_parcelle').value = i.refs.slice(0, 400); if ($('#c_surf_parcelle')) $('#c_surf_parcelle').value = i.m2;
  }
  $('#parcelBtn').addEventListener('click', () => startDraw('parcels', pickedGeom && pickedGeom.type === 'parcels' ? pickedGeom : null));
  $('#shapeBtn').addEventListener('click', () => { if (pickedGeom) startDraw(pickedGeom.type, pickedGeom); });

  /* Modifier directement le tracé d'une fiche déjà enregistrée */
  function editShape(r) {
    if ($('#dlgBig').open) $('#dlgBig').close();
    const back = () => { shaping = null; drawing = false; render(); };
    shaping = r.id; drawing = true; renderMarkers();
    tools.start(r.geom.type, { edit: r.geom.type !== 'parcels', pts: r.geom.pts, items: r.geom.items, cancel: back, done: g => {
      back();
      guarded(async () => {
        const ok = model.geom(g), c = geo.center(g); if (!ok) throw new Error('Ce tracé sort de Pithiviers ou a trop de points.');
        const far = utils.distance([r.lat, r.lng], c) > 25, address = far ? await utils.reverseAddress(c[0], c[1]).catch(() => null) : null;
        const n = await api.updateReport(r.id, { geom: ok, lat: c[0], lng: c[1], ...(address ? { address: address.slice(0, 160) } : {}) }); replace(n);
        if (g.type === 'parcels' && criteria[r.domain] && model.fieldsOf(r.domain).some(f => f.k === 'parcelle')) { const s = await loadSheet(r.id), i = geo.info(g); await api.saveDetails(r.id, { ...(s.details || {}), parcelle: i.refs.slice(0, 400), surf_parcelle: i.m2 }); sheets.delete(r.id); }
        toast(g.type === 'parcels' ? 'Parcelles enregistrées.' : 'Tracé enregistré.'); select(r.id, false);
      });
    } });
  }
  $('#lineBtn').addEventListener('click', () => startDraw('line')); $('#areaBtn').addEventListener('click', () => startDraw('area'));
  $('#dlgForm').addEventListener('close', () => { if (!picking && !drawing) { pickedLatLng = null; pickedGeom = null; picks = []; pickedSketch = []; showPicked(); } });   // fermé sans envoyer : on retire le repère
  $('#cancelPick').addEventListener('click', cancelPicking);
  $('#gpsBtn').addEventListener('click', () => {
    const b = $('#gpsBtn'); b.disabled = true; b.textContent = 'Recherche…';     // le GPS peut prendre quelques secondes
    locate(ll => { if (!$('#dlgForm').open) return; pickedLatLng = ll; pickedGeom = null; formDirty = true; showPicked(); map.setView(ll, 18); }, () => { b.disabled = false; b.textContent = 'Ma position'; });
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && picking) { e.preventDefault(); setTimeout(cancelPicking, 0); } });   // après la touche : sinon Échap refermerait aussitôt le formulaire

  /* ========= Formulaire : signaler / modifier ========= */
  /* Adapte le formulaire à l'onglet : textes, types, importance et critères */
  function paintForm(domain, r, kept) {
    formDomain = domain; const d = domains[domain], keepCat = $('#fCat').value, keepSev = $('#fSev').value;
    $('#fDomBox').hidden = !isProj(domain) || !!r; $('#fDomain').innerHTML = PROJECTS.map(k => `<option value="${k}"${k === domain ? ' selected' : ''}>${esc(domains[k].label)}</option>`).join('');
    $('#fTitleLbl').textContent = d.titleLabel; $('#fTitle').placeholder = d.titleHint; $('#fSevLbl').textContent = d.sevLabel; $('#fCatLbl').textContent = d.catLabel;
    $('#fCat').innerHTML = '<option value="" disabled selected>Choisir…</option>' + Object.entries(d.cats).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('');
    $('#fSev').innerHTML = '<option value="" disabled selected>Choisir…</option>' + Object.keys(severities).map(k => { const s = sevOf(domain, k); return `<option value="${k}">${esc(s.label)} · ${esc(s.hint)}</option>`; }).join('');
    if (d.cats[keepCat]) $('#fCat').value = keepCat; if (keepSev) $('#fSev').value = keepSev;
    $('#fDesc').placeholder = d.descHint; $('#fSketchBox').hidden = !d.sketch;
    /* Voirie : lien avec un projet en cours, si la personne a accès aux projets */
    const pr = reports.filter(x => isProj(x.domain) && canSee(x) && (x.status !== 'resolved' || (r && r.project === x.id))).sort((a, b) => a.title.localeCompare(b.title, 'fr'));
    $('#fProjBox').hidden = domain !== 'voirie' || lvl('projet_muni') < 1 || !pr.length; $('#fProject').innerHTML = '<option value="">Aucun</option>' + pr.map(x => `<option value="${esc(x.id)}"${r && r.project === x.id ? ' selected' : ''}>${esc(x.title)} (${esc(domains[x.domain].label)})</option>`).join('');
    const s = r && sheets.get(r.id), v = kept || (s && s.details) || {};
    $('#critBox').innerHTML = (criteria[domain] || []).filter(g => !g.secret || user.sensitive).map(g => `<fieldset class="crits${g.secret ? ' is-secret' : ''}"><legend>${esc(g.title)}${g.secret ? secretTag : ''}</legend>${g.fields.map(f => {
      const id = 'c_' + f.k, raw = v[f.k], val = raw === undefined || Array.isArray(raw) ? '' : typeof raw === 'number' ? String(raw).replace('.', ',') : raw, lab = `<label for="${id}">${esc(f.label)}${f.type === 'm2' ? ' (m²)' : f.type === 'eur' ? ' (€)' : ''}</label>`;
      if (f.type === 'multi') return `<div class="field wide"><label id="${id}">${esc(f.label)}</label><div class="multi" role="group" aria-labelledby="${id}">${f.options.map(o => `<label class="check"><input type="checkbox" data-critm="${f.k}" value="${esc(o)}"${Array.isArray(raw) && raw.includes(o) ? ' checked' : ''}> <span>${esc(o)}</span></label>`).join('')}</div></div>`;
      const inp = f.type === 'select' ? `<select id="${id}" data-crit="${f.k}"><option value="">Non renseigné</option>${f.options.map(o => `<option${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : f.type === 'area' ? `<textarea id="${id}" data-crit="${f.k}" maxlength="900" placeholder="${esc(f.hint || '')}">${esc(val)}</textarea>`
        : `<input id="${id}" data-crit="${f.k}" type="${f.type === 'date' ? 'date' : 'text'}"${f.type === 'm2' || f.type === 'eur' ? ' inputmode="decimal"' : ''} maxlength="${f.max || 140}" placeholder="${esc(f.hint || '')}" value="${esc(val)}">`;
      return `<div class="field${f.type === 'area' ? ' wide' : ''}">${lab}${inp}${f.cadastre ? '<button class="linkbtn" type="button" id="cadFill">Remplir avec le cadastre et le PLU</button>' : ''}</div>`; }).join('')}</fieldset>`).join('');
    paintIcons(); paintMore();
  }
  /* Ce qui est saisi dans les critères, tel quel */
  function critValues() {
    const o = {}; document.querySelectorAll('#critBox [data-crit]').forEach(e => { if (e.value) o[e.dataset.crit] = e.value; });
    document.querySelectorAll('#critBox [data-critm]:checked').forEach(e => { (o[e.dataset.critm] = o[e.dataset.critm] || []).push(e.value); }); return o;
  }
  $('#fDomain').addEventListener('change', ev => { if (isProj(ev.target.value)) paintForm(ev.target.value, null, critValues()); });   // ce qui était déjà rempli reste rempli
  /* Numéro et surface de la parcelle sous le point choisi */
  $('#critBox').addEventListener('click', async ev => {
    const b = ev.target.closest('#cadFill'); if (!b) return; if (!pickedLatLng) return void toast('Choisis d’abord l’endroit sur la carte.', 'info');
    b.disabled = true;
    const at = pickedLatLng, box = $('#c_zone_plu'), plu = box ? geo.plu().then(d => { const z = geo.pluAt(d, at.lat, at.lng).zone; if (z) box.value = z.name; return z; }).catch(() => null) : null;
    if (pickedGeom && pickedGeom.type === 'parcels') { fillParcels(pickedGeom); const z = await plu; b.disabled = false; return void toast(geo.describe(pickedGeom) + (z ? `, zone ${z.name}.` : '.')); }
    try { const [p, z] = await Promise.all([geo.parcel(at.lat, at.lng), plu]); if (!p) return void toast(z ? `Zone ${z.name}. Pas de parcelle à cet endroit (rue ou domaine public).` : 'Pas de parcelle à cet endroit (rue ou domaine public).', 'info'); $('#c_parcelle').value = p.ref; if ($('#c_surf_parcelle') && p.surface) $('#c_surf_parcelle').value = p.surface; toast(`Parcelle ${p.ref} : ${p.surface.toLocaleString('fr-FR')} m²${z ? `, zone ${z.name}` : ''}.`); }
    catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
  });
  function openForm(r, { domain, at } = {}) {
    tools.stop(); drawing = false;
    editingId = r ? r.id : null; pending = null;
    $('#form').reset(); $('#formErr').textContent = ''; pickedIcon = r ? r.icon : null; picks = r ? r.points.map(x => ({ ...x })) : []; pickedSketch = r ? r.sketch : [];
    paintForm(r ? r.domain : domain || curDomain(), r);
    $('#formTitle').textContent = r ? (r.domain === 'voirie' ? 'Modifier le signalement' : 'Modifier la fiche') : domains[formDomain].add;
    $('#formLead').textContent = `Onglet « ${tabs[tabOf(formDomain)].label} ». ` + (r && r.hidden ? 'Cette fiche est masquée.' : 'Visible tout de suite par les personnes qui ont accès à cet onglet.');
    $('#formSubmit').textContent = r ? 'Enregistrer' : 'Envoyer';
    if (r) {
      $('#fTitle').value = r.title; $('#fCat').value = r.category; $('#fSev').value = String(r.severity);
      $('#fPlace').value = r.place; $('#fDesc').value = r.description; pickedLatLng = L.latLng(r.lat, r.lng); pickedGeom = r.geom;
      pickedAddress = r.address || null; geoKey = pickedLatLng.lat.toFixed(6) + ',' + pickedLatLng.lng.toFixed(6);
    } else { pickedLatLng = at ? L.latLng(at.lat, at.lng) : null; pickedGeom = null; pickedAddress = null; geoKey = ''; }
    autoPlace = ''; paintIcons(); paintSketch();
    clearPhoto(); keptPhotos = r ? r.photos.map(p => ({ ...p })) : []; drawPhotos();
    showPicked(); formDirty = false; $('#dlgForm').showModal(); $('#formTitle').focus();       // le titre, pas un champ : le clavier du téléphone ne cache pas la photo et la position
  }
  $('#btnAdd').addEventListener('click', () => addFiche());
  /* Fermer avec une saisie en cours : on demande d'abord, pour ne pas tout perdre sur une touche Échap */
  let formDirty = false;
  ['input', 'change'].forEach(t => $('#form').addEventListener(t, ev => { if (ev.target.id !== 'fPhoto') formDirty = true; }));
  async function leaveForm() {
    if (busy) return;
    if (!formDirty && !newPhotos.length) return $('#dlgForm').close();
    if (await ask({ title: 'Quitter sans enregistrer ?', text: 'Ce que tu as saisi sera perdu.', tone: 'warn', ok: 'Quitter', cancel: 'Continuer' })) $('#dlgForm').close();
  }
  $('#dlgForm').addEventListener('cancel', ev => { if (ev.target !== $('#dlgForm')) return; ev.preventDefault(); leaveForm(); });

  let photoJob = 0;
  function clearPhoto() {
    photoJob++; photoBusy = false;
    newPhotos.forEach(p => URL.revokeObjectURL(p.url)); newPhotos = []; keptPhotos = []; $('#fPhoto').value = ''; drawPhotos();
  }
  function drawPhotos() {
    const all = [...keptPhotos.map(p => ({ url: p.url, k: 'old', id: p.id })), ...newPhotos.map((p, i) => ({ url: p.url, k: 'new', id: String(i) }))];
    $('#photoGrid').innerHTML = all.map((p, i) => `<div class="pg-item"><img src="${esc(p.url)}" class="pg-img" alt="Aperçu de l’image ${i + 1}"><button type="button" class="pg-x" data-rm="${p.k}" data-pid="${esc(p.id)}" aria-label="Retirer l’image ${i + 1}">×</button></div>`).join('')
      + (photoBusy ? '<span class="hint pg-count">Préparation…</span>' : all.length ? `<span class="hint pg-count">${all.length} / ${MAX_PHOTOS}</span>` : '');
    $('#fPhoto').disabled = photoBusy || all.length >= MAX_PHOTOS;
  }
  $('#photoGrid').addEventListener('click', ev => {
    const b = ev.target.closest('[data-rm]'); if (!b) return;
    if (b.dataset.rm === 'old') keptPhotos = keptPhotos.filter(p => p.id !== b.dataset.pid);
    else { const i = Number(b.dataset.pid); if (newPhotos[i]) { URL.revokeObjectURL(newPhotos[i].url); newPhotos.splice(i, 1); } }
    drawPhotos();
  });
  $('#fPhoto').addEventListener('change', async ev => {
    const files = [...(ev.target.files || [])]; ev.target.value = ''; if (!files.length || photoBusy) return;
    const job = ++photoJob, room = () => MAX_PHOTOS - keptPhotos.length - newPhotos.length, notes = [];
    const add = blob => newPhotos.push({ blob, url: URL.createObjectURL(blob) });
    photoBusy = true; $('#formErr').textContent = ''; drawPhotos();
    try {
      for (const f of files) {
        if (room() <= 0) { notes.push(`${MAX_PHOTOS} images au maximum : les suivantes n’ont pas été ajoutées.`); break; }
        if (utils.isPdf(f)) {
          const r = await utils.pdfToImages(f, room()); if (job !== photoJob) return;    // formulaire fermé entre-temps
          r.blobs.slice(0, room()).forEach(add);
          if (r.total > r.blobs.length) notes.push(`Ce PDF a ${r.total} pages : ${r.blobs.length > 1 ? `seules les ${r.blobs.length} premières ont été gardées` : 'seule la première a été gardée'}.`);
        } else { const blob = await utils.compressImage(f); if (job !== photoJob) return; add(blob); }
        drawPhotos();
      }
    } catch (e) { if (job === photoJob) notes.push(e.message); }
    finally { if (job === photoJob) { photoBusy = false; $('#formErr').textContent = notes.join(' '); drawPhotos(); } }
  });

  let formDetails = null;                                                // critères saisis, ou null si cet onglet n'en a pas
  async function persist(data) {
    const blobs = newPhotos.map(p => p.blob), wasEdit = !!editingId;
    const removed = wasEdit ? (reports.find(x => x.id === editingId)?.photos || []).filter(p => !keptPhotos.some(k => k.id === p.id)).map(p => p.id) : [];
    let r = wasEdit ? await api.updateReport(editingId, data) : await api.createReport(data);
    replace(r); if (!wasEdit) { myIds.add(r.id); if (votes(r.domain)) myVotes.set(r.id, 1); if (tab === 'projets' && sub && sub !== r.domain) sub = ''; }
    const crit = formDetails, had = sheets.get(r.id);
    if (crit && (Object.keys(crit).length || (had && had.details))) {
      try { await api.saveDetails(r.id, crit); } catch (e) { editingId = r.id; $('#dlgDup').close(); render(); throw new Error('La fiche est enregistrée, mais pas les critères. Touche encore « ' + $('#formSubmit').textContent + ' » pour réessayer.'); }   // rien n'est perdu : le formulaire reste ouvert
    }
    sheets.delete(r.id);
    if (!wasEdit && !visible().some(x => x.id === r.id)) { clearFilters(); renderChips(); }   // un filtre cacherait le nouveau signalement
    closeAll();
    let msg = (wasEdit ? 'Modifications enregistrées.' : r.domain === 'voirie' ? 'Merci ! Ton signalement est enregistré.' : 'Fiche enregistrée.'), failed = 0;
    for (const id of removed) { try { r = await api.removePhoto(r.id, id); replace(r); } catch { failed++; } }   // les photos sont traitées après : un échec ne perd pas le signalement
    for (const blob of blobs) { try { r = await api.addPhoto(r.id, await api.uploadPhoto(blob)); replace(r); } catch (e) { failed++; } }
    if (failed) msg += ` ${failed} image${failed > 1 ? 's n’ont' : ' n’a'} pas pu être envoyée${failed > 1 ? 's' : ''} ou retirée${failed > 1 ? 's' : ''}.`;
    toast(msg); select(r.id);
  }
  const closeAll = () => { $('#dlgDup').close(); $('#dlgForm').close(); clearPhoto(); pickedLatLng = null; pickedGeom = null; picks = []; pickedSketch = []; showPicked(); };

  $('#form').addEventListener('submit', ev => {
    ev.preventDefault();
    const fd = new FormData(ev.target), err = $('#formErr'); err.textContent = '';
    if (fd.get('website')) return;                                                // piège anti-robots
    if (photoBusy) { err.textContent = 'Tes fichiers sont en cours de préparation…'; return; }
    const v = model.validate({
      domain: formDomain, geom: pickedGeom, icon: pickedIcon, points: picks, sketch: domains[formDomain].sketch ? pickedSketch : [],
      project: $('#fProjBox').hidden ? (reports.find(x => x.id === editingId) || {}).project : $('#fProject').value,
      title: fd.get('title'), category: fd.get('category'), severity: fd.get('severity'), place: fd.get('place'),
      description: fd.get('description'), lat: pickedLatLng && pickedLatLng.lat, lng: pickedLatLng && pickedLatLng.lng
    });
    if (v.error) { err.textContent = v.error; return; }
    const cr = criteria[formDomain] ? model.details(formDomain, critValues(), true) : null;
    if (cr && cr.error) { err.textContent = cr.error; return; } formDetails = cr ? cr.data : null;
    guarded(async () => {
      const [dups] = await Promise.all([editingId || !votes(formDomain) ? [] : api.nearby(v.data.lat, v.data.lng, config.DUP_RADIUS_M, formDomain), addrJob]);   // on laisse l'adresse finir d'arriver
      const ad = model.text(pickedAddress, 'address'); v.data.address = ad.ok ? ad.value || null : null;
      if (!editingId) {                                                            // doublon ? on prévient d'abord
        if (dups.length) { pending = v.data; return showDup(dups); }
      }
      await persist(v.data);
    }, 'Envoi impossible.').then(() => {});
  });

  /* ========= Doublons ========= */
  function showDup(dups) {
    $('#dupList').innerHTML = dups.map(d =>
      `<div class="dup-item ${catClass(d)}"><div><b>${esc(d.title)}</b><span>${esc(catOf(d).label)} · ${esc(d.place)} · à ${Number(d.distance) || 0} m · ${Number(d.up) || 0} avis</span></div>
       <button class="btn small primary" type="button" data-same="${esc(d.id)}">C'est le même</button></div>`).join('');
    const v = formDomain === 'voirie'; $('#dupTitle').textContent = v ? 'Déjà signalé ici ?' : 'Déjà une fiche ici ?';
    $('#dupLead').textContent = v ? 'Un signalement existe tout près. C’est peut-être le même problème : dans ce cas, confirme-le plutôt que d’en créer un second, ça renforce sa fiabilité.' : 'Une fiche existe tout près. C’est peut-être le même bâtiment : dans ce cas, confirme-la plutôt que d’en créer une seconde.';
    $('#dlgDup').showModal();
  }
  $('#dupList').addEventListener('click', ev => {
    const b = ev.target.closest('[data-same]'); if (!b || !isUuid(b.dataset.same)) return;
    guarded(async () => {
      replace(await api.vote(b.dataset.same, 1)); myVotes.set(b.dataset.same, 1); closeAll();
      toast('Merci ! Ton avis a été ajouté à la fiche existante.'); render(); select(b.dataset.same);
    }, 'Impossible de confirmer.');
  });
  $('#dupNew').addEventListener('click', () => guarded(async () => { if (pending) await persist(pending); }, 'Envoi impossible.'));
  $('#dupCancel').addEventListener('click', () => $('#dlgDup').close());

  /* ========= Œil : afficher / masquer le mot de passe ========= */
  document.querySelectorAll('input[type=password]').forEach(inp => {
    const box = document.createElement('div'), b = document.createElement('button');
    box.className = 'pw'; b.type = 'button'; b.className = 'pw-eye'; b.setAttribute('aria-controls', inp.id);
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/><path class="bar-off" d="M4 4l16 16"/></svg>';
    const show = on => { inp.type = on ? 'text' : 'password'; b.classList.toggle('on', on); b.title = on ? 'Masquer le mot de passe' : 'Afficher le mot de passe'; b.setAttribute('aria-label', b.title); };
    inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('autocorrect', 'off'); inp.spellcheck = false;
    inp.replaceWith(box); box.append(inp, b); show(false);
    b.addEventListener('mousedown', ev => ev.preventDefault());            // le champ garde le curseur (et le clavier du téléphone reste ouvert)
    b.addEventListener('click', () => show(inp.type === 'password'));
    inp.form.addEventListener('submit', () => show(false));                // toujours remasqué à l'envoi…
    const dlg = inp.closest('dialog'); if (dlg) dlg.addEventListener('close', () => show(false));    // …et à la fermeture de la fenêtre
  });

  /* ========= Compte ========= */
  const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
  function paintAccount() {
    user = api.user();
    $('#accInfo').textContent = `Connecté : ${user.email || ''}${isAdmin() ? ' · administrateur' : ''}`; $('#myName').value = user.name || '';
    $('#btnAdminFromAcc').hidden = !isAdmin(); $('#accData').hidden = !user.id; $('#btnDeleteMe').textContent = 'Supprimer mon compte';
  }
  function setTab(login) {
    $('#signupForm').hidden = login; $('#signupCodeForm').hidden = true; $('#loginForm').hidden = !login;
    $('#tabSignup').setAttribute('aria-pressed', String(!login)); $('#tabLogin').setAttribute('aria-pressed', String(login));
  }
  $('#btnAccount').addEventListener('click', () => { paintAccount(); $('#accErr').textContent = ''; $('#dlgAccount').showModal(); $('#accTitle').focus(); });
  $('#nameForm').addEventListener('submit', ev => {
    ev.preventDefault(); const n = model.text($('#myName').value, 'place'); if (!n.ok || n.value.length < 2 || n.value.length > 40) return void ($('#accErr').textContent = 'Nom : 2 à 40 caractères, sans < ni >.');
    $('#accErr').textContent = ''; guarded(async () => { await api.setName(n.value); user = api.user(); toast('Nom enregistré.'); });
  });
  $('#tabSignup').addEventListener('click', () => setTab(false));
  $('#tabLogin').addEventListener('click', () => setTab(true));

  $('#signupForm').addEventListener('submit', ev => {
    ev.preventDefault(); const err = $('#signupErr'); err.textContent = '';
    const email = $('#sEmail').value.trim(), pw = $('#sPass').value, nm = model.text($('#sName').value, 'place');
    if (!EMAIL.test(email)) return void (err.textContent = 'Adresse e-mail invalide.');
    if (pw.length < 10) return void (err.textContent = 'Mot de passe : 10 caractères minimum.');
    if (pw.toLowerCase() === email.toLowerCase()) return void (err.textContent = 'Le mot de passe ne doit pas être ton e-mail.');
    if (!nm.ok || nm.value.length < 2) return void (err.textContent = 'Écris ton prénom et ton nom (2 à 40 caractères, sans < ni >).');
    if (!$('#sTerms').checked) return void (err.textContent = 'Coche la case pour accepter les conditions et la politique de confidentialité.');
    guarded(async () => {
      const r = await api.signUp({ email, password: pw, displayName: nm.value.slice(0, 40) });
      $('#sPass').value = '';
      if (r.needsConfirmation) {                       // on reste dans la fenêtre : saisie du code reçu par e-mail
        $('#scTxt').textContent = `Presque fini ! Un code vient d’être envoyé à ${r.email} (regarde aussi tes spams). Saisis-le pour activer ton compte.`;
        $('#scCode').value = ''; $('#scErr').textContent = '';
        $('#signupForm').hidden = true; $('#signupCodeForm').hidden = false; $('#scCode').focus();
        return;
      }
      await loadAll(); if (api.user().member) toast('Compte créé.');
    }, 'Création impossible.').then(() => { if (busy === false) { /* erreurs déjà affichées par toast */ } });
  });

  $('#signupCodeForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api.confirmSignup($('#scCode').value.trim()); await loadAll(); setTab(true); if (api.user().member) toast('Compte activé, bienvenue !'); }
    catch (e) { $('#scErr').textContent = (e && e.message) || 'Code incorrect ou expiré.'; }
  });
  $('#scLater').addEventListener('click', () => { setTab(true); toast('Tu pourras aussi activer ton compte avec le bouton du mail.', 'info'); });

  $('#loginForm').addEventListener('submit', ev => {
    ev.preventDefault(); const err = $('#loginErr'); err.textContent = '';
    const email = $('#lEmail').value.trim(), pw = $('#lPass').value;
    if (!EMAIL.test(email) || !pw) return void (err.textContent = 'Renseigne ton e-mail et ton mot de passe.');
    guarded(async () => { await api.signIn({ email, password: pw }); $('#lPass').value = ''; await loadAll(); });
  });
  $('#btnForgot').addEventListener('click', () => {
    const email = $('#lEmail').value.trim(); if (!EMAIL.test(email)) return void ($('#loginErr').textContent = 'Écris ton e-mail ci-dessus d’abord.');
    guarded(async () => { await api.resetPassword(email); toast('Si un compte existe, un e-mail vient d’être envoyé.'); });
  });
  $('#btnLogout').addEventListener('click', () => guarded(async () => { await api.signOut(); $('#dlgAccount').close(); setHash(null); showTab('accueil'); setTab(true); await loadAll(); toast('Déconnecté.'); }));
  $('#btnMine').addEventListener('click', () => {
    showTab('accueil');
    filter.mine = true; renderChips(); render(); $('#dlgAccount').close(); showList(); });

  $('#newPassForm').addEventListener('submit', ev => {
    ev.preventDefault(); const pw = $('#npPass').value;
    if (pw.length < 10) return void ($('#npErr').textContent = 'Mot de passe : 10 caractères minimum.');
    guarded(async () => { await api.updatePassword(pw); $('#npPass').value = ''; $('#dlgNewPass').close(); toast('Mot de passe changé.'); });
  });
  api.onAuthChange(ev => { if (ev === 'PASSWORD_RECOVERY') { $('#npErr').textContent = ''; $('#dlgNewPass').showModal(); return; }
    if (starting) return;                                                  // le premier chargement est déjà en route
    const u = api.user(), same = u.id && ['id', 'email', 'role', 'member'].every(k => u[k] === lastWho[k]);
    if (ev === 'SIGNED_IN' && same && Date.now() - lastStart < 60e3) return;   // simple retour sur l'onglet, données fraîches : inutile de tout recharger
    loadAll().catch(() => {});
  });

  /* Changer d'e-mail ou de mot de passe : confirmé par un code reçu par e-mail, saisi sur le site */
  const sec = { mode: '', newMail: '' };
  const secStep = n => { document.querySelectorAll('#dlgSecure [data-step]').forEach(e => { e.hidden = e.dataset.step !== n; }); document.querySelectorAll('#dlgSecure .err').forEach(e => { e.textContent = ''; }); };
  const secErr = (n, e) => { $('#secErr' + n).textContent = (e && e.message) || 'Une erreur est survenue.'; };
  const maskMail = m => String(m || '').replace(/^(.{2}).*(@.*)$/, '$1•••$2');
  function openSecure(mode) {
    sec.mode = mode; sec.newMail = '';
    $('#secTitle').textContent = mode === 'pass' ? 'Changer mon mot de passe' : 'Changer mon e-mail';
    $('#secSendTxt').textContent = `Pour vérifier que c’est bien toi, nous envoyons un code à 6 chiffres à ${maskMail(user.email)}.`;
    ['#secCode', '#secPass', '#secMail', '#secMailCode'].forEach(i => { $(i).value = ''; });
    secStep('send'); $('#dlgSecure').showModal();
  }
  $('#btnChangeEmail').addEventListener('click', () => openSecure('email'));
  $('#btnChangePass').addEventListener('click', () => openSecure('pass'));
  const sendCode = async (errN, after) => { try { await api.sendCode(); after(); } catch (e) { secErr(errN, e); } };
  $('#secSend').addEventListener('click', () => sendCode(1, () => {
    $('#secCodeTxt').textContent = `Code envoyé à ${maskMail(user.email)} (regarde aussi tes spams). Il est valable quelques minutes.`; secStep('code'); $('#secCode').focus();
  }));
  $('#secResend').addEventListener('click', () => sendCode(2, () => { $('#secErr2').textContent = 'Nouveau code envoyé.'; }));
  $('#secCodeForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api.verifyCode($('#secCode').value.trim()); secStep(sec.mode === 'pass' ? 'newpass' : 'newmail'); $(sec.mode === 'pass' ? '#secPass' : '#secMail').focus(); }
    catch (e) { secErr(2, e); }
  });
  $('#secPassForm').addEventListener('submit', async ev => {
    ev.preventDefault(); const pw = $('#secPass').value;
    if (pw.length < 10) return void secErr(3, { message: 'Mot de passe : 10 caractères minimum.' });
    try { await api.updatePassword(pw); $('#secPass').value = ''; $('#dlgSecure').close(); toast('Mot de passe changé.'); } catch (e) { secErr(3, e); }
  });
  $('#secMailForm').addEventListener('submit', async ev => {
    ev.preventDefault(); const email = $('#secMail').value.trim();
    if (!EMAIL.test(email)) return void secErr(4, { message: 'Adresse e-mail invalide.' });
    if (email.toLowerCase() === String(user.email || '').toLowerCase()) return void secErr(4, { message: 'C’est déjà ton adresse actuelle.' });
    try {
      await api.changeEmail(email); sec.newMail = email;
      $('#secMailCodeTxt').textContent = `Un code vient d’être envoyé à ${email}. Saisis-le pour terminer (regarde aussi tes spams).`; secStep('mailcode'); $('#secMailCode').focus();
    } catch (e) { secErr(4, e); }
  });
  $('#secMailCodeForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api.confirmNewEmail(sec.newMail, $('#secMailCode').value.trim()); $('#dlgSecure').close(); await loadAll(); paintAccount(); toast('Adresse e-mail modifiée.'); }
    catch (e) { secErr(5, e); }
  });

  /* Apparence : automatique (réglage du système), clair ou sombre */
  const THEME = 'pith_theme';
  function applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode); else root.removeAttribute('data-theme');
    document.querySelectorAll('#themeSeg [data-theme-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeSet === (mode === 'light' || mode === 'dark' ? mode : 'auto'))));
    const dark = mode === 'dark' || (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    ['#metaTheme', '#metaThemeDark'].forEach(id => { const m = $(id); if (m) { m.content = dark ? '#121815' : '#2f4a3a'; m.media = mode === 'light' || mode === 'dark' ? 'all' : (id === '#metaTheme' ? '(prefers-color-scheme: light)' : '(prefers-color-scheme: dark)'); } });
  }
  $('#themeSeg').addEventListener('click', ev => {
    const b = ev.target.closest('[data-theme-set]'); if (!b) return;
    const mode = b.dataset.themeSet; mode === 'auto' ? utils.safeDel(localStorage, THEME) : utils.safeSet(localStorage, THEME, mode); applyTheme(mode);
  });
  applyTheme(utils.safeGet(localStorage, THEME));

  /* Droits RGPD : export et effacement */
  $('#btnExport').addEventListener('click', () => guarded(async () => {
    const data = await api.exportData();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'mes-donnees-pithiviers.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Fichier téléchargé.');
  }));
  $('#btnDeleteMe').addEventListener('click', () => guarded(async () => {
    const r = await ask({ title: 'Supprimer ton compte ?', text: 'Ton compte et tes données personnelles seront effacés. Tes fiches et tes commentaires restent à la commune, sans ton nom. Que faire de tes signalements de voirie ?', tone: 'danger', ok: 'Tout supprimer, signalements de voirie compris', extra: 'Garder mes signalements (sans mon nom)', cancel: 'Annuler' });
    if (!r) return; const withReports = r === true;
    await api.deleteAccount(withReports); $('#dlgAccount').close(); setHash(null); showTab('accueil'); setTab(true); await loadAll(); toast('Tes données ont été effacées.');
  }));


  /* ========= Boîte de confirmation (remplace confirm() du navigateur) ========= */
  const ASK_ICON = { danger: '🗑', warn: '⚠', info: 'ℹ' };
  function ask({ title, text, tone = 'info', ok = 'Confirmer', cancel = 'Annuler', extra = null }) {
    return new Promise(resolve => {
      const d = $('#dlgConfirm'); let done = false;
      $('#cfIcon').textContent = ASK_ICON[tone] || ASK_ICON.info; $('#cfIcon').dataset.tone = tone;
      $('#cfTitle').textContent = title; $('#cfText').textContent = text || '';
      const okb = $('#cfOk'), exb = $('#cfExtra'), cab = $('#cfCancel');
      okb.textContent = ok; okb.className = 'btn ' + (tone === 'danger' ? 'danger-solid' : 'primary');
      cab.textContent = cancel; exb.hidden = !extra; if (extra) exb.textContent = extra;
      const end = v => { if (done) return; done = true; d.removeEventListener('close', onClose); d.close(); resolve(v); };
      const onClose = () => end(false);
      okb.onclick = () => end(true); cab.onclick = () => end(false); exb.onclick = () => end('extra');
      d.addEventListener('close', onClose); d.showModal(); cab.focus();
    });
  }

  /* ========= Administration ========= */
  $('#btnAddr').addEventListener('click', () => guarded(async () => {
    const todo = reports.filter(r => !r.address); let ok = 0;
    if (!todo.length) return toast('Tous les signalements ont déjà une adresse.', 'info');
    const btn = $('#btnAddr'); btn.disabled = true;
    try {
      for (const [i, r] of todo.entries()) {
        btn.textContent = `Adresses… ${i + 1} / ${todo.length}`;
        const a = await utils.reverseAddress(r.lat, r.lng);
        if (a) { replace(await api.updateReport(r.id, { address: a })); ok++; }
        await new Promise(res => setTimeout(res, 250));            // l'API publique limite le rythme
      }
    } finally { btn.disabled = false; btn.textContent = 'Récupérer les adresses manquantes'; }
    render(); await renderAdmin(); toast(`${ok} adresse${ok > 1 ? 's' : ''} ajoutée${ok > 1 ? 's' : ''} sur ${todo.length}.`);
  }));
  /* Une longue liste s'affiche par morceaux : le bouton ajoute la suite */
  const moreBtn = (k, n) => n > admMax[k] ? `<button class="btn adm-more" type="button" data-more="${k}">Afficher la suite (${n - admMax[k]})</button>` : '';
  const inAdm = r => tabs[tab].domains.includes(r.domain);
  const STATES = {
    '': ['Toutes', () => true], open: ['Ouvertes', r => !r.hidden && r.status === 'open'], progress: ['En cours', r => !r.hidden && r.status === 'progress'],
    resolved: ['Réparées', r => !r.hidden && r.status === 'resolved'], hidden: ['Masquées', r => r.hidden]
  };
  const rowParts = r => {
    const d = domains[r.domain], alt = `Photo de « ${esc(r.title)} »`;
    return {
      thumbs: r.photos.map(ph => `<span class="athumb"><img class="photo" src="${esc(ph.url)}" alt="${alt}" referrerpolicy="no-referrer" loading="lazy"></span>`).join(''),
      state: [r.status === 'progress' ? `<span class="state-tag prog">${progWord(r)}</span>` : '', r.hidden ? '<span class="state-tag">Masquée</span>' : '', r.status === 'resolved' && r.resolvedBy === 'votes' ? '<span class="state-tag warn">Réparé d’après les votes : à vérifier</span>' : '', r.flags ? `<span class="state-tag warn">⚠ ${Number(r.flags)} alerte${r.flags > 1 ? 's' : ''}</span>` : ''].join(''),
      where: `${esc(r.place)}${r.address && r.address.toLowerCase() !== r.place.toLowerCase() ? ' — ' + esc(r.address) : ''}`,
      extra: `${!votes(r.domain) ? '' : ` · ${Number(r.up)}&nbsp;👍 ${Number(r.down)}&nbsp;👎`}${r.status === 'resolved' && r.domain === 'voirie' ? ` · suppression auto dans ${purgeIn(r)} h` : ''}`,
      desc: r.description ? `<p class="ai-desc">${esc(r.description)}</p>` : '<p class="ai-desc none">Pas de description.</p>',
      btns: `<div class="btns"><button class="btn small" type="button" data-show data-id="${esc(r.id)}">Afficher</button>${r.hidden ? `<button class="btn small primary" type="button" data-adm="unhide" data-id="${esc(r.id)}">Réafficher</button>`
      : `${d.noStatus ? '' : `${r.status === 'resolved' ? '' : statusBtn(r, 'data-adm', ` data-id="${esc(r.id)}"`)}<button class="btn small" type="button" data-adm="${r.status === 'resolved' ? 'reopen' : 'resolve'}" data-id="${esc(r.id)}">${r.status === 'resolved' ? 'Rouvrir' : esc(d.done)}</button>`}<button class="btn small" type="button" data-adm="hide" data-id="${esc(r.id)}">Masquer</button>${r.flags ? `<button class="btn small" type="button" data-adm="clear" data-id="${esc(r.id)}">Rien d’anormal</button>` : ''}`}
      <button class="btn small danger" type="button" data-adm="delete" data-id="${esc(r.id)}">Supprimer</button></div>`
    };
  };
  /* Carte complète : pour « À traiter », où il faut tout voir pour décider */
  const repRow = r => {
    const x = rowParts(r);
    return `<div class="admin-item ${catClass(r)}"><div class="ai-top"><div class="ai-main">
        <div class="tag-row"><span class="tag"><i></i>${esc(domains[r.domain].long)} · ${esc(catOf(r).label)}</span>${sevTag({ ...r, hidden: false })}${x.state}</div>
        <b class="ai-title">${esc(r.title)}</b>
        <span class="meta2">📍 ${x.where} · ${esc(ago(r.createdAt))}${x.extra}</span>
        ${x.desc}
      </div>${x.thumbs ? `<div class="ai-thumbs${r.photos.length > 1 ? ' multi' : ''}">${x.thumbs}${r.photos.length > 1 ? `<b class="acount" aria-hidden="true">${r.photos.length} photos</b>` : ''}</div>` : ''}</div>
      ${x.btns}</div>`;
  };
  /* Ligne repliée : pour « Fiches ». Un appui la déplie avec le détail et les boutons. */
  const slimRow = r => {
    const x = rowParts(r), first = r.photos.find(p => p.url);
    return `<details class="adm-row ${catClass(r)}" data-id="${esc(r.id)}"${r.id === admOpen ? ' open' : ''}><summary>
        ${first ? `<img class="mini" src="${esc(first.url)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : '<span class="mini none"><i></i></span>'}
        <span class="ar-main"><b>${esc(r.title)}</b><span class="meta2"><span class="ar-cat">${esc(kind(r))} · </span>${esc(r.place)} · ${esc(ago(r.createdAt))}</span><span class="ar-state${x.state ? '' : ' solo'}">${sevTag({ ...r, hidden: false }).replace('class="', 'class="on-tel ')}${x.state}</span></span>
        ${sevTag({ ...r, hidden: false }).replace('class="', 'class="on-pc ')}<svg class="ico chev" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></summary>
      <div class="ar-body"><span class="meta2"><span class="on-tel">${esc(kind(r))}<br></span>📍 ${x.where}${x.extra}</span>${x.desc}${x.thumbs ? `<div class="ar-photos">${x.thumbs}</div>` : ''}${x.btns}</div></details>`;
  };
  /* Statistiques : calculées dans le navigateur de l'admin à partir des signalements qu'il peut voir. */
  function renderStats() {
    const all = reports.filter(inAdm), voirie = tab === 'voirie', open = all.filter(r => r.status !== 'resolved' && !r.hidden), prog = open.filter(r => r.status === 'progress').length, done = all.filter(r => r.status === 'resolved');
    const since = d => all.filter(r => Date.now() - new Date(r.createdAt).getTime() < d * 864e5).length;
    const lags = done.map(r => (new Date(r.resolvedAt || r.updatedAt) - new Date(r.createdAt)) / 864e5).filter(x => x >= 0 && isFinite(x));
    const avg = lags.length ? (lags.reduce((a, b) => a + b, 0) / lags.length) : null;
    const kpi = (n, l) => `<div class="kpi"><b>${esc(n)}</b><span>${esc(l)}</span></div>`;
    const bars = (rows, max, cls) => rows.map(([l, n, c]) => `<div class="bar-row"><span>${esc(l)}</span><progress class="bar ${esc(c || cls || '')}" max="${Math.max(1, max)}" value="${n}"></progress><b>${n}</b></div>`).join('');
    const d = dom(), byCat = tab === 'accueil' ? myTabs().filter(k => k !== 'accueil').map(k => [tabs[k].short || tabs[k].label, open.filter(r => tabs[k].domains.includes(r.domain)).length, 'cat-' + tabs[k].tone]) : Object.entries(d.cats).map(([k, c]) => [c.label, open.filter(r => r.category === k).length, 'cat-' + tone(curDomain(), k)]);
    const bySev = Object.keys(severities).map(k => [sevOf(tab === 'accueil' ? '' : curDomain(), k).label, open.filter(r => r.severity === Number(k)).length, 'sevbar-' + Number(k)]);
    const streets = new Map(); open.forEach(r => { const k = r.place.toLowerCase(), s = streets.get(k) || [r.place, 0]; s[1]++; streets.set(k, s); });
    const top = [...streets.values()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l, n]) => [l, n, 'cat-autre']);
    const best = open.slice().sort((a, b) => (b.up - b.down) - (a.up - a.down)).slice(0, 3);
    const pl = (n, w) => w + (n > 1 ? 's' : ''), masked = all.filter(r => r.hidden).length;
    $('#adminStats').innerHTML = `<div class="kpis">${kpi(open.length, prog ? `${pl(open.length, 'ouvert')}, dont ${prog} ${voirie ? 'pris en charge' : 'en cours'}` : pl(open.length, 'ouvert'))}${kpi(done.length, voirie ? pl(done.length, 'réparé') + ' (dernières 24 h)' : pl(done.length, d.done.toLowerCase()))}${kpi(masked, pl(masked, 'masqué'))}${kpi(since(7), 'nouveaux (7 j)')}${kpi(since(30), 'nouveaux (30 j)')}${kpi(avg == null ? '–' : (avg < 1 ? '< 1' : Math.round(avg)) + ' j', voirie ? 'délai moyen avant réparé' : 'durée moyenne')}</div>
      <h4>Ouverts par ${tab === 'accueil' ? 'onglet' : 'type'}</h4>${bars(byCat, Math.max(...byCat.map(x => x[1])))}
      <h4>Ouverts par ${esc(d.sevLabel.toLowerCase())}</h4>${bars(bySev, Math.max(...bySev.map(x => x[1])))}
      <h4>${voirie ? 'Rues et lieux les plus touchés' : 'Lieux avec le plus de fiches'}</h4>${top.length ? bars(top, top[0][1]) : '<span class="hint">Pas encore de données.</span>'}
      ${!tabs[tab].domains.every(votes) ? '' : `<h4>Les plus confirmés</h4>${best.length ? best.map(r => `<div class="bar-row"><span>${esc(r.title)}</span><span class="hint">${esc(r.place)}</span><b>${r.up - r.down}</b></div>`).join('') : '<span class="hint">Pas encore de données.</span>'}`}`;
  }
  $('#btnPrint').addEventListener('click', () => {
    const open = reports.filter(r => inAdm(r) && !r.hidden && r.status !== 'resolved').sort(byPriority);
    $('#printSheet').innerHTML = `<h1>${esc(config.NAME)} · ${esc(tab === 'accueil' ? 'Toutes les fiches' : tabs[tab].label)}</h1><p>Liste du ${esc(new Date().toLocaleDateString('fr-FR'))} — ${plural(open.length, 'fiche')}</p>
      <table><thead><tr><th>${esc(dom().sevLabel)}</th><th>Type</th><th>Fiche</th><th>Lieu</th>${tabs[tab].domains.every(votes) ? '<th>Avis</th>' : ''}<th>Créée</th></tr></thead><tbody>${open.map(r =>
      `<tr><td>${esc(sevOf(r.domain, r.severity).label)}</td><td>${esc(kind(r))}</td><td><b>${esc(r.title)}</b>${r.status === 'progress' ? ` (${progWord(r).toLowerCase()})` : ''}${r.description ? '<br>' + esc(r.description) : ''}</td><td>${esc(r.place)}${r.address ? '<br>' + esc(r.address) : ''}<br><small>${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}</small></td>${tabs[tab].domains.every(votes) ? `<td>+${r.up} / −${r.down}</td>` : ''}<td>${esc(ago(r.createdAt))}</td></tr>`).join('')}</tbody></table>`;
    document.body.classList.add('printing'); $('#dlgAdmin').close();
    setTimeout(() => { window.print(); }, 50);
  });
  addEventListener('afterprint', () => { document.body.classList.remove('printing'); $('#printSheet').innerHTML = ''; });
  $('#btnCsv').addEventListener('click', () => {
    const head = ['id', 'onglet', 'titre', 'type', 'gravite', 'lieu', 'adresse', 'description', 'latitude', 'longitude', 'avis_confirmes', 'avis_infirmes', 'abus', 'statut', 'masque', 'photos', 'cree_le'];
    const rows = reports.map(r => [r.id, domains[r.domain].long, r.title, catOf(r).label, sevOf(r.domain, r.severity).label, r.place, r.address, r.description, r.lat, r.lng, r.up, r.down, r.flags, output.status({ ...r, hidden: false }).toLowerCase(), r.hidden ? 'oui' : 'non', r.photos.length, r.createdAt]);
    docs.save(output.csv([head, ...rows]), 'fiches-pithiviers.csv');
  });

  /* Personnes invitées : droits onglet par onglet, et infos sensibles */
  const RIGHTS = Object.keys(tabs).filter(k => k !== 'accueil').map(k => [tabs[k].right, tabs[k].short || tabs[k].label]), LEVELS = ['Rien', 'Lecture', 'Modification'];
  const lv = (r, k) => [1, 2].includes(Number((r || {})[k])) ? Number(r[k]) : 0;
  const rightsHtml = (r, sens, who) => `<div class="rights"><div class="r-all" role="group" aria-label="Tout régler d’un coup"><span>Tout mettre en :</span>${[1, 2, 0].map(n => `<button type="button" class="linkbtn" data-rall="${n}">${LEVELS[n].toLowerCase()}</button>`).join('')}</div>
      ${RIGHTS.map(([k, l]) => `<label><span>${esc(l)}</span><select data-right="${k}" aria-label="${esc(l + (who ? ', ' + who : ''))}">${LEVELS.map((t, n) => `<option value="${n}"${lv(r, k) === n ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`).join('')}
      <label class="check"><input type="checkbox" data-sens${sens ? ' checked' : ''}> <span><b>Voir les infos sensibles</b><small>Propriétaires, locataires, loyers, estimations, procédures</small></span></label></div>`;
  const readRights = box => ({ rights: Object.fromEntries([...box.querySelectorAll('[data-right]')].map(e => [e.dataset.right, lv({ x: e.value }, 'x')])), sensitive: box.querySelector('[data-sens]').checked });
  function rightsText(a) {
    const n = RIGHTS.filter(([k]) => lv(a.rights, k) > 0).length, m = RIGHTS.filter(([k]) => lv(a.rights, k) === 2).length;
    return (n ? `${n === RIGHTS.length ? 'Tous les onglets' : plural(n, 'onglet')}${m === n ? ' en modification' : m ? `, dont ${m} en modification` : ' en lecture'}` : 'Aucun onglet') + (a.sensitive ? ' · infos sensibles' : '');
  }
  let access = [], accOpen = '';
  function paintAccess() {
    const has = new Set(admUsers.map(u => String(u.email || '').toLowerCase()));
    $('#admAccessCount').textContent = access.length ? `(${access.length})` : '';
    $('#adminAccess').innerHTML = access.length ? access.slice(0, admMax.access).map(a => `<details class="adm-row acc" data-mail="${esc(a.email)}"${a.email === accOpen ? ' open' : ''}><summary><span class="ar-main"><b>${esc(a.email)}</b><span class="meta2">${esc(rightsText(a))}</span></span>${admUsers.length && !has.has(a.email) ? '<span class="state-tag">Pas encore inscrit</span>' : ''}<svg class="ico chev" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></summary>
        <div class="ar-body">${rightsHtml(a.rights, a.sensitive, a.email)}<div class="btns"><button class="btn small primary" type="button" data-saveacc="${esc(a.email)}">Enregistrer les droits</button><button class="btn small" type="button" data-invite="${esc(a.email)}">Prévenir par e-mail</button><button class="btn small danger" type="button" data-unaccess="${esc(a.email)}">Retirer l’accès</button></div></div></details>`).join('') + moreBtn('access', access.length)
      : '<p class="adm-none">Personne d’invité pour le moment : seuls les administrateurs voient le site.</p>';
  }
  async function renderAccess() {
    try { access = (await api.listAccess()).filter(a => EMAIL.test(a.email)); paintAccess(); }
    catch (e) { $('#adminAccess').innerHTML = `<span class="hint">${esc(e.message)}</span>`; }
  }
  $('#acRights').innerHTML = rightsHtml(Object.fromEntries(RIGHTS.map(([k]) => [k, 1])), false);
  $('#accessForm').addEventListener('submit', ev => {
    ev.preventDefault(); const mail = $('#acMail').value.trim().toLowerCase(), err = $('#acErr'); err.textContent = '';
    if (!EMAIL.test(mail) || mail.length > 254) return void (err.textContent = 'Adresse e-mail invalide.');
    if (access.some(a => a.email === mail)) { accOpen = mail; paintAccess(); return void (err.textContent = 'Cette personne est déjà invitée : change ses droits dans la liste plus bas.'); }
    const a = readRights($('#acRights')); if (!Object.values(a.rights).some(Boolean)) return void (err.textContent = 'Ouvre au moins un onglet.');
    guarded(async () => { await api.setAccess(mail, a.rights, a.sensitive); $('#acMail').value = ''; accOpen = mail; await renderAccess(); toast('Invitation enregistrée. Touche « Prévenir par e-mail » pour l’avertir.'); });
  });

  /* Ce qui attend une décision : contenus signalés et réparations annoncées par les votes */
  function todo() {
    const flag = reports.filter(r => r.flags > 0 || (!r.hidden && r.status === 'resolved' && r.resolvedBy === 'votes')); return { flag, n: flag.length };
  }
  const short = n => n > 99 ? '99+' : String(n);
  function paintBadge() {
    const n = isAdmin() ? todo().n : 0, t = n ? `Administration : ${n} chose${n > 1 ? 's' : ''} à traiter` : 'Administration';
    $('#admBadge').hidden = $('#admTodoCount').hidden = !n; $('#admBadge').textContent = $('#admTodoCount').textContent = short(n); $('#btnAdminOpen').title = t; $('#btnAdminOpen').setAttribute('aria-label', t);
  }
  function renderTodo() {
    const t = todo(), put = (box, list, count, k, rows, html) => {
      $(box).hidden = !rows.length; $(count).textContent = rows.length ? `(${rows.length})` : ''; $(list).innerHTML = rows.slice(0, admMax[k]).map(html).join('') + moreBtn(k, rows.length);
    };
    $('#admOk').hidden = t.n > 0;
    put('#admBoxFlagged', '#adminFlagged', '#admFlagCount', 'flag', t.flag, repRow);
  }
  function renderAdmDom() {                                              // les onglets du site, avec leur nombre de fiches
    $('#admDom').innerHTML = Object.entries(tabs).map(([k, t]) => `<button type="button" data-adom="${k}" aria-pressed="${k === tab}">${esc(k === 'accueil' ? 'Tout' : t.short || t.label)}<i>${reports.filter(r => t.domains.includes(r.domain)).length}</i></button>`).join('');
    const on = $('#admDom [aria-pressed=true]'), box = $('#admDom'); if (on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }
  function renderFiches() {
    const here = reports.filter(inAdm), q = plain(admQ.trim()), doneWord = dom().done + 'es';
    $('#admState').innerHTML = Object.entries(STATES).map(([k, [l, f]]) => `<option value="${k}"${k === admState ? ' selected' : ''}>${esc(k === 'resolved' ? doneWord : k === 'progress' && tab === 'voirie' ? 'Prises en charge' : l)} (${here.filter(f).length})</option>`).join('');
    const l = here.filter(STATES[admState][1]).filter(r => !q || matches(r, q)).sort(SORTS[admSort] || newest);
    $('#adminAll').innerHTML = l.length ? l.slice(0, admMax.all).map(slimRow).join('') + moreBtn('all', l.length)
      : `<p class="adm-none">${here.length ? (q ? `Rien ne correspond à « ${esc(admQ.trim())} ».` : 'Aucune fiche de ce genre ici.') + '<br><button class="btn small" type="button" data-admall>Tout afficher</button>' : 'Aucune fiche dans cet onglet.'}</p>`;
  }
  function paintUsers() {
    const q = plain(admUserQ.trim()), l = admUsers.filter(u => !q || plain((u.display_name || '') + ' ' + (u.email || '')).includes(q));
    $('#admUserCount').textContent = admUsers.length ? `(${admUsers.length})` : ''; $('#admUserSearch').hidden = admUsers.length < 6;
    $('#adminUsers').innerHTML = l.length ? l.slice(0, admMax.users).map(u => {
      const id = isUuid(u.id) ? u.id : '', self = id === user.id;
      return `<div class="admin-item"><div><b>${esc(u.display_name || 'Sans nom')}</b><span class="meta2">${esc(u.email || '')} · ${plural(Number(u.reports_count) || 0, 'fiche')}${u.role === 'admin' || access.some(a => a.email === String(u.email || '').toLowerCase()) ? '' : ' · <b class="no">sans invitation : ne voit rien</b>'}</span></div>
          <div class="btns"><select data-role="${esc(id)}" aria-label="Rôle"${self ? ' disabled' : ''}><option value="user"${u.role === 'user' ? ' selected' : ''}>Utilisateur</option><option value="admin"${u.role === 'admin' ? ' selected' : ''}>Administrateur</option></select>
          ${self ? '' : `<button class="btn small danger" type="button" data-deluser="${esc(id)}">Supprimer</button>`}</div></div>`;
    }).join('') + moreBtn('users', l.length) : `<span class="hint">${q ? 'Aucun compte ne correspond.' : 'Aucun compte.'}</span>`;
  }
  async function renderUsers() {
    try { admUsers = await api.adminListUsers(); paintUsers(); }
    catch (e) { $('#adminUsers').innerHTML = `<span class="hint">${esc(e.message || 'Liste indisponible.')}</span>`; }
  }
  /* Seule la section ouverte est redessinée : ça reste rapide même avec beaucoup de fiches */
  async function renderAdmin() {
    paintBadge();
    document.querySelectorAll('#admTabs [data-sec]').forEach(b => { const on = b.dataset.sec === admSec; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; $('#admS-' + b.dataset.sec).hidden = !on; });
    $('#admDom').hidden = admSec !== 'fiches' && admSec !== 'bilan'; if (!$('#admDom').hidden) renderAdmDom();
    if (admSec === 'todo') renderTodo(); else if (admSec === 'fiches') renderFiches(); else if (admSec === 'bilan') renderStats();
    else { await Promise.all([renderAccess(), renderUsers()]); paintAccess(); if (admUsers.length) paintUsers(); }   // chaque liste a besoin de l'autre
  }
  function goSec(k) { if (!['todo', 'fiches', 'bilan', 'acces'].includes(k)) return; admSec = k; renderAdmin(); $('#admBody').scrollTop = 0; }
  /* Ouverture : ce qui attend d'abord, sinon les fiches. Au retour d'une fiche (« Afficher »), on retrouve sa place. */
  function openAdmin(sec, state) {
    const back = sec ? null : admBack; admBack = null;
    if (back === null) {
      admSec = sec || (todo().n ? 'todo' : 'fiches'); admMax = { ...ADM_STEP }; admOpen = accOpen = ''; admQ = admUserQ = ''; admState = STATES[state] ? state : ''; $('#admSearch').value = $('#admUserSearch').value = '';
    }
    if (!$('#dlgAdmin').open) $('#dlgAdmin').showModal();
    renderAdmin(); $('#admBody').scrollTop = back || 0; api.cleanDocs().catch(() => {});
  }
  $('#admTabs').addEventListener('click', ev => { const b = ev.target.closest('[data-sec]'); if (b) goSec(b.dataset.sec); });
  $('#admTabs').addEventListener('keydown', ev => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (!d) return; ev.preventDefault();
    const l = [...document.querySelectorAll('#admTabs [data-sec]')], b = l[(l.findIndex(x => x.dataset.sec === admSec) + d + l.length) % l.length]; goSec(b.dataset.sec); b.focus();
  });
  $('#admDom').addEventListener('click', ev => {
    const b = ev.target.closest('[data-adom]'); if (!b || !tabs[b.dataset.adom] || (b.dataset.adom === tab && !sub)) return;
    tools.stop(); showTab(b.dataset.adom); frameTab(); admMax.all = ADM_STEP.all; admOpen = ''; renderAdmin();
    const on = $('#admDom [aria-pressed=true]'); if (on) on.focus({ preventScroll: true });
  });
  const refilter = () => { admMax.all = ADM_STEP.all; admOpen = ''; renderFiches(); };
  $('#admSearch').addEventListener('input', ev => { admQ = ev.target.value; refilter(); });
  $('#admSort').addEventListener('change', ev => { admSort = SORTS[ev.target.value] ? ev.target.value : 'recent'; refilter(); });
  $('#admState').addEventListener('change', ev => { admState = STATES[ev.target.value] ? ev.target.value : ''; refilter(); });
  $('#admUserSearch').addEventListener('input', ev => { admUserQ = ev.target.value; admMax.users = ADM_STEP.users; paintUsers(); });
  /* Une seule fiche dépliée à la fois */
  $('#adminAccess').addEventListener('toggle', ev => { const d = ev.target; if (d.matches && d.matches('details.acc')) { if (d.open) { accOpen = d.dataset.mail; $('#adminAccess').querySelectorAll('details[open]').forEach(o => { if (o !== d) o.open = false; }); } else if (accOpen === d.dataset.mail) accOpen = ''; } }, true);
  $('#adminAll').addEventListener('toggle', ev => {
    const d = ev.target; if (!d.matches || !d.matches('details.adm-row')) return;
    if (d.open) { admOpen = d.dataset.id; $('#adminAll').querySelectorAll('details[open]').forEach(o => { if (o !== d) o.open = false; }); d.scrollIntoView({ block: 'nearest' }); }
    else if (admOpen === d.dataset.id) admOpen = '';
  }, true);
  $('#btnAdminOpen').addEventListener('click', () => openAdmin());
  $('#btnAdminFromAcc').addEventListener('click', () => { $('#dlgAccount').close(); openAdmin(); });

  $('#dlgAdmin').addEventListener('click', ev => {
    const mo = ev.target.closest('[data-more]');
    if (mo) { const k = mo.dataset.more; if (!ADM_STEP[k]) return; admMax[k] += ADM_STEP[k]; return k === 'users' ? paintUsers() : k === 'access' ? paintAccess() : void renderAdmin(); }
    const ra = ev.target.closest('[data-rall]'); if (ra) { ra.closest('.rights').querySelectorAll('[data-right]').forEach(e => { e.value = ra.dataset.rall; }); return; }
    const sv = ev.target.closest('[data-saveacc]');
    if (sv) return void guarded(async () => { const a = readRights(sv.closest('details')); await api.setAccess(sv.dataset.saveacc, a.rights, a.sensitive); accOpen = sv.dataset.saveacc; await renderAccess(); toast('Droits enregistrés.'); });
    if (ev.target.closest('[data-admall]')) { admQ = admState = ''; $('#admSearch').value = ''; return refilter(); }
    const sh = ev.target.closest('[data-show]');                       // « Afficher » : on va sur le point et on ouvre sa fiche
    if (sh) { const id = sh.dataset.id; if (!isUuid(id)) return; admBack = $('#admBody').scrollTop; $('#dlgAdmin').close(); select(id); return; }
    const un = ev.target.closest('[data-unaccess]'), iv = ev.target.closest('[data-invite]');
    if (un) return void guarded(async () => { const m = un.dataset.unaccess; if (!await ask({ title: 'Retirer cet accès ?', text: `${m} ne verra plus rien du site, dès maintenant. Son compte n’est pas supprimé.`, tone: 'warn', ok: 'Retirer' })) return; await api.removeAccess(m); await renderAccess(); toast('Accès retiré.'); });
    if (iv) {
      const a = document.createElement('a'), m = iv.dataset.invite, here = location.origin + location.pathname;
      a.href = `mailto:${encodeURIComponent(m).replace('%40', '@')}?subject=${encodeURIComponent('Invitation : ' + config.NAME)}&body=${encodeURIComponent(`Bonjour,\r\n\r\nVous êtes invité sur « ${config.NAME} », la carte partagée de la ville.\r\n\r\n1. Ouvrez ${here}\r\n2. Touchez « Créer mon compte ».\r\n3. Utilisez cette adresse e-mail comme identifiant : ${m}\r\n4. Choisissez un mot de passe différent de celui de votre messagerie et de votre compte de la mairie.\r\n5. Saisissez le code reçu par e-mail.\r\n\r\nCordialement,`)}`; return a.click();
    }
    const a = ev.target.closest('[data-adm]'), du = ev.target.closest('[data-deluser]');
    if (!a && !du) return;
    guarded(async () => {
      if (du) {
        if (!isUuid(du.dataset.deluser)) return;
        const r = await ask({ title: 'Supprimer ce compte ?', text: 'Le compte, son invitation et ses données personnelles seront effacés. Ses fiches et ses commentaires restent, sans son nom. Que faire de ses signalements de voirie ?', tone: 'danger', ok: 'Tout supprimer, signalements de voirie compris', extra: 'Garder ses signalements (sans son nom)' });
        if (!r) return;
        await api.adminDeleteUser(du.dataset.deluser, r === true);
        await loadAll();
      } else {
        const id = a.dataset.id, act = a.dataset.adm; if (!isUuid(id)) return;
        if (act === 'delete') { if (!await ask({ title: 'Supprimer cette fiche ?', text: 'Elle sera supprimée définitivement, avec ses photos et ses documents. Pour seulement la cacher, utilise « Masquer ».', tone: 'danger', ok: 'Supprimer' })) return; await api.deleteReport(id); }
        else if (act === 'clear') {                                      // alerte sans fondement : la base remet le compteur à zéro au réaffichage
          await api.updateReport(id, { hidden: true }); replace(await api.updateReport(id, { hidden: false })); toast('Alertes effacées, la fiche reste visible.');
        }
        else replace(await api.updateReport(id, act === 'hide' ? { hidden: true } : act === 'unhide' ? { hidden: false } : { status: STATUS_OF[act] || 'open' }));
        await loadAll();
      }
      await renderAdmin();
    });
  });
  $('#dlgAdmin').addEventListener('change', ev => {
    const s = ev.target.closest('[data-role]'); if (!s || !isUuid(s.dataset.role)) return;
    guarded(async () => {
      const up = s.value === 'admin';
      try {
        if (await ask({ title: up ? 'Donner tous les droits à ce compte ?' : 'Retirer les droits d’administrateur ?', text: up ? 'Il pourra tout voir, infos sensibles comprises, tout modifier et supprimer, et gérer les invitations.' : 'Il ne verra plus que les onglets ouverts par son invitation. Sans invitation, il ne verra plus rien.', tone: 'warn', ok: up ? 'Nommer administrateur' : 'Retirer les droits' })) {
          await api.adminSetRole(s.dataset.role, up ? 'admin' : 'user'); toast('Rôle mis à jour.');
        }
      } finally { await renderAdmin(); }                                  // annulé ou refusé : la liste réaffiche le vrai rôle
    });
  });

  /* ========= Divers ========= */
  document.querySelectorAll('dialog').forEach(d => {
    // Clic à côté = fermer, sauf dans les fenêtres où on écrit (un doigt qui glisse ferait tout perdre).
    const typing = ['dlgForm', 'dlgAccount', 'dlgMail', 'dlgText'].includes(d.id);
    d.addEventListener('click', ev => { if ((ev.target === d && !typing) || ev.target.closest('[data-close]')) d.id === 'dlgForm' ? leaveForm() : d.close(); });
  });

  /* ========= Photo en grand au clic (avec flèches s'il y a plusieurs photos) ========= */
  let lbList = [], lbIdx = 0;
  const okSrc = src => /^(https:|blob:|data:image\/)/.test(src || '');
  function lbShow(i) {
    const im = lbList[i]; if (!im || !okSrc(im.src)) return;
    lbZoom(false); lbIdx = i; $('#bigPhoto').src = im.src; $('#bigPhoto').alt = im.alt || 'Photo';
    $('#lbPrev').hidden = i <= 0; $('#lbNext').hidden = i >= lbList.length - 1;     // flèche gauche : s'il y a des photos à gauche ; droite : à droite
    $('#lbCount').hidden = lbList.length < 2; $('#lbCount').textContent = `${i + 1} / ${lbList.length}`;
  }
  /* Agrandir : un clic sur l'image (ou le bouton +) la grossit 2,5 fois à l'endroit touché ; on la fait ensuite glisser. */
  function lbZoom(on, cx, cy) {
    const d = $('#dlgPhoto'), v = $('#lbView'), im = $('#bigPhoto'), b = $('#lbZoom'), was = d.classList.contains('zoomed');
    const label = on ? 'Réduire' : 'Agrandir'; b.classList.toggle('on', on); b.title = label; b.setAttribute('aria-label', label);
    if (on === was) return;
    if (!on) { d.classList.remove('zoomed'); im.style.width = ''; return; }
    const r = im.getBoundingClientRect(); if (!r.width) return;
    const fx = cx == null ? .5 : (cx - r.left) / r.width, fy = cy == null ? .5 : (cy - r.top) / r.height, w = r.width * 2.5, h = r.height * 2.5;
    d.classList.add('zoomed'); im.style.width = Math.round(w) + 'px';
    v.scrollLeft = fx * w - v.clientWidth / 2; v.scrollTop = fy * h - v.clientHeight / 2;
  }
  const lbZoomed = () => $('#dlgPhoto').classList.contains('zoomed');
  $('#lbZoom').addEventListener('click', () => lbZoom(!lbZoomed()));
  let lbDrag = null, lbMoved = false;                                       // à la souris : glisser pour se déplacer (au doigt, le défilement du téléphone suffit)
  $('#lbView').addEventListener('pointerdown', ev => { lbMoved = false; if (ev.pointerType !== 'mouse' || ev.button || !lbZoomed()) return; const v = $('#lbView'); lbDrag = { x: ev.clientX, y: ev.clientY, l: v.scrollLeft, t: v.scrollTop }; ev.preventDefault(); });
  addEventListener('pointermove', ev => { if (!lbDrag) return; const dx = ev.clientX - lbDrag.x, dy = ev.clientY - lbDrag.y; if (Math.abs(dx) + Math.abs(dy) > 5) lbMoved = true; $('#lbView').scrollLeft = lbDrag.l - dx; $('#lbView').scrollTop = lbDrag.t - dy; });
  addEventListener('pointerup', () => { lbDrag = null; });
  $('#bigPhoto').addEventListener('click', ev => { if (lbMoved) { lbMoved = false; return; } lbZoom(!lbZoomed(), ev.clientX, ev.clientY); });
  const lbMove = d => { if ($('#dlgPhoto').open && lbList[lbIdx + d]) lbShow(lbIdx + d); };
  document.addEventListener('click', ev => {
    const im = ev.target.closest && ev.target.closest('img.photo, .photo-item img, img.pg-img');
    if (!im || !okSrc(im.src)) return;
    const box = im.closest('.gallery, .ai-thumbs, .photo-grid');
    lbList = box ? [...box.querySelectorAll('img.photo, img.pg-img')].filter(x => okSrc(x.src)) : [im];
    lbShow(Math.max(0, lbList.indexOf(im)));
    $('#dlgPhoto').showModal();
  });
  $('#lbPrev').addEventListener('click', () => lbMove(-1));
  $('#lbNext').addEventListener('click', () => lbMove(1));
  $('#dlgPhoto').addEventListener('keydown', ev => { if (ev.key === 'ArrowLeft') { lbMove(-1); ev.preventDefault(); } else if (ev.key === 'ArrowRight') { lbMove(1); ev.preventDefault(); } });
  let lbX = null;   // balayage au doigt
  $('#dlgPhoto').addEventListener('touchstart', ev => { lbX = lbZoomed() || ev.touches.length > 1 ? null : ev.touches[0].clientX; }, { passive: true });
  $('#dlgPhoto').addEventListener('touchend', ev => { if (lbX == null) return; const dx = ev.changedTouches[0].clientX - lbX; lbX = null; if (Math.abs(dx) > 50) lbMove(dx < 0 ? 1 : -1); }, { passive: true });
  $('#dlgPhoto').addEventListener('close', () => { lbZoom(false); $('#bigPhoto').removeAttribute('src'); lbList = []; });

  /* ========= Pages légales en fenêtre par-dessus le site ========= */
  const LEGAL_OK = /^legal\/(mentions-legales|confidentialite|cgu|cookies)\.html$/;
  const legalCache = {};
  document.addEventListener('click', async ev => {
    const a = ev.target.closest && ev.target.closest('a[href^="legal/"]');
    if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
    const href = a.getAttribute('href');
    if (!LEGAL_OK.test(href)) return;
    ev.preventDefault();
    try {
      if (!legalCache[href]) {
        const r = await fetch(href, { credentials: 'omit' });
        if (!r.ok) throw new Error('http');
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        const main = doc.querySelector('main.legal'); if (!main) throw new Error('nomain');
        main.querySelectorAll('.back').forEach(n => n.remove());
        legalCache[href] = main;
      }
      const body = $('#legalBody');
      body.replaceChildren(document.importNode(legalCache[href], true));
      const dlg = $('#dlgLegal');
      if (!dlg.open) dlg.showModal();
      body.scrollTop = 0;
    } catch (e) { console.warn('legal', e); location.href = href; }
  });

  /* ========= Aide (à la première visite, puis via le bouton « ? ») ========= */
  const HELP_ALL = [
    { t: 'Toute la ville d’un coup d’œil', html: `<div class="help-art help-tabs">${Object.keys(tabs).filter(k => k !== 'accueil').map(k => `<span class="cat-${tabs[k].tone}"><i>${glyph(domains[tabs[k].domains[0]].icon)}</i>${esc(tabs[k].short || tabs[k].label)}</span>`).join('')}</div>
      <p>L’<b>Accueil</b> montre les fiches de tous tes onglets sur une seule carte. Filtre par onglet, par date ou par urgence. Chaque onglet a ensuite sa propre carte et sa propre liste.</p><p>Tu ne vois que les onglets ouverts pour toi par un administrateur.</p>` },
    { t: 'Ajouter une fiche', html: `<div class="help-art steps3"><div><b>1</b><span>Bouton ＋ en haut, ou clic droit sur la carte</span></div><div><b>2</b><span>Place un ou plusieurs repères, ou une zone</span></div><div><b>3</b><span>Remplis et enregistre</span></div></div>
      <p>Choisis la forme du repère : goutte, pelle, pont, arbre… Une zone est réduite à son repère : elle apparaît quand on touche la fiche.</p><p>Les infos sensibles (propriétaires, loyers, procédures) ne sont visibles que des personnes autorisées.</p>` },
    { t: 'Voirie : deux pouces pour confirmer', need: 'voirie', html: `<div class="help-art"><div class="votes demo"><span class="vote up" aria-hidden="true">${ico.up}<span>Toujours dégradé</span></span><span class="vote down" aria-hidden="true">${ico.down}<span>Réparé ou faux</span></span></div></div>
      <p><b>Toujours dégradé</b> : tu as vu le problème, il est encore là.<br><b>Réparé ou faux</b> : c’est réglé, ou le signalement est une erreur.</p><p>Quand les 👎 l’emportent nettement, le signalement passe en « réparé », puis il est supprimé 24 h plus tard.</p>` },
    { t: 'Les outils de la carte', html: `<p>En bas à droite : zoom, photo aérienne, cadastre, plan local d’urbanisme (PLU) avec son règlement, et mesures. « Tous les tracés » affiche toutes les zones et tous les dessins en même temps.</p><p>Dans chaque fiche : photos, documents, commentaires, et envoi en PDF ou par e-mail.</p><p><b>Liste</b> donne le résumé de l’onglet, du plus important au moins important, à enregistrer en PDF ou pour Excel.</p>` }
  ];
  let HELP = HELP_ALL;
  let helpIdx = 0;
  function paintHelp() {
    const h = HELP[helpIdx];
    $('#helpBody').innerHTML = `<h2 id="helpTitle">${esc(h.t)}</h2>${h.html}`;
    $('#helpDots').innerHTML = HELP.map((_, i) => `<i${i === helpIdx ? ' class="on"' : ''}></i>`).join('');
    $('#helpNext').textContent = helpIdx === HELP.length - 1 ? 'C’est parti' : 'Suivant';
    $('#helpSkip').hidden = helpIdx === HELP.length - 1;
  }
  function openHelp() { HELP = HELP_ALL.filter(h => !h.need || lvl(h.need) > 0); helpIdx = 0; paintHelp(); if (!$('#dlgHelp').open) $('#dlgHelp').showModal(); }
  $('#helpNext').addEventListener('click', () => { if (helpIdx < HELP.length - 1) { helpIdx++; paintHelp(); } else $('#dlgHelp').close(); });
  $('#helpSkip').addEventListener('click', () => $('#dlgHelp').close());
  $('#btnHelp').addEventListener('click', openHelp);

  const NOTICE = 'pith_notice_v1', HELP_SEEN = 'pith_help_v2';
  const showNotice = () => { if (!utils.safeGet(localStorage, NOTICE)) $('#notice').hidden = false; };
  $('#noticeOk').addEventListener('click', () => { utils.safeSet(localStorage, NOTICE, '1'); $('#notice').hidden = true; });
  $('#dlgHelp').addEventListener('close', () => { utils.safeSet(localStorage, HELP_SEEN, '1'); showNotice(); if (verifyLater) { verifyLater = false; showVerify(); } });
  let verifyLater = false;                                               // résultat d'un lien reçu par e-mail, à montrer après l'aide

  /* Installation sur l'écran d'accueil (PWA) */
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});

  function openFromHash() {
    const m = /^#r=(.+)$/.exec(location.hash); if (!m) return;
    let id; try { id = decodeURIComponent(m[1]); } catch { return; }
    if (isUuid(id) && reports.some(r => r.id === id && canSee(r))) return select(id);
    setHash(null); toast('Cette fiche n’existe plus, ou tu n’y as pas accès.', 'info');
  }
  addEventListener('hashchange', () => { if (!document.body.classList.contains('gated')) openFromHash(); });

  /* ========= Retour du lien reçu par e-mail : on dit clairement si c'est confirmé ========= */
  const back = (() => {
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    return { confirmed: q.get('confirmed') || '', recovery: q.get('type') === 'recovery', error: q.get('error_code') || h.get('error_code') || q.get('error') || h.get('error') || '' };
  })();
  function showVerify() {
    const lost = back.recovery && !back.error && !user.id;   // lien « mot de passe oublié » ouvert dans un autre navigateur que la demande
    if (!back.error && !back.confirmed && !lost) return;
    if ($('#dlgHelp').open) { verifyLater = true; return; }
    const ok = !back.error && !lost;
    $('#verIco').className = 'verify-ico ' + (ok ? 'ok' : 'ko'); $('#verIco').textContent = ok ? '✓' : '!';
    const change = back.confirmed === 'change';
    $('#verTitle').textContent = lost ? 'Ouvre ce lien dans le bon navigateur' : !ok ? 'Lien invalide ou expiré' : (change ? 'Confirmation enregistrée' : 'Adresse e-mail confirmée');
    $('#verText').textContent = lost ? 'Pour ta sécurité, le lien ne marche que dans le navigateur où tu as demandé le nouveau mot de passe. Copie le lien de l’e-mail et colle-le dans ce navigateur, ou refais la demande ici.'
      : ok && change
      ? 'Merci ! Si tu as aussi reçu un e-mail sur ton ancienne adresse, clique sur son lien pour finaliser le changement.'
      : ok
      ? (user.id ? `Merci ! Ton compte (${user.email || ''}) est actif et tu es connecté.` : 'Merci ! Ton compte est actif. Connecte-toi avec ton e-mail et ton mot de passe.')
      : 'Ce lien a expiré ou a déjà été utilisé. Si ton compte existe déjà, connecte-toi ; sinon, recrée-le.';
    $('#dlgVerify').showModal();
  }
  const cleanUrl = () => { if (back.confirmed || back.recovery || back.error || /[?&]code=/.test(location.search)) { try { history.replaceState(null, '', location.pathname); } catch { /* file:// */ } } };

  /* ========= Démarrage ========= */
  gate(null); paintTabs(); renderChips(); render(); layoutSheet();
  api.init().finally(() => { starting = false; }).then(loadAll).then(() => { showVerify(); cleanUrl(); }).catch(e => { if (loadState !== 'ok') setNet('fail'); if (document.body.classList.contains('gated')) gate({ id: null }); toast(e && e.message ? e.message : 'Connexion au serveur impossible.', 'error'); });
})();
