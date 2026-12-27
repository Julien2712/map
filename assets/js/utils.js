'use strict';
Pith.utils = (() => {
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const todayISO = () => iso(new Date());
  const esc = s => String(s).replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (crypto.getRandomValues(new Uint8Array(1))[0] & 15).toString(16)));
  const isUuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  /* Adresse d'un point : géocodage public de l'IGN (Géoplateforme), avec l'ancienne API Adresse en secours (son arrêt est annoncé).
     Renvoie « n° rue, CP ville » ou null (échec, hors adresse, trop loin), en 4 s maximum au total. */
  const GEO = ['https://data.geopf.fr/geocodage/reverse', 'https://api-adresse.data.gouv.fr/reverse/'];
  async function reverseAddress(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 4000);
    try {
      let data = null;
      for (const base of GEO) {
        try {
          const res = await fetch(`${base}?lon=${lng.toFixed(6)}&lat=${lat.toFixed(6)}&limit=1`, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
          if (res.ok) { data = await res.json(); break; }
        } catch { if (ctl.signal.aborted) return null; }           // service injoignable : on essaie le suivant
      }
      const p = (((data && data.features) || [])[0] || {}).properties;
      if (!p || typeof p.name !== 'string' || !(Number(p.distance) <= 80)) return null;
      const clean = v => String(v == null ? '' : v).replace(/[<>\u0000-\u001F\u007F]/g, '').trim();
      const out = [clean(p.name), [clean(p.postcode), clean(p.city)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      return out && out.length <= 160 ? out : null;
    } catch { return null; } finally { clearTimeout(t); }
  }
  const ago = iso => {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 90) return 'à l\u2019instant';
    if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
    if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
    if (s < 86400 * 30) { const d = Math.round(s / 86400); return `il y a ${d} jour${d > 1 ? 's' : ''}`; }
    return 'le ' + new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  };
  const fmtDate = (d, opts) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', opts);
  const safeGet = (s, k) => { try { return s.getItem(k); } catch { return null; } };
  const safeSet = (s, k, v) => { try { s.setItem(k, v); } catch { /* stockage indisponible */ } };
  const safeDel = (s, k) => { try { s.removeItem(k); } catch { /* idem */ } };

  /* Distance en mètres entre deux points [lat, lng] (formule de haversine). */
  function distance(a, b) {
    const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  }

  async function sha256(text) {
    if (!(window.crypto && crypto.subtle)) throw new Error('crypto indisponible');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* Réduit et réencode une photo en JPEG : le passage par le canvas supprime toutes les métadonnées (GPS, appareil…)
     et neutralise tout contenu piégé. Renvoie un Blob de moins de 350 Ko. */
  async function compressImage(file) {
    if (!file || !/^image\//.test(file.type)) throw new Error('Ce fichier n’est pas une image.');
    if (file.size > 20 * 1024 * 1024) throw new Error('Image trop lourde (20 Mo maximum).');
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { throw new Error('Format d’image non pris en charge (utilise une photo JPEG ou PNG).'); }
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) {
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= 350 * 1024) return blob;
    }
    throw new Error('Image trop complexe, essaie une autre photo.');
  }

  let timer;
  /* Notification : type 'ok' (coche verte), 'info' ou 'error'. « popover » la place au-dessus des fenêtres ouvertes. */
  const TOAST_ICO = { ok: 'M5 10.5l3.4 3.4L15 7', info: 'M10 9v5M10 6v.2', error: 'M10 5.5v5.5M10 14v.2' };
  let toastEnd;
  function toast(msg, type = 'ok') {
    const t = $('#toast'), k = TOAST_ICO[type] ? type : 'ok', text = String(msg), up = typeof t.showPopover === 'function';
    clearTimeout(timer); clearTimeout(toastEnd);
    if (up) { t.popover = 'manual'; try { t.hidePopover(); } catch { /* déjà fermée */ } try { t.showPopover(); } catch { /* reste affichée par le style */ } }
    t.className = 'toast ' + k;
    t.innerHTML = `<i aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${TOAST_ICO[k]}"/></svg></i><span></span>`;
    t.lastElementChild.textContent = text;                         // texte brut : jamais interprété comme du HTML
    void t.offsetWidth; t.classList.add('show');
    timer = setTimeout(() => {
      t.classList.remove('show');
      if (up) toastEnd = setTimeout(() => { try { t.hidePopover(); } catch { /* déjà fermée */ } }, 300);
    }, Math.min(8000, Math.max(3500, text.length * 70)));
  }
  return { $, iso, addDays, todayISO, esc, uid, isUuid, reverseAddress, ago, fmtDate, safeGet, safeSet, safeDel, distance, sha256, compressImage, toast };
})();
