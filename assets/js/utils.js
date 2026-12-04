'use strict';
Pith.utils = (() => {
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const todayISO = () => iso(new Date());
  const esc = s => String(s).replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
  const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
  const fmtDate = (d, opts) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', opts);
  const safeGet = (s, k) => { try { return s.getItem(k); } catch { return null; } };
  const safeSet = (s, k, v) => { try { s.setItem(k, v); } catch { /* stockage indisponible */ } };
  const safeDel = (s, k) => { try { s.removeItem(k); } catch { /* idem */ } };

  async function sha256(text) {
    if (!(window.crypto && crypto.subtle)) throw new Error('crypto indisponible');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  let timer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(timer); timer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  return { $, iso, addDays, todayISO, esc, uid, fmtDate, safeGet, safeSet, safeDel, sha256, toast };
})();
