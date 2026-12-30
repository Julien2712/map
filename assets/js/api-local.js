'use strict';
/* Mode LOCAL de développement : tout est stocké dans le navigateur.
   Aucune sécurité réelle : à n'utiliser que pour tester l'interface (SUPABASE_URL vide).
   Reproduit les règles principales de la base (votes, résolution, masquage, doublons). */
Pith.backends = Pith.backends || {};
Pith.backends.local = (() => {
  const { utils, model } = Pith;
  const KEY = 'pith_local_dev_v1';
  let listeners = [];
  const files = new Map();                                                // documents : gardés en mémoire seulement
  const todayMinus = d => new Date(Date.now() - d * 864e5).toISOString();

  function seed() {
    const mk = (title, category, severity, place, description, lat, lng, up, days) => ({
      id: utils.uid(), title, category, severity, place, description, lat, lng,
      up_count: up, down_count: 0, flag_count: 0, status: 'open', resolved_by: null, hidden: false,
      created_at: todayMinus(days), updated_at: todayMinus(days) });
    return { reports: [
      mk('Trottoir défoncé', 'voirie', 2, 'Rue de la République', 'Plusieurs dalles soulevées, difficile pour les poussettes. (exemple)', 48.1729, 2.2508, 3, 4),
      mk('Lampadaire éteint', 'eclairage', 2, 'Boulevard Beauvallet', 'Éteint depuis plusieurs jours, la zone est très sombre le soir. (exemple)', 48.1702, 2.2531, 5, 9),
      mk('Dépôt sauvage', 'proprete', 1, 'Sortie de la ville', 'Sacs et encombrants déposés au bord du chemin. (exemple)', 48.1788, 2.2631, 2, 2),
      mk('Banc cassé', 'mobilier', 1, 'Place du Martroi', 'Une planche manque sur le banc côté nord. (exemple)', 48.1737, 2.2514, 1, 1),
      mk('Nid-de-poule profond', 'voirie', 3, 'Avenue de la Gare', 'Dangereux pour les vélos et les deux-roues. (exemple)', 48.1693, 2.2478, 7, 6)
    ], owners: {}, votes: {}, flags: {}, me: { id: utils.uid(), anonymous: true, email: null, role: null, name: null }, users: [] };
  }
  let db;
  function load() { try { db = JSON.parse(utils.safeGet(localStorage, KEY) || 'null'); } catch { db = null; } if (!db || !Array.isArray(db.reports)) db = seed(); purge(); }
  /* Comme en base : un signalement réparé est supprimé 24 h plus tard. */
  function purge() {
    const limit = Date.now() - 864e5;
    const gone = db.reports.filter(r => (r.domain || 'voirie') === 'voirie' && r.status === 'resolved' && r.resolved_at && new Date(r.resolved_at).getTime() < limit).map(r => r.id);
    if (gone.length) { db.reports = db.reports.filter(r => !gone.includes(r.id)); gone.forEach(id => { delete db.owners[id]; delete db.votes[id]; delete db.flags[id]; }); }
  }
  const stamp = (r, before) => { if (r.status === 'resolved' && before !== 'resolved') r.resolved_at = new Date().toISOString(); else if (r.status !== 'resolved') r.resolved_at = null; };
  const save = () => utils.safeSet(localStorage, KEY, JSON.stringify(db));
  const emit = ev => listeners.forEach(f => f(ev));
  const me = () => db.me;
  const isAdmin = () => me().role === 'admin';
  const isTeam = d => (d || 'voirie').startsWith('projet');
  const level = () => me().role === 'admin' ? 2 : me().anonymous ? 0 : ((db.access || {})[String(me().email).toLowerCase()] === undefined ? 0 : (db.access[String(me().email).toLowerCase()] ? 2 : 1));
  const canEdit = r => isTeam(r.domain) ? level() === 2 : db.owners[r.id] === me().id || isAdmin();
  const find = id => db.reports.find(r => r.id === id);

  function recount(r) {
    const votes = Object.values(db.votes[r.id] || {});
    r.up_count = votes.filter(v => v === 1).length; r.down_count = votes.filter(v => v === -1).length;
    if (r.resolved_by !== 'admin') {
      const before = r.status;
      if ((r.domain || 'voirie') === 'voirie' && r.down_count >= 3 && r.down_count - r.up_count >= 3) { r.status = 'resolved'; r.resolved_by = 'votes'; }
      else if (r.resolved_by === 'votes') { r.status = 'open'; r.resolved_by = null; }
      stamp(r, before);
    }
  }
  const visible = r => isTeam(r.domain) ? level() >= 1 : !r.hidden || db.owners[r.id] === me().id || isAdmin();
  const dist = (a, b) => utils.distance([a.lat, a.lng], [b.lat, b.lng]);
  // Une photo n'est montrée que si elle est validée, ou si c'est celle de l'auteur / de l'admin.
  const out = r => {
    const mine = db.owners[r.id] === me().id || isAdmin();
    const c = { ...r, photos: (r.photos || []).filter(p => p.approved || mine).map(p => ({ id: p.id, photo: p.photo, approved: p.approved })) };
    return model.fromRow(c);
  };
  const guard = ok => { if (!ok) throw new Error('Action non autorisée.'); };

  return {
    name: 'local',
    async init() { load(); save(); },
    user() { const u = me(); return { id: u.id, anonymous: u.anonymous, email: u.email, role: u.role, name: u.name, level: level() }; },
    onAuthChange(f) { listeners.push(f); },

    ready() { return true; },
    async sheets(ids) {
      const S = db.sheets || {};
      return new Map(ids.map(id => { const r = find(id), s = S[id] || {}, ok = r && visible(r);
        return [id, { details: ok && (r.domain === 'muni' || level() >= 1) ? s.details || null : null, docs: ok ? (s.docs || []).filter(d => d.is_public || level() >= 1).map(model.docRow).filter(Boolean) : [] }]; }));
    },
    async saveDetails(id, data) { guard(level() === 2); db.sheets = db.sheets || {}; (db.sheets[id] = db.sheets[id] || {}).details = data; save(); },
    async addDoc(id, file, name, ext, mime, isPublic) {
      guard(level() === 2); db.sheets = db.sheets || {}; const s = db.sheets[id] = db.sheets[id] || {}; s.docs = s.docs || [];
      const d = { id: utils.uid(), path: `${utils.uid()}/${utils.uid()}.${ext}`, name, size: file.size, is_public: !!isPublic }; files.set(d.path, file); s.docs.push(d); save();
    },
    async setDocPublic(doc, on) { guard(level() === 2); for (const s of Object.values(db.sheets || {})) for (const d of s.docs || []) if (d.id === doc.id) d.is_public = !!on; save(); },
    async removeDoc(doc) { guard(level() === 2); for (const s of Object.values(db.sheets || {})) s.docs = (s.docs || []).filter(d => d.id !== doc.id); save(); },
    async docBlob(doc) { const f = files.get(doc.path); if (!f) throw new Error('Mode local : les documents sont oubliés au rechargement de la page.'); return f; },
    async cleanDocs() {},
    async listAccess() { guard(isAdmin()); return Object.entries(db.access || {}).map(([email, can_edit]) => ({ email, can_edit })); },
    async setAccess(email, on) { guard(isAdmin()); db.access = db.access || {}; db.access[email] = !!on; save(); },
    async removeAccess(email) { guard(isAdmin()); delete (db.access || {})[email]; save(); },
    async listReports() { return db.reports.filter(visible).map(out).filter(Boolean); },
    async myReportIds() { return new Set(Object.keys(db.owners).filter(id => db.owners[id] === me().id)); },
    async myVotes() { const m = new Map(); for (const id in db.votes) if (db.votes[id][me().id]) m.set(id, db.votes[id][me().id]); return m; },
    async myFlags() { return new Set(Object.keys(db.flags).filter(id => (db.flags[id] || []).includes(me().id))); },

    /* Mode local : la photo (déjà réduite par le navigateur) est gardée sous forme de data-URL. */
    async uploadPhoto(blob) {
      return new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.onerror = () => ko(new Error('Lecture de la photo impossible.')); f.readAsDataURL(blob); });
    },
    async addPhoto(id, ref) {
      const r = find(id); guard(r && canEdit(r));
      r.photos = r.photos || []; if (r.photos.length >= 4) throw new Error('Quatre photos maximum par signalement.');
      r.photos.push({ id: utils.uid(), photo: ref, approved: isAdmin() || isTeam(r.domain) });
      save(); return out(r);
    },
    async removePhoto(id, photoId) {
      const r = find(id); guard(r && canEdit(r));
      r.photos = (r.photos || []).filter(p => p.id !== photoId);
      save(); return out(r);
    },
    async adminPhotoDecision(id, photoId, approve) {
      const r = find(id); guard(r && isAdmin());
      if (approve) { const p = (r.photos || []).find(x => x.id === photoId); if (p) p.approved = true; }
      else r.photos = (r.photos || []).filter(p => p.id !== photoId);
      save(); return out(r);
    },
    async createReport(d) {
      const mine = Object.keys(db.owners).filter(id => db.owners[id] === me().id && Date.now() - new Date(find(id)?.created_at || 0) < 36e5).length;
      guard(!isTeam(d.domain) || level() === 2); if (level() < 2 && mine >= (me().anonymous ? 3 : 10)) throw new Error('Trop de signalements en peu de temps, réessaie dans un moment.');
      const now = new Date().toISOString();
      const r = { id: utils.uid(), ...d, up_count: 1, down_count: 0, flag_count: 0, status: 'open', resolved_by: null, hidden: d.domain === 'prive' && level() < 2, created_at: now, updated_at: now };
      if (isTeam(d.domain)) r.up_count = 0;
      db.reports.unshift(r); db.owners[r.id] = me().id; if (!isTeam(d.domain)) db.votes[r.id] = { [me().id]: 1 }; save();
      return out(r);
    },
    async updateReport(id, patch) {
      const r = find(id); guard(r && canEdit(r));
      for (const k of ['title', 'category', 'severity', 'place', 'address', 'description', 'lat', 'lng', 'geom']) if (k in patch) r[k] = patch[k];
      if (isAdmin() || (isTeam(r.domain) && level() === 2)) {
        if ('status' in patch && patch.status !== r.status) { const before = r.status; r.status = patch.status; r.resolved_by = patch.status === 'resolved' ? 'admin' : null; stamp(r, before); }
        if ('hidden' in patch && isAdmin()) { if (r.hidden && !patch.hidden) { delete db.flags[id]; r.flag_count = 0; } r.hidden = !!patch.hidden; }
      }
      r.updated_at = new Date().toISOString(); save(); return out(r);
    },
    async deleteReport(id) { guard(find(id) && canEdit(find(id))); db.reports = db.reports.filter(r => r.id !== id); save(); },
    async vote(id, value) {
      const r = find(id); guard(r && visible(r)); db.votes[id] = db.votes[id] || {};
      if (value === 0) delete db.votes[id][me().id]; else db.votes[id][me().id] = value > 0 ? 1 : -1;
      recount(r); save(); return out(r);
    },
    async flag(id) {
      const r = find(id); guard(r); db.flags[id] = db.flags[id] || [];
      if (!db.flags[id].includes(me().id)) db.flags[id].push(me().id);
      r.flag_count = db.flags[id].length; if (r.flag_count >= 3) r.hidden = true; save(); return out(r);
    },
    async nearby(lat, lng, radius, domain) {
      return db.reports.filter(r => !r.hidden && r.status !== 'resolved' && (r.domain || 'voirie') === domain && visible(r))
        .map(r => ({ r, d: dist({ lat, lng }, r) })).filter(x => x.d <= Math.min(200, Math.max(5, radius))).sort((a, b) => a.d - b.d).slice(0, 5)
        .map(x => ({ ...out(x.r), distance: Math.round(x.d) })).filter(x => x.id);
    },

    /* Comptes : simulés (développement). admin@local.test devient administrateur. */
    async signUp({ email, displayName }) { db.me = { id: db.me.id, anonymous: false, email, role: email === 'admin@local.test' ? 'admin' : 'user', name: displayName || null }; save(); emit('SIGNED_IN'); return { needsConfirmation: false }; },
    async signIn({ email }) { db.me = { id: db.me.id, anonymous: false, email, role: email === 'admin@local.test' ? 'admin' : 'user', name: null }; save(); emit('SIGNED_IN'); },
    async signOut() { db.me = { id: utils.uid(), anonymous: true, email: null, role: null, name: null }; save(); emit('SIGNED_OUT'); },
    async resetPassword() {}, async updatePassword() {},
    /* Mode local : le code est toujours 123456 (aucun e-mail n'est envoyé) */
    async sendCode() { if (db.me.anonymous) throw new Error('Connecte-toi d’abord.'); },
    async verifyCode(c) { if (c !== '123456') throw new Error('Code incorrect (mode local : 123456).'); },
    async confirmNewEmail(email, c) { if (c !== '123456') throw new Error('Code incorrect (mode local : 123456).'); db.me.email = email; save(); emit('USER_UPDATED'); },
    async changeEmail(email) { if (db.me.anonymous) throw new Error('Connecte-toi d’abord.'); return { pending: true }; },
    async exportData() { return { mode: 'local', reports: db.reports.filter(r => db.owners[r.id] === me().id) }; },
    async deleteAccount(withReports) {
      if (withReports) db.reports = db.reports.filter(r => db.owners[r.id] !== me().id);
      for (const id of Object.keys(db.owners)) if (db.owners[id] === me().id) delete db.owners[id];
      db.me = { id: utils.uid(), anonymous: true, email: null, role: null, name: null }; save(); emit('SIGNED_OUT');
    },
    async adminListUsers() { guard(isAdmin()); return [{ id: me().id, email: me().email, display_name: me().name, role: 'admin', created_at: todayMinus(1), reports_count: 0 }]; },
    async adminSetRole() { guard(isAdmin()); }, async adminDeleteUser() { guard(isAdmin()); }
  };
})();
