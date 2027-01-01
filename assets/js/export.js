'use strict';
/* Sorties : fiche en PDF, liste résumée (PDF ou tableur), brouillon d'e-mail. Tout est fabriqué dans le navigateur. */
Pith.output = (() => {
  const { config, utils, model, domains, criteria, geo, docs } = Pith;
  /* Les PDF utilisent la police Helvetica standard : on remplace ce qu'elle ne sait pas écrire. */
  const MAP = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', 'œ': 'oe', 'Œ': 'OE', '\u202f': ' ', '\u00a0': ' ', '\u2011': '-', '−': '-', '→': '>', '≥': '>=', '≤': '<=', '€': 'EUR', '•': '·' };
  const T = s => String(s ?? '').normalize('NFC').replace(/[^\n\u0020-\u007e\u00a1-\u00ff]/g, c => MAP[c] ?? '');
  const C = { green: [47, 74, 58], ink: [31, 43, 35], soft: [86, 99, 90], line: [217, 211, 192], paper: [245, 242, 233], sev: { 1: [94, 128, 78], 2: [168, 116, 26], 3: [180, 78, 42] } };
  const TONE = { violet: '#6d4aa3', voirie: '#b4532a', eclairage: '#c28a1e', proprete: '#3e6f8e', mobilier: '#b5486b', nature: '#2f6b57', autre: '#6b6f78' };
  const color = r => TONE[Pith.tone(r.domain, r.category)] || TONE.autre;
  const day = iso => new Date(iso).toLocaleDateString('fr-FR'), today = () => new Date().toLocaleDateString('fr-FR');
  const status = r => r.hidden ? 'Masqué' : r.status === 'resolved' ? domains[r.domain].done : r.status === 'progress' ? (r.domain === 'voirie' ? 'Pris en charge' : 'En cours') : (r.domain.startsWith('projet') || r.domain === 'orient' ? 'À venir' : domains[r.domain].noStatus ? Pith.catOf(r).label : 'Ouvert');
  const sev = r => Pith.sevOf(r.domain, r.severity).label;
  const link = r => location.origin + location.pathname + '#r=' + encodeURIComponent(r.id);
  const fileName = s => (T(s).replace(/[^A-Za-z0-9\u00c0-\u00ff ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'fiche');
  const pdfLib = async () => { const lib = await docs.script('jspdf/jspdf.js', 'jspdf'); return lib.jsPDF; };

  /* Numéros de page et origine, en bas de chaque page */
  function footer(d, txt) {
    const n = d.getNumberOfPages(), W = d.internal.pageSize.getWidth(), H = d.internal.pageSize.getHeight();
    for (let i = 1; i <= n; i++) { d.setPage(i); d.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...C.soft); d.text(T(txt), 15, H - 8); d.text(`${i} / ${n}`, W - 15, H - 8, { align: 'right' }); }
  }
  async function picture(url) {
    const blob = await (await fetch(url, { credentials: 'omit' })).blob(); if (!/^image\//.test(blob.type) && blob.type) throw new Error('image');
    const b = await createImageBitmap(blob), k = Math.min(1, 1400 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close && b.close();
    return { data: c.toDataURL('image/jpeg', .82), w: c.width, h: c.height };
  }

  /* ----- Une fiche complète. sheet = { details, docs }, snap = image de la carte (ou null) ----- */
  async function sheetPdf(r, sheet, snap) {
    const D = await pdfLib(), d = new D({ unit: 'mm', format: 'a4', compress: true }), M = 15, W = 210, IN = W - 2 * M, B = 282, dom = domains[r.domain]; let y = 0;
    d.setProperties({ title: T(r.title), subject: T(dom.long), creator: T(config.NAME) });
    const room = h => { if (y + h > B) { d.addPage(); y = 18; } };
    const font = (size, style = 'normal', c = C.ink) => d.setFont('helvetica', style).setFontSize(size).setTextColor(...c);
    const para = (txt, size = 10.5, style = 'normal', c = C.ink, x = M, w = IN) => { font(size, style, c); const lh = size * .3528 * 1.35; for (const l of d.splitTextToSize(T(txt), w)) { room(lh); font(size, style, c); y += lh; d.text(l, x, y - lh * .25); } };
    const head = t => { room(16); y += 7; font(12, 'bold', C.green); d.text(T(t), M, y); y += 2; d.setDrawColor(...C.line).setLineWidth(.3).line(M, y, W - M, y); y += 2; };
    d.setFillColor(...C.green).rect(0, 0, W, 20, 'F'); font(13, 'bold', [255, 255, 255]); d.text(T(config.NAME), M, 9.5); font(9.5, 'normal', [255, 255, 255]); d.text(T(dom.long), M, 15.5); d.text(T('Fiche du ' + today()), W - M, 12.5, { align: 'right' });
    y = 25; para(r.title, 19, 'bold'); y += 3;
    const tags = [[Pith.catOf(r).label, C.green], [`${dom.sevLabel} : ${sev(r)}`, C.sev[r.severity]], [status(r), C.soft]]; let x = M;
    for (const [t, c] of tags) { font(9, 'bold', [255, 255, 255]); const w = d.getTextWidth(T(t)) + 6; if (x + w > W - M) { x = M; y += 8; } d.setFillColor(...c).roundedRect(x, y, w, 6.4, 3.2, 3.2, 'F'); d.text(T(t), x + 3, y + 4.4); x += w + 2.5; }
    y += 11;
    const rows = (list, w1 = 52) => { for (const [k, v] of list) { font(9.5, 'normal'); const L = d.splitTextToSize(T(v), IN - w1 - 2), K = (font(9.5, 'bold'), d.splitTextToSize(T(k), w1 - 4)); let i = 0;
      do { const fit = Math.max(1, Math.floor((B - y - 3) / 4.6)); if (fit < Math.min(3, L.length - i)) { d.addPage(); y = 18; continue; } const part = L.slice(i, i + fit), h = Math.max(part.length, i ? 0 : K.length) * 4.6 + 2.4; if (!i && y + h > B) { d.addPage(); y = 18; } if (!i) { font(9.5, 'bold', C.soft); d.text(K, M, y + 4.2); } font(9.5, 'normal'); d.text(part, M + w1, y + 4.2); y += h; i += part.length; } while (i < L.length);
      d.setDrawColor(...C.line).setLineWidth(.15).line(M, y, W - M, y); } };
    const place = [['Lieu', r.place]]; if (r.address) place.push(['Adresse', r.address]); place.push(['Coordonnées GPS', `${r.lat.toFixed(6)}, ${r.lng.toFixed(6)}`]); if (r.geom) place.push([{ line: 'Tracé (ligne)', area: 'Tracé (zone)', parcels: 'Parcelles' }[r.geom.type], geo.describe(r.geom)]); if (r.points.length) place.push(['Autres repères', r.points.map(x => x.p.map(v => v.toFixed(5)).join(', ')).join(' · ')]); if (r.sketch.length) place.push(['Esquisse', Pith.sketch.describe(r.sketch)]);
    place.push(['Créée le', day(r.createdAt) + (day(r.updatedAt || r.createdAt) !== day(r.createdAt) ? `, modifiée le ${day(r.updatedAt)}` : '')]); if (dom.votes) place.push(['Avis', `${r.up} « ${dom.up} », ${r.down} « ${dom.down} »`]); rows(place);
    if (snap) { const h = IN * snap.h / snap.w; y += 4; room(h + 6); d.addImage(snap.data, 'JPEG', M, y, IN, h); y += h + 3.5; font(7.5, 'normal', C.soft); d.text(T(snap.credit), W - M, y, { align: 'right' }); y += 1; }
    if (r.description) { head('Description'); y += 1; para(r.description); }
    for (const g of criteria[r.domain] || []) { const f = g.fields.filter(z => sheet.details && sheet.details[z.k] !== undefined); if (f.length) { head(g.title + (g.secret ? ' (informations sensibles)' : '')); rows(f.map(z => [z.label, model.show(z, sheet.details[z.k])])); } }
    const pics = (await Promise.all(r.photos.map(p => picture(p.url).catch(() => null)))).filter(Boolean);
    if (pics.length) { head(pics.length > 1 ? 'Photos' : 'Photo'); y += 2; const cols = pics.length > 1 ? 2 : 1, cw = cols > 1 ? (IN - 6) / 2 : Math.min(IN, 130), mh = cols > 1 ? 75 : 110;
      for (let i = 0; i < pics.length; i += cols) { const line = pics.slice(i, i + cols).map(p => { const k = Math.min(cw / p.w, mh / p.h); return { p, w: p.w * k, h: p.h * k }; }), h = Math.max(...line.map(l => l.h)); if (y + h > B) { d.addPage(); y = 18; } line.forEach((l, j) => d.addImage(l.p.data, 'JPEG', M + j * (cw + 6), y, l.w, l.h)); y += h + 5; } }
    if (sheet.docs.length) { head('Documents joints à la fiche'); y += 1; sheet.docs.forEach(k => para(`· ${k.name} (${docs.fmtSize(k.size)})`, 9.5)); }
    if (sheet.comments && sheet.comments.length) { head('Commentaires'); y += 1; sheet.comments.forEach(k => { para(`${k.name}, le ${day(k.at)}`, 9, 'bold', C.soft); para(k.body, 10); y += 1.5; }); }
    y += 5; room(6); font(9, 'normal', C.soft); d.textWithLink('Ouvrir la fiche en ligne', M, y + 3, { url: link(r) });
    footer(d, config.NAME); return d.output('blob');
  }

  /* ----- Liste résumée, du plus important au moins important ----- */
  const colsOf = (list, sheets) => {
    const dom = list[0] ? list[0].domain : 'voirie', team = list.every(r => r.domain.startsWith('projet')), mixed = new Set(list.map(r => Pith.tabOf(r.domain))).size > 1, get = (r, k) => { const s = sheets.get(r.id), f = model.fieldsOf(r.domain).find(z => z.k === k); return s && s.details && f && s.details[k] !== undefined ? model.show(f, s.details[k]) : ''; };
    const one = domains[dom].one, c = [['N°', 9, (r, i) => i + 1], [mixed ? 'Urgence' : domains[dom].sevLabel, 22, r => sev(r)], [mixed ? 'Fiche' : dom === 'voirie' ? 'Problème' : one.charAt(0).toUpperCase() + one.slice(1), 74, r => r.title + (r.description ? '\n' + (r.description.length > 180 ? r.description.slice(0, 180) + '…' : r.description) : '')], [mixed ? 'Onglet et type' : 'Type', mixed ? 46 : 34, r => (team || mixed ? (team ? domains[r.domain].label : domains[r.domain].long) + ' · ' : '') + Pith.catOf(r).label], ['Lieu', 58, r => r.place + (r.address && r.address.toLowerCase() !== r.place.toLowerCase() ? '\n' + r.address : '')], ['Suivi', 24, r => status(r)]];
    if (mixed) { /* pas de colonne propre à un onglet */ } else if (dom === 'voirie') c.push(['Avis', 18, r => `+${r.up} / -${r.down}`]); else if (team || dom === 'orient') c.push(['Étape', 24, r => get(r, 'etape')]); else if (dom === 'local') c.push(['Activité', 30, r => get(r, 'activite')]); else c.push(['État', 24, r => get(r, 'etat')]);
    c.push(['Créé le', 20, r => day(r.createdAt)]); return c;
  };
  async function listPdf(title, note, list, sheets) {
    const D = await pdfLib(), d = new D({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true }), M = 12, W = 297, B = 196, cols = colsOf(list, sheets), k = (W - 2 * M) / cols.reduce((s, c) => s + c[1], 0); let y;
    d.setProperties({ title: T(title), creator: T(config.NAME) });
    const band = () => { d.setFillColor(...C.paper).rect(M, y, W - 2 * M, 7.5, 'F'); d.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(...C.green); let x = M; cols.forEach(c => { d.text(T(c[0]), x + 1.5, y + 5); x += c[1] * k; }); y += 7.5; };
    d.setFillColor(...C.green).rect(0, 0, W, 20, 'F'); d.setFont('helvetica', 'bold').setFontSize(15).setTextColor(255, 255, 255); d.text(T(title), M, 13); d.setFont('helvetica', 'normal').setFontSize(10); d.text(T(today()), W - M, 13, { align: 'right' });
    const same = new Set(list.map(r => r.domain === 'voirie')).size === 1, by = !same ? '' : [3, 2, 1].map(s => [s, list.filter(r => r.severity === s).length]).filter(x => x[1]).map(([s, n]) => `${n} ${Pith.sevOf(list[0].domain, s).label.toLowerCase()}${n > 1 && !(s === 3 && list[0].domain === 'voirie') ? 's' : ''}`).join(', ');
    y = 27; d.setFontSize(10).setTextColor(...C.ink); d.text(T(`${list.length} fiche${list.length > 1 ? 's' : ''}, de la plus importante à la moins importante${by ? ' : ' + by : ''}.${note ? ' ' + note : ''}`), M, y); y += 4; band();
    list.forEach((r, i) => {
      d.setFont('helvetica', 'normal').setFontSize(8.5); const cells = cols.map(c => String(c[2](r, i) ?? '').split('\n').flatMap(t => d.splitTextToSize(T(t), c[1] * k - 3))), h = Math.max(...cells.map(c => c.length)) * 3.9 + 2.8;
      if (y + h > B) { d.addPage(); y = 14; band(); } let x = M;
      cells.forEach((c, j) => { d.setFont('helvetica', j === 1 || j === 2 ? 'bold' : 'normal').setFontSize(8.5).setTextColor(...(j === 1 ? C.sev[r.severity] : C.ink)); if (j === 2) { const n = d.splitTextToSize(T(r.title), cols[j][1] * k - 3).length; d.text(c.slice(0, n), x + 1.5, y + 4.2); d.setFont('helvetica', 'normal').setTextColor(...C.soft); if (c.length > n) d.text(c.slice(n), x + 1.5, y + 4.2 + n * 3.9, { lineHeightFactor: 1.3 }); } else d.text(c, x + 1.5, y + 4.2); x += cols[j][1] * k; });
      y += h; d.setDrawColor(...C.line).setLineWidth(.15).line(M, y, W - M, y);
    });
    footer(d, config.NAME); return d.output('blob');
  }
  /* Tableur (CSV) : cellules entre guillemets, et celles qui commencent par = + - @ neutralisées (injection de formules Excel) */
  const cell = v => { let t = String(v ?? '').replace(/\r?\n/g, ' '); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
  const csv = rows => new Blob(['\ufeff' + rows.map(l => l.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  function listCsv(list, sheets) {
    const fields = []; for (const dom of new Set(list.map(r => r.domain))) for (const f of model.fieldsOf(dom)) if (!fields.some(x => x.k === f.k)) fields.push(f);
    const used = fields.filter(f => list.some(r => (sheets.get(r.id) || {}).details?.[f.k] !== undefined));
    const votes = list.some(r => domains[r.domain].votes);                 // seuls la voirie et les bâtiments ont des avis
    return csv([['N°', 'Onglet', 'Importance', 'Titre', 'Type', 'Lieu', 'Adresse', 'Description', 'Suivi', ...(votes ? ['Avis +', 'Avis -'] : []), 'Créé le', 'Latitude', 'Longitude', 'Tracé', ...used.map(f => f.label), 'Lien'],
      ...list.map((r, i) => { const s = (sheets.get(r.id) || {}).details || {}; return [i + 1, domains[r.domain].long, sev(r), r.title, Pith.catOf(r).label, r.place, r.address, r.description, status(r), ...(votes ? [r.up, r.down] : []), day(r.createdAt), String(r.lat).replace('.', ','), String(r.lng).replace('.', ','), r.geom ? geo.describe(r.geom) : '', ...used.map(f => s[f.k] === undefined ? '' : typeof s[f.k] === 'number' ? String(s[f.k]).replace('.', ',') : model.show(f, s[f.k])), link(r)]; })]);
  }

  /* ----- Brouillon d'e-mail avec le PDF déjà joint (.eml : s'ouvre dans Outlook ou Thunderbird, prêt à envoyer) ----- */
  const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }, fold = s => s.replace(/.{76}/g, '$&\r\n');
  const word = s => { const e = new TextEncoder(), out = []; let part = ''; for (const c of s.replace(/[\r\n]+/g, ' ')) { if (e.encode(part + c).length > 42) { out.push(part); part = ''; } part += c; } if (part) out.push(part); return out.map(p => `=?UTF-8?B?${b64(e.encode(p))}?=`).join('\r\n '); };
  async function eml(to, subject, body, blob, name) {
    const e = new TextEncoder(), bd = 'pith_' + utils.uid().replace(/-/g, ''), ascii = T(name).normalize('NFD').replace(/[^A-Za-z0-9 ._-]/g, '');
    return new Blob([[...(to ? ['To: ' + to] : []), 'Subject: ' + word(subject), 'X-Unsent: 1', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${bd}"`, '', '--' + bd, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', fold(b64(e.encode(body.replace(/\r?\n/g, '\r\n')))), '--' + bd,
      `Content-Type: application/pdf; name="${ascii}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${ascii}"`, '', fold(b64(new Uint8Array(await blob.arrayBuffer()))), '--' + bd + '--', ''].join('\r\n')], { type: 'message/rfc822' });
  }
  function mailText(r) {
    const dom = domains[r.domain];
    return { subject: `${dom.long} : ${r.title}`, body: ['Bonjour,', '', `Vous trouverez ci-joint la fiche « ${r.title} » (${dom.long.toLowerCase()}).`, '', `Lieu : ${r.place}${r.address && r.address.toLowerCase() !== r.place.toLowerCase() ? ', ' + r.address : ''}`, `${dom.sevLabel} : ${sev(r)}`, `Suivi : ${status(r)}`, '', `Fiche en ligne : ${link(r)}`, '', 'Cordialement,'].join('\n') };
  }
  return { sheetPdf, listPdf, listCsv, csv, eml, mailText, fileName, color, status, link };
})();
