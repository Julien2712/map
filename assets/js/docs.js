'use strict';
/* Aperçu des documents (PDF, Word, Excel, PowerPoint) directement dans le navigateur : le fichier n'est envoyé à aucun service extérieur.
   Sécurité : le contenu est lu comme des données et recréé avec du texte simple (textContent), jamais inséré comme du HTML. */
Pith.docs = (() => {
  const { utils } = Pith, { $ } = utils;
  const O = 'application/vnd.openxmlformats-officedocument.';
  const TYPES = {
    pdf: { mime: 'application/pdf', label: 'PDF' }, docx: { mime: O + 'wordprocessingml.document', label: 'Word', dir: 'word/' }, xlsx: { mime: O + 'spreadsheetml.sheet', label: 'Excel', dir: 'xl/' },
    pptx: { mime: O + 'presentationml.presentation', label: 'PowerPoint', dir: 'ppt/' }, doc: { mime: 'application/msword', label: 'Word' }, xls: { mime: 'application/vnd.ms-excel', label: 'Excel' }, ppt: { mime: 'application/vnd.ms-powerpoint', label: 'PowerPoint' }
  };
  const MAX = 20 * 1024 * 1024;
  const fmtSize = n => n >= 1048576 ? (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko';
  const base = new URL('assets/vendor/', location.origin + location.pathname.replace(/[^/]*$/, '')).href;
  const loaded = {};
  /* Charge un outil du site seulement quand on en a besoin */
  const script = (path, name) => loaded[name] || (loaded[name] = new Promise((ok, no) => {
    if (window[name]) return ok(window[name]); const s = document.createElement('script'); s.src = base + path;
    s.onload = () => ok(window[name]); s.onerror = () => { delete loaded[name]; s.remove(); no(new Error('Un outil du site n’a pas pu se charger. Vérifie ta connexion.')); }; document.head.append(s);
  }));

  /* Vérifie que le fichier est bien ce qu'il prétend être (premiers octets, pas seulement son nom) */
  async function check(file) {
    const ext = (/\.([a-z]+)$/i.exec(file.name || '') || [])[1]?.toLowerCase(), T = Object.prototype.hasOwnProperty.call(TYPES, ext || '') ? TYPES[ext] : null;
    if (!T) throw new Error(`« ${file.name} » : seuls les PDF, Word, Excel et PowerPoint sont acceptés.`);
    if (file.size > MAX) throw new Error(`« ${file.name} » est trop lourd (20 Mo maximum).`);
    const b = new Uint8Array(await file.slice(0, 1024).arrayBuffer()), head = new TextDecoder('latin1').decode(b);
    const good = ext === 'pdf' ? head.includes('%PDF-') : T.dir ? head.startsWith('PK\x03\x04') : head.startsWith('\xD0\xCF\x11\xE0');
    if (!good) throw new Error(`« ${file.name} » n’est pas un vrai fichier ${T.label}, ou il est protégé par un mot de passe.`);
    const name = file.name.normalize('NFC').replace(/[<>/\\\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').trim();
    return { ext, mime: T.mime, name: name.length > 120 ? name.slice(0, 119 - ext.length) + '.' + ext : name || 'Document.' + ext };
  }

  /* ----- Petits outils pour lire les fichiers Office (un zip de fichiers XML) ----- */
  const all = (n, t) => n ? [...n.getElementsByTagNameNS('*', t)] : [], first = (n, t) => n ? n.getElementsByTagNameNS('*', t)[0] || null : null;
  const kids = (n, t) => n ? [...n.children].filter(c => !t || c.localName === t) : [], kid = (n, t) => kids(n, t)[0] || null;
  const at = (n, k) => { if (!n) return null; for (const a of n.attributes) if (a.localName === k) return a.value; return null; };
  const on = n => !!n && !['0', 'false', 'none', 'off'].includes(at(n, 'val'));
  const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
  const hex = v => /^[0-9a-fA-F]{6}$/.test(v || '') ? '#' + v : '';
  let urls = [];
  /* Si un autre document a été ouvert entre-temps, on abandonne celui-ci (sinon les deux se mélangeraient). */
  const alive = me => { if (me !== job) throw Object.assign(new Error('périmé'), { name: 'Stale' }); };
  async function unzip(blob, dir) {
    const me = job, z = await script('fflate/fflate.js', 'fflate'), data = new Uint8Array(await blob.arrayBuffer()); alive(me); let total = 0, n = 0;
    const files = z.unzipSync(data, { filter: f => {
      if (++n > 6000) throw new Error('Document trop complexe pour l’aperçu.');
      if (!f.name.startsWith(dir) || !/\.(xml|rels|png|jpe?g|gif|bmp|webp)$/i.test(f.name)) return false;
      total += f.originalSize; if (total > 150e6) throw new Error('Document trop lourd pour l’aperçu.'); return true;                // archive piégée
    } });
    const xml = p => { if (!files[p]) return null; const d = new DOMParser().parseFromString(new TextDecoder().decode(files[p]), 'application/xml'); return d.getElementsByTagName('parsererror').length ? null : d; };
    const rels = p => { const m = /^(.*\/)([^/]+)$/.exec(p), out = {}; if (m) all(xml(`${m[1]}_rels/${m[2]}.rels`), 'Relationship').forEach(r => { if (at(r, 'TargetMode') === 'External') return; const t = at(r, 'Target') || ''; out[at(r, 'Id')] = { type: (at(r, 'Type') || '').split('/').pop(), path: t.startsWith('/') ? t.slice(1) : new URL(t, 'http://x/' + m[1]).pathname.slice(1) }; }); return out; };
    const img = p => { const e = (/\.(png|jpe?g|gif|bmp|webp)$/i.exec(p || '') || [])[1]; if (!e || !files[p]) return null; const u = URL.createObjectURL(new Blob([files[p]], { type: 'image/' + e.toLowerCase().replace('jpg', 'jpeg') })); urls.push(u); const i = el('img'); i.src = u; i.alt = 'Image du document'; return i; };
    return { files, xml, rels, img };
  }

  /* ----- Word ----- */
  async function word(blob, out) {
    const z = await unzip(blob, 'word/'), doc = z.xml('word/document.xml'); if (!doc) throw new Error('Ce fichier Word est illisible.');
    const rel = z.rels('word/document.xml'), styles = {}, num = {};
    all(z.xml('word/styles.xml'), 'style').forEach(s => { styles[at(s, 'styleId')] = { name: (at(kid(s, 'name'), 'val') || '').toLowerCase(), based: at(kid(s, 'basedOn'), 'val'), r: kid(s, 'rPr'), p: kid(s, 'pPr') }; });
    const nx = z.xml('word/numbering.xml'), abs = {}; all(nx, 'abstractNum').forEach(a => { abs[at(a, 'abstractNumId')] = kids(a, 'lvl').map(l => at(kid(l, 'numFmt'), 'val')); });
    all(nx, 'num').forEach(n => { num[at(n, 'numId')] = abs[at(kid(n, 'abstractNumId'), 'val')] || []; });
    const chain = id => { const c = []; while (id && styles[id] && c.length < 10) { c.unshift(styles[id]); id = styles[id].based; } return c; };
    const count = {};
    function rstyle(e, list) {
      for (const p of list) { if (!p) continue;
        const b = kid(p, 'b'), i = kid(p, 'i'), u = kid(p, 'u'), s = kid(p, 'strike'), c = hex(at(kid(p, 'color'), 'val')), z2 = Number(at(kid(p, 'sz'), 'val')), h = at(kid(p, 'highlight'), 'val'), v = at(kid(p, 'vertAlign'), 'val');
        if (b) e.style.fontWeight = on(b) ? '700' : '400'; if (i) e.style.fontStyle = on(i) ? 'italic' : 'normal'; if (u) e.style.textDecoration = on(u) ? 'underline' : ''; if (s && on(s)) e.style.textDecoration = 'line-through';
        if (c) e.style.color = c; if (z2 >= 8 && z2 <= 200) e.style.fontSize = z2 / 2 + 'pt'; if (h && h !== 'none') e.style.backgroundColor = h; if (v === 'superscript') e.style.verticalAlign = 'super'; if (v === 'subscript') e.style.verticalAlign = 'sub'; }
    }
    function run(r, p, base2) {
      const s = el('span'); rstyle(s, [...base2, ...chain(at(kid(kid(r, 'rPr'), 'rStyle'), 'val')).map(x => x.r), kid(r, 'rPr')]);
      const walk = n => { for (const c of kids(n)) switch (c.localName) {
        case 't': s.append(c.textContent); break; case 'tab': s.append('\u2003'); break; case 'noBreakHyphen': s.append('\u2011'); break;
        case 'br': case 'cr': at(c, 'type') === 'page' ? s.append(el('hr', 'pg')) : s.append(el('br')); break;
        case 'drawing': case 'pict': { const bl = first(c, 'blip') || first(c, 'imagedata'), t = rel[at(bl, 'embed') || at(bl, 'id')], im = t && z.img(t.path); if (im) { const w = Number(at(first(c, 'extent'), 'cx')) / 9525; if (w > 4) im.style.width = Math.min(w, 700) + 'px'; s.append(im); }
          const box = first(c, 'txbxContent'); if (box) { const d = el('span', 'txb'); blocks(box, d); s.append(d); } break; }
        case 'AlternateContent': walk(kid(c, 'Choice') || kid(c, 'Fallback')); break; case 'Choice': case 'Fallback': walk(c); break;
      } };
      walk(r); if (s.childNodes.length) p.append(s);
    }
    function para(n) {
      const pp = kid(n, 'pPr'), sid = at(kid(pp, 'pStyle'), 'val'), ch = chain(sid), names = ch.map(s => s.name).join(' '), h = /(?:heading|titre) ([1-6])/.exec(names), e = el('p', h ? 'h h' + h[1] : /\btitle\b/.test(names) ? 'h h0' : '');
      const pick = k => { let v = null; for (const p of [...ch.map(s => s.p), pp]) if (kid(p, k)) v = kid(p, k); return v; };
      const jc = at(pick('jc'), 'val'); if (['center', 'right', 'both', 'end'].includes(jc)) e.style.textAlign = jc === 'both' ? 'justify' : jc;
      const nu = pick('numPr'), id = at(kid(nu, 'numId'), 'val'), lv = Number(at(kid(nu, 'ilvl'), 'val')) || 0;
      if (nu && id && id !== '0') { const f = (num[id] || [])[lv], k = id + '/' + lv; e.classList.add('li'); e.style.marginLeft = 1.4 * (lv + 1) + 'em';
        let m = '•'; if (f && f !== 'bullet' && f !== 'none') { count[k] = (count[k] || 0) + 1; for (const o in count) if (o.startsWith(id + '/') && Number(o.split('/')[1]) > lv) delete count[o]; m = (/etter/.test(f) ? String.fromCharCode(96 + ((count[k] - 1) % 26) + 1) : count[k]) + '.'; } e.append(el('span', 'mk', m)); }
      const walk = x => kids(x).forEach(c => { if (c.localName === 'r') run(c, e, ch.map(s => s.r)); else if (['hyperlink', 'ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(c.localName)) walk(c); });
      walk(n); if (!e.textContent && !e.querySelector('img,hr')) e.classList.add('vide'); return e;
    }
    function table(n) {
      const t = el('table'), above = {};
      kids(n, 'tr').forEach(tr => { const row = el('tr'); let col = 0;
        kids(tr).flatMap(c => c.localName === 'sdt' ? all(kid(c, 'sdtContent'), 'tc') : c.localName === 'tc' ? [c] : []).forEach(tc => { const p = kid(tc, 'tcPr'), span = Math.min(60, Number(at(kid(p, 'gridSpan'), 'val')) || 1), vm = kid(p, 'vMerge');
          if (vm && at(vm, 'val') !== 'restart' && above[col]) { above[col].rowSpan++; col += span; return; }
          const d = el('td'); if (span > 1) d.colSpan = span; const f = hex(at(kid(p, 'shd'), 'fill')); if (f) d.style.backgroundColor = f; blocks(tc, d); row.append(d); if (vm) above[col] = d; else delete above[col]; col += span; });
        t.append(row); });
      const w = el('div', 'tw'); w.append(t); return w;
    }
    let left = 6000;
    function blocks(n, to) { for (const c of kids(n)) { if (left-- <= 0) return; if (c.localName === 'p') to.append(para(c)); else if (c.localName === 'tbl') to.append(table(c)); else if (['sdt', 'sdtContent', 'ins'].includes(c.localName)) blocks(c, to); } }
    const page = el('div', 'dv-page dv-word'); blocks(first(doc, 'body'), page); out.append(page);
  }

  /* ----- Excel ----- */
  function numFmt(v, f) {
    if (!f || /^general$/i.test(f)) return Number.isInteger(v) ? String(v) : String(+v.toPrecision(11)).replace('.', ',');
    const s = f.split(';')[0], d = ((/[.,]?0*\.(0+)/.exec(s.replace(/"[^"]*"/g, '')) || [])[1] || '').length, o = { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: /#,##|# ##/.test(s) };
    if (s.includes('%')) return (v * 100).toLocaleString('fr-FR', o) + ' %';
    return v.toLocaleString('fr-FR', o) + (/€/.test(s) ? ' €' : /\$(?!-)/.test(s.replace(/\[\$[^\]]*\]/g, '')) ? ' $' : '');
  }
  const isDate = f => f && /[dmyhs]/i.test(f.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/^general$/i.test(f);
  function dateFmt(v, f, d1904) {
    const t = new Date(Math.round((v - (d1904 ? 24107 : 25569)) * 864e5)); if (isNaN(t)) return String(v);
    const p = n => String(n).padStart(2, '0'), day = `${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)}/${t.getUTCFullYear()}`, h = `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`, time = /h/i.test(f), date = /[dy]/i.test(f); return date && time ? day + ' ' + h : time ? h : day;
  }
  async function excel(blob, out) {
    const z = await unzip(blob, 'xl/'), wb = z.xml('xl/workbook.xml'); if (!wb) throw new Error('Ce fichier Excel est illisible.');
    const rel = z.rels('xl/workbook.xml'), d1904 = ['1', 'true'].includes(at(first(wb, 'workbookPr'), 'date1904'));
    const si = all(z.xml('xl/sharedStrings.xml'), 'si').map(s => all(s, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join(''));
    const sx = z.xml('xl/styles.xml'), B = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'dd/mm/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm', 19: 'h:mm', 20: 'h:mm', 21: 'h:mm', 22: 'dd/mm/yyyy h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 44: '#,##0.00 €' };
    all(sx, 'numFmt').forEach(n => { B[at(n, 'numFmtId')] = at(n, 'formatCode'); });
    const fonts = kids(first(sx, 'fonts'), 'font'), fills = kids(first(sx, 'fills'), 'fill');
    const xf = kids(first(sx, 'cellXfs'), 'xf').map(x => { const f = fonts[Number(at(x, 'fontId'))], rgb = n => hex((at(n, 'rgb') || '').slice(-6)); return { f: B[at(x, 'numFmtId')], b: on(kid(f, 'b')), i: on(kid(f, 'i')), c: rgb(kid(f, 'color')), bg: rgb(first(fills[Number(at(x, 'fillId'))], 'fgColor')), a: at(kid(x, 'alignment'), 'horizontal') }; });
    const sheets = all(wb, 'sheet').filter(s => !/hidden/i.test(at(s, 'state') || '')).slice(0, 40).map(s => ({ name: at(s, 'name'), path: (rel[[...s.attributes].find(a => a.localName === 'id' && a.name !== 'id')?.value] || {}).path })).filter(s => s.path && z.files[s.path]);
    const pos = r => { const m = /^([A-Z]{1,3})(\d+)$/.exec(r || ''); return m ? [Number(m[2]), [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)] : null; };
    const col = n => { let s = ''; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };
    const tabs = el('div', 'dv-tabs'), wrap = el('div', 'dv-sheet'); out.append(tabs, wrap); out.classList.add('is-xl');
    function show(k) {
      [...tabs.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === k))); wrap.replaceChildren(); wrap.scrollTop = wrap.scrollLeft = 0;
      const x = z.xml(sheets[k].path), cells = new Map(); let R = 0, C = 0, cut = false;
      all(first(x, 'sheetData'), 'c').forEach(c => { const p = pos(at(c, 'r')); if (!p) return; if (p[0] > 500 || p[1] > 60) { cut = true; return; }
        const t = at(c, 't'), raw = kid(c, 'v') ? kid(c, 'v').textContent : '', s = xf[Number(at(c, 's'))] || {}; let v = raw, num = false;
        if (t === 's') v = si[Number(raw)] || ''; else if (t === 'inlineStr') v = all(kid(c, 'is'), 't').map(y => y.textContent).join(''); else if (t === 'b') v = raw === '1' ? 'VRAI' : 'FAUX';
        else if (t !== 'str' && t !== 'e' && t !== 'd' && raw !== '' && isFinite(raw)) { num = true; v = isDate(s.f) ? dateFmt(Number(raw), s.f, d1904) : numFmt(Number(raw), s.f); }
        if (v === '' && !s.bg) return; cells.set(p.join(), { v, s, num }); R = Math.max(R, p[0]); C = Math.max(C, p[1]); });
      if (!cells.size) return wrap.append(el('p', 'hint', 'Cette feuille est vide.'));
      const merge = new Map(), skip = new Set(); all(x, 'mergeCell').forEach(m => { const [a, b] = (at(m, 'ref') || '').split(':').map(pos); if (!a || !b) return; merge.set(a.join(), [Math.min(b[0], R) - a[0] + 1, Math.min(b[1], C) - a[1] + 1]); for (let r = a[0]; r <= Math.min(b[0], R); r++) for (let c = a[1]; c <= Math.min(b[1], C); c++) if (r !== a[0] || c !== a[1]) skip.add(r + ',' + c); });
      const t = el('table'), h = el('tr'); h.append(el('th')); for (let c = 1; c <= C; c++) h.append(el('th', '', col(c))); t.append(h);
      for (let r = 1; r <= R; r++) { const tr = el('tr'); tr.append(el('th', '', r));
        for (let c = 1; c <= C; c++) { const k2 = r + ',' + c; if (skip.has(k2)) continue; const q = cells.get(k2), d = el('td', q && q.num ? 'n' : '', q ? q.v : ''), m = merge.get(k2);
          if (m) { if (m[0] > 1) d.rowSpan = m[0]; if (m[1] > 1) d.colSpan = m[1]; } if (q) { const s = q.s; if (s.b) d.style.fontWeight = '700'; if (s.i) d.style.fontStyle = 'italic'; if (s.bg) { d.style.backgroundColor = s.bg; d.style.color = s.c || '#111'; } else if (s.c) d.style.color = s.c; if (['center', 'right', 'left'].includes(s.a)) d.style.textAlign = s.a; } tr.append(d); }
        t.append(tr); }
      wrap.append(t); if (cut) wrap.append(el('p', 'hint', 'Aperçu limité aux 500 premières lignes et 60 premières colonnes. Télécharge le fichier pour tout voir.'));
    }
    if (!sheets.length) throw new Error('Ce fichier Excel est illisible.');
    sheets.forEach((s, i) => { const b = el('button', '', s.name); b.type = 'button'; b.onclick = () => show(i); tabs.append(b); }); tabs.hidden = sheets.length < 2; show(0);
  }

  /* ----- PowerPoint ----- */
  async function slides(blob, out) {
    const z = await unzip(blob, 'ppt/'), pr = z.xml('ppt/presentation.xml'); if (!pr) throw new Error('Ce fichier PowerPoint est illisible.');
    const rel = z.rels('ppt/presentation.xml'), W = Number(at(first(pr, 'sldSz'), 'cx')) || 12192000, H = Number(at(first(pr, 'sldSz'), 'cy')) || 6858000, theme = {};
    const tp = (Object.values(rel).find(r => r.type === 'theme') || {}).path; kids(first(z.xml(tp), 'clrScheme')).forEach(c => { const v = c.firstElementChild; theme[c.localName] = hex(at(v, 'lastClr') || at(v, 'val')); });
    Object.assign(theme, { tx1: theme.dk1, bg1: theme.lt1, tx2: theme.dk2, bg2: theme.lt2 });
    const color = n => { const f = kid(n, 'solidFill') || (n && ['solidFill', 'fillRef', 'fontRef'].includes(n.localName) ? n : null); if (!f) return ''; const c = f.firstElementChild; let v = c && (c.localName === 'srgbClr' ? hex(at(c, 'val')) : c.localName === 'schemeClr' ? theme[at(c, 'val')] || '' : c.localName === 'sysClr' ? hex(at(c, 'lastClr')) : ''); if (!v) return '';
      const m = Number(at(kid(c, 'lumMod'), 'val') || 1e5) / 1e5, o = Number(at(kid(c, 'lumOff'), 'val') || 0) / 1e5; if (m !== 1 || o) v = '#' + [1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(v.slice(i, i + 2), 16) * m + 255 * o))).toString(16).padStart(2, '0')).join(''); return v; };
    const ph = s => first(kid(s, 'nvSpPr') || kid(s, 'nvPicPr'), 'ph'), key = p => at(p, 'type') || 'body', same = (a, b) => (at(a, 'idx') && at(a, 'idx') === at(b, 'idx')) || key(a).replace('ctrTitle', 'title') === key(b).replace('ctrTitle', 'title');
    const ids = all(first(pr, 'sldIdLst'), 'sldId').map(s => (rel[[...s.attributes].find(a => a.localName === 'id' && a.name !== 'id')?.value] || {}).path).filter(p => p && z.files[p]);
    if (!ids.length) throw new Error('Ce fichier PowerPoint est illisible.');
    const one = path => {
      const x = z.xml(path), R = z.rels(path), lp = (Object.values(R).find(r => r.type === 'slideLayout') || {}).path, lay = z.xml(lp), mp = lp && (Object.values(z.rels(lp)).find(r => r.type === 'slideMaster') || {}).path, mas = z.xml(mp);
      const page = el('div', 'dv-slide'); page.style.aspectRatio = W + ' / ' + H; const bg = [x, lay, mas].map(d => color(first(first(d, 'bg'), 'bgPr'))).find(Boolean) || theme.bg1; if (bg) page.style.backgroundColor = bg; if (theme.tx1) page.style.color = theme.tx1;
      const up = p => p ? [lay, mas].map(d => all(d, 'sp').find(s => ph(s) && same(ph(s), p))).filter(Boolean) : [];
      const pt = v => v / (W / 12700) * 100 + 'cqw';
      function place(e, xf, g) { const o = kid(xf, 'off'), s = kid(xf, 'ext'); if (!o || !s) return false; const X = g.x + (Number(at(o, 'x')) - g.cx) * g.kx, Y = g.y + (Number(at(o, 'y')) - g.cy) * g.ky, w = Number(at(s, 'cx')) * g.kx, h = Number(at(s, 'cy')) * g.ky; if (![X, Y, w, h].every(isFinite)) return false;
        e.style.left = X / W * 100 + '%'; e.style.top = Y / H * 100 + '%'; e.style.width = w / W * 100 + '%'; e.style.height = h / H * 100 + '%'; const r = Number(at(xf, 'rot')) || 0; if (r) e.style.transform = `rotate(${r / 60000}deg)`; return true; }
      function text(body, e, p, ups) {
        const title = p && /title/i.test(key(p)), ms = kid(first(mas, 'txStyles'), title ? 'titleStyle' : 'bodyStyle'), anchor = [body, ...ups.map(u => kid(u, 'txBody'))].map(b => at(kid(b, 'bodyPr'), 'anchor')).find(Boolean); e.classList.add('a-' + (anchor === 'ctr' ? 'c' : anchor === 'b' ? 'b' : 't'));
        const scale = Number(at(first(kid(body, 'bodyPr'), 'normAutofit'), 'fontScale') || 1e5) / 1e5;
        kids(body, 'p').forEach(a => { const pp = kid(a, 'pPr'), lv = 'lvl' + ((Number(at(pp, 'lvl')) || 0) + 1) + 'pPr', from = [kid(body, 'lstStyle'), ...ups.map(u => kid(kid(u, 'txBody'), 'lstStyle')), p ? ms : null].map(s => kid(s, lv)).filter(Boolean), q = el('p'), get = f => { for (const s of from) { const v = f(s); if (v) return v; } return null; };
          const al = at(pp, 'algn') || get(s => at(s, 'algn')); if (al === 'ctr') q.style.textAlign = 'center'; if (al === 'r') q.style.textAlign = 'right';
          const none = kid(pp, 'buNone') || (!kid(pp, 'buChar') && !kid(pp, 'buAutoNum') && get(s => kid(s, 'buNone') || kid(s, 'buChar') || kid(s, 'buAutoNum'))?.localName !== 'buChar' && !kid(pp, 'buChar')); if (!none && a.textContent.trim()) { q.classList.add('li'); q.style.marginLeft = 1.1 * ((Number(at(pp, 'lvl')) || 0) + 1) + 'em'; q.append(el('span', 'mk', '•')); }
          const dsz = Number(get(s => at(kid(s, 'defRPr'), 'sz'))) || (title ? 4000 : 1800), dc = get(s => color(kid(s, 'defRPr'))); q.style.fontSize = pt(dsz / 100 * scale); if (dc) q.style.color = dc; if (get(s => at(kid(s, 'defRPr'), 'b')) === '1') q.style.fontWeight = '700';
          kids(a).forEach(r => { if (r.localName === 'br') return q.append(el('br')); if (r.localName !== 'r' && r.localName !== 'fld') return; const s = el('span', '', kid(r, 't')?.textContent || ''), rp = kid(r, 'rPr'), sz = Number(at(rp, 'sz')), c = color(rp); if (sz) s.style.fontSize = pt(sz / 100 * scale); if (c) s.style.color = c; if (at(rp, 'b')) s.style.fontWeight = at(rp, 'b') === '1' ? '700' : '400'; if (at(rp, 'i') === '1') s.style.fontStyle = 'italic'; if ((at(rp, 'u') || 'none') !== 'none') s.style.textDecoration = 'underline'; q.append(s); });
          if (!q.textContent) q.append('\u00a0'); e.append(q); });
      }
      function shapes(tree, rels2, g, deco) { for (const s of kids(tree)) {
        if (s.localName === 'grpSp') { const xf = kid(kid(s, 'grpSpPr'), 'xfrm'), o = kid(xf, 'off'), e = kid(xf, 'ext'), co = kid(xf, 'chOff'), ce = kid(xf, 'chExt'); if (o && e && co && ce) { const kx = g.kx * (Number(at(e, 'cx')) / (Number(at(ce, 'cx')) || 1)), ky = g.ky * (Number(at(e, 'cy')) / (Number(at(ce, 'cy')) || 1)); shapes(s, rels2, { x: g.x + (Number(at(o, 'x')) - g.cx) * g.kx, y: g.y + (Number(at(o, 'y')) - g.cy) * g.ky, cx: Number(at(co, 'x')), cy: Number(at(co, 'y')), kx, ky }, deco); } else shapes(s, rels2, g, deco); continue; }
        if (!['sp', 'pic', 'graphicFrame', 'cxnSp'].includes(s.localName)) continue; const p = ph(s); if (deco && p) continue;                       // masque : seulement le décor, pas les textes d'exemple
        const ups = up(p), sp = kid(s, 'spPr'), xf = kid(sp, 'xfrm') || kid(s, 'xfrm') || ups.map(u => kid(kid(u, 'spPr'), 'xfrm')).find(Boolean), e = el('div', 'shp'); if (!place(e, xf, g)) continue;
        if (s.localName === 'pic') { const t = rels2[at(first(s, 'blip'), 'embed')], im = t && z.img(t.path); if (im) e.append(im); else continue; }
        else if (s.localName === 'graphicFrame') { const tb = first(s, 'tbl'); if (tb) { const t = el('table'); kids(tb, 'tr').forEach(r => { const tr = el('tr'); kids(r, 'tc').forEach(c => { if (at(c, 'hMerge') === '1' || at(c, 'vMerge') === '1') return; const d = el('td'); if (Number(at(c, 'gridSpan')) > 1) d.colSpan = Math.min(60, Number(at(c, 'gridSpan'))); if (Number(at(c, 'rowSpan')) > 1) d.rowSpan = Math.min(200, Number(at(c, 'rowSpan'))); const f = color(kid(c, 'tcPr')); if (f) d.style.backgroundColor = f; text(kid(c, 'txBody'), d, null, []); tr.append(d); }); t.append(tr); }); e.append(t); e.classList.add('tb'); } else { e.classList.add('todo'); e.append(el('span', '', 'Graphique ou schéma : visible en téléchargeant le fichier')); } }
        else { const f = color(sp) || (kid(sp, 'noFill') ? '' : ups.map(u => color(kid(u, 'spPr'))).find(Boolean) || (at(kid(kid(s, 'style'), 'fillRef'), 'idx') > 0 && !kid(sp, 'gradFill') && s.localName === 'sp' ? color(kid(kid(s, 'style'), 'fillRef')) : '')); if (f) e.style.backgroundColor = f; const tc = color(kid(kid(s, 'style'), 'fontRef')); if (tc && f) e.style.color = tc; const ln = kid(sp, 'ln'), lc = color(ln); if (lc) e.style.border = `max(1px, ${pt((Number(at(ln, 'w')) || 9525) / 12700)}) solid ${lc}`; const geo = at(kid(sp, 'prstGeom'), 'prst'); if (geo === 'ellipse') e.style.borderRadius = '50%'; if (geo === 'roundRect') e.style.borderRadius = '1.2cqw'; if (kid(s, 'txBody')) text(kid(s, 'txBody'), e, p, ups); }
        page.append(e); } }
      const G = { x: 0, y: 0, cx: 0, cy: 0, kx: 1, ky: 1 };
      if (mas && at(lay && lay.documentElement, 'showMasterSp') !== '0') shapes(first(mas, 'spTree'), z.rels(mp), G, true); if (lay) shapes(first(lay, 'spTree'), z.rels(lp), G, true); shapes(first(x, 'spTree'), R, G, false); return page;
    };
    ids.slice(0, 150).forEach((p, i) => { const f = el('figure', 'dv-fig'); let s; try { s = one(p); } catch (e) { console.warn('diapo', e); s = el('div', 'dv-slide todo'); s.style.aspectRatio = W + ' / ' + H; s.append(el('span', '', 'Cette diapositive ne peut pas être affichée ici.')); } f.append(s, el('figcaption', '', `${i + 1} / ${ids.length}`)); out.append(f); });
  }

  /* ----- PDF : pages dessinées au fur et à mesure du défilement ----- */
  let task = null, watch = null;
  async function pdf(blob, out) {
    const me = job, { lib, options } = await utils.pdfLib(), data = new Uint8Array(await blob.arrayBuffer()); alive(me); task = lib.getDocument({ data, ...options });
    let doc; try { doc = await task.promise; } catch (e) { alive(me); throw new Error(e && e.name === 'PasswordException' ? 'Ce PDF est protégé par un mot de passe : télécharge-le pour l’ouvrir.' : 'Ce PDF est abîmé ou illisible.'); }
    alive(me); const p1 = await doc.getPage(1); alive(me); const v0 = p1.getViewport({ scale: 1 }), queue = new Set(); let busy = false;
    async function next() {
      if (busy) return; const f = queue.values().next().value; if (!f) return; queue.delete(f); busy = true;
      try { const pg = await doc.getPage(f.n), v1 = pg.getViewport({ scale: 1 }); f.style.aspectRatio = v1.width + ' / ' + v1.height; const w = f.clientWidth || 700, v = pg.getViewport({ scale: Math.min(w * Math.min(2, devicePixelRatio || 1), 4000) / v1.width }), c = el('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
        await pg.render({ canvas: c, viewport: v, background: '#fff' }).promise; f.replaceChildren(c); f.done = w; } catch (e) { if (task) console.warn('pdf', e); }
      busy = false; next();
    }
    watch = new IntersectionObserver(es => es.forEach(e => { const f = e.target; if (!e.isIntersecting) return queue.delete(f); if (f.done !== f.clientWidth) { queue.add(f); next(); } }), { root: out, rootMargin: '600px 0px' });
    for (let i = 1; i <= Math.min(doc.numPages, 500); i++) { const f = el('div', 'dv-page dv-pdf'); f.n = i; f.style.aspectRatio = v0.width + ' / ' + v0.height; out.append(f); watch.observe(f); }
    out.redraw = () => [...out.querySelectorAll('.dv-pdf')].forEach(f => { watch.unobserve(f); watch.observe(f); });
  }

  /* ----- Fenêtre d'aperçu ----- */
  let cur = null, job = 0, zoom = 1;
  function save(blob, name) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
  function clear() { job++; if (watch) { watch.disconnect(); watch = null; } if (task) { const t = task; task = null; t.destroy().catch(() => {}); } urls.forEach(u => URL.revokeObjectURL(u)); urls = []; const b = $('#docBody'); b.replaceChildren(); b.className = 'doc-body'; b.redraw = null; b.style.removeProperty('--z'); cur = null; }
  const setZoom = z => { zoom = Math.min(3, Math.max(.5, z)); const b = $('#docBody'); b.style.setProperty('--z', zoom); $('#docZoom').textContent = Math.round(zoom * 100) + ' %'; if (b.redraw) requestAnimationFrame(b.redraw); };
  async function open(doc, getBlob) {
    clear(); const me = job, body = $('#docBody'); $('#docName').textContent = doc.name; setZoom(1); $('#docDl').disabled = true; $('#docNote').hidden = true;
    body.append(el('p', 'doc-wait', 'Ouverture du document…')); if (!$('#dlgDoc').open) $('#dlgDoc').showModal();
    try {
      const blob = await getBlob(); if (me !== job) return; cur = { blob, name: doc.name }; $('#docDl').disabled = false;
      const f = { pdf, docx: word, xlsx: excel, pptx: slides }[doc.ext];
      if (!f) throw new Error(`Les anciens fichiers .${doc.ext} n’ont pas d’aperçu. Télécharge-le, ou enregistre-le en .${doc.ext}x pour le voir ici.`);
      body.replaceChildren(); await f(blob, body); if (me !== job) return;
      $('#docNote').hidden = doc.ext === 'pdf'; body.scrollTop = 0;
    } catch (e) { if (me !== job) return; console.warn('aperçu', e); body.className = 'doc-body'; const p = el('p', 'doc-wait', /[éà’]|\s/.test(e.message || '') && e.name === 'Error' ? e.message : 'L’aperçu de ce fichier n’est pas possible. Télécharge-le pour l’ouvrir.'); body.replaceChildren(p); }
  }
  $('#docDl').addEventListener('click', () => { if (cur) save(cur.blob, cur.name); });
  $('#docIn').addEventListener('click', () => setZoom(zoom + .25)); $('#docOut').addEventListener('click', () => setZoom(zoom - .25));
  $('#dlgDoc').addEventListener('close', clear);
  return { check, open, save, script, fmtSize, TYPES };
})();
