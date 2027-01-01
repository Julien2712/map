'use strict';
/* Backend Supabase. Le site est réservé aux personnes invitées : sans compte (e-mail + mot de passe) invité par un administrateur,
   la base ne renvoie rien. Les droits (par onglet, et sur les infos sensibles) sont vérifiés par la base, jamais seulement par le site. */
Pith.backends = Pith.backends || {};
Pith.backends.supabase = (() => {
  const { config, model, utils } = Pith;
  const COLS = 'id,domain,title,category,severity,place,address,description,lat,lng,geom,icon,points,sketch,project_id,up_count,down_count,flag_count,status,resolved_by,resolved_at,hidden,created_at,updated_at';
  const missing = e => !!e && (/^(42703|42P01|42883|PGRST202|PGRST204|PGRST205)$/.test(e.code || '') || /does not exist|schema cache/i.test(e.message || ''));
  const NOBODY = { id: null, anonymous: true, email: null, role: null, name: null, member: false, sensitive: false, rights: {}, setup: false };
  const listeners = [];
  // Avant init() (ou si la bibliothèque n'a pas pu se charger), toute action renvoie un message clair.
  let sb = new Proxy({}, { get() { throw new Error('Connexion au serveur impossible. Recharge la page.'); } });
  let pendingSignup = null, cur = { ...NOBODY };

  // Traduit les erreurs techniques en messages clairs (les messages de la base sont déjà en français).
  function fail(error, fallback) {
    if (!error) return null;
    const m = String(error.message || '');
    if (error.code === '42501' || /permission denied|row-level security/i.test(m)) return new Error('Action non autorisée.');
    if (error.code === 'P0001' || error.code === '22023' || error.code === '23514') {
      if (/reports_category_check/.test(m)) return new Error('Ce type n’est pas encore activé : un administrateur doit lancer le dernier fichier SQL dans Supabase.');
      if (error.code === '23514') return new Error('Certaines valeurs ne sont pas acceptées.');
      return new Error(m);
    }
    if (/Failed to fetch|NetworkError|network/i.test(m)) return new Error('Connexion impossible. Vérifie ta connexion internet.');
    if (/Invalid login credentials/i.test(m)) return new Error('E-mail ou mot de passe incorrect.');
    if (/already registered|already been registered/i.test(m)) return new Error('Un compte existe déjà avec cet e-mail.');
    if (/password/i.test(m) && /(weak|short|least|characters|pwned|compromised)/i.test(m)) return new Error('Mot de passe trop faible : 10 caractères minimum, évite les mots de passe courants.');
    if (/rate limit|too many/i.test(m) || error.status === 429) return new Error('Trop de tentatives. Réessaie dans quelques minutes.');
    return new Error(fallback || 'Une erreur est survenue. Réessaie.');
  }
  const check = (r, fb) => { if (r.error) throw fail(r.error, fb); return r.data; };

  async function refreshUser() {
    const { data } = await sb.auth.getSession();
    const u = data && data.session && data.session.user;
    if (!u) { cur = { ...NOBODY }; return; }
    if (u.is_anonymous) { await sb.auth.signOut({ scope: 'local' }).catch(() => {}); cur = { ...NOBODY }; return; }   // ancienne session de visiteur : elle n'ouvre plus rien
    const next = { ...NOBODY, id: u.id, anonymous: false, email: u.email || null, role: 'user' };
    const read = () => sb.from('profiles').select('role,display_name').eq('id', u.id).maybeSingle();
    let p = await read();
    if (!p.data && !p.error) { await sb.rpc('complete_signup'); p = await read(); }   // crée le profil la 1re fois seulement
    if (p.data) { next.role = p.data.role === 'admin' ? 'admin' : 'user'; next.name = p.data.display_name || null; }
    const a = await sb.rpc('my_rights');
    if (a.error) { if (missing(a.error)) next.setup = true; else throw fail(a.error, 'Impossible de vérifier tes droits. Réessaie.'); }
    else if (a.data && typeof a.data === 'object') {
      next.member = a.data.member === true; next.sensitive = a.data.sensitive === true;
      for (const k of Object.keys(a.data.tabs || {})) next.rights[k] = [1, 2].includes(a.data.tabs[k]) ? a.data.tabs[k] : 0;
    }
    cur = next;
  }
  const ensureSession = async () => { if (!cur.id) throw new Error('Connecte-toi d’abord.'); };
  const ghost = () => !cur.id;

  const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
  /* Liens de photos déjà obtenus, réutilisés pendant 50 min : la même image n'est pas retéléchargée à chaque vote. Vidé quand on change de session. */
  const signed = new Map();

  /* Ajoute à chaque signalement sa photo (si on a le droit de la voir : validée, ou la nôtre, ou on est admin). */
  async function withPhotos(raw) {
    const list = raw || [], ids = list.map(r => r.id).filter(utils.isUuid);
    if (!ids.length) return [];
    // Par paquets de 100 : au-delà, l'adresse de la requête serait trop longue et les photos ne s'afficheraient plus.
    const ph = (await Promise.all(chunks(ids, 100).map(part => sb.from('report_photos').select('id,report_id,path,approved').in('report_id', part).order('created_at')))).flatMap(r => r.data || []);
    /* Photos privées : un lien temporaire (2 h) par photo, que le serveur n'accorde que si on a le droit de la voir. */
    const now = Date.now(), paths = ph.map(x => x.path).filter(x => typeof x === 'string' && model.PATH.test(x) && !(signed.has(x) && signed.get(x).until > now));
    await Promise.all(chunks(paths, 500).map(async part => {
      const sg = await sb.storage.from('report-photos').createSignedUrls(part, 7200);
      for (const x of (sg.data || [])) if (x && !x.error && x.path && x.signedUrl) signed.set(x.path, { url: x.signedUrl, until: now + 3000e3 });
    }));
    const by = new Map();
    for (const x of ph) { if (!by.has(x.report_id)) by.set(x.report_id, []); by.get(x.report_id).push({ id: x.id, path: x.path, approved: x.approved === true, signed: (signed.get(x.path) || {}).url }); }
    return list.map(r => model.fromRow({ ...r, photos: by.get(r.id) || [] })).filter(Boolean);
  }
  const one = async id => (await withPhotos([check(await sb.from('reports').select(COLS).eq('id', id).single())]))[0];

  return {
    name: 'supabase',
    async init() {
      if (!window.supabase) throw new Error('Connexion au serveur impossible. Recharge la page.');
      sb = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
      });
      // setTimeout : on n'appelle jamais Supabase depuis son propre rappel (risque de blocage connu).
      sb.auth.onAuthStateChange(event => { if (event === 'INITIAL_SESSION') return; if (event === 'SIGNED_OUT') signed.clear(); setTimeout(async () => { if (event !== 'TOKEN_REFRESHED') await refreshUser().catch(() => {}); listeners.forEach(f => f(event)); }, 0); });
      await refreshUser();
    },
    user() { return { ...cur }; },
    onAuthChange(f) { listeners.push(f); },

    /* early : reçoit la liste sans les photos dès qu'elle arrive (connexion lente) */
    async listReports(early) {
      if (ghost() || !cur.member) return [];
      const rows = []; let n = 1000;
      for (let from = 0; n === 1000 && from < 10000; from += 1000) {       // la base rend 1000 fiches au maximum à la fois
        const part = check(await sb.from('reports').select(COLS).order('created_at', { ascending: false }).order('id').range(from, from + 999), 'Impossible de charger les fiches.'); rows.push(...part); n = part.length;
      }
      if (early) early(rows.map(model.fromRow).filter(Boolean)); return withPhotos(rows);
    },

    /* Critères et documents des fiches demandées : Map id → { details, docs }. La base ne renvoie que ce qu'on a le droit de voir. */
    async sheets(ids) {
      const out = new Map(ids.map(id => [id, { details: null, docs: [] }]));
      await Promise.all(chunks(ids.filter(utils.isUuid), 100).map(async part => {
        const [d, v, f] = await Promise.all([sb.from('report_details').select('report_id,data').in('report_id', part), cur.sensitive ? sb.from('report_private').select('report_id,data').in('report_id', part) : { data: [] }, sb.from('report_documents').select('id,report_id,path,name,size,is_public').in('report_id', part).order('created_at')]);
        for (const x of check(d, 'Impossible de charger la fiche.')) if (out.has(x.report_id)) out.get(x.report_id).details = x.data;
        for (const x of check(v, 'Impossible de charger la fiche.')) if (out.has(x.report_id)) { const o = out.get(x.report_id); o.details = { ...(o.details || {}), ...x.data }; }
        for (const x of check(f, 'Impossible de charger les documents.')) { const k = model.docRow(x); if (k && out.has(x.report_id)) out.get(x.report_id).docs.push(k); }
      }));
      return out;
    },
    /* Les critères « p_… » (propriétaire, loyer, procédure…) vont dans une table à part, réservée aux personnes autorisées. */
    async saveDetails(id, data) {
      const open = {}, secret = {}; for (const k of Object.keys(data)) (k.startsWith('p_') ? secret : open)[k] = data[k];
      check(await sb.from('report_details').upsert({ report_id: id, data: open }, { onConflict: 'report_id' }), 'Critères non enregistrés.');
      if (cur.sensitive) check(await sb.from('report_private').upsert({ report_id: id, data: secret }, { onConflict: 'report_id' }), 'Infos sensibles non enregistrées.');
    },

    /* Commentaires d'une fiche, du plus ancien au plus récent */
    async comments(id) { return check(await sb.from('report_comments').select('id,author,author_name,body,created_at').eq('report_id', id).order('created_at').limit(500), 'Impossible de charger les commentaires.').map(model.commentRow).filter(Boolean); },
    async addComment(id, body) { check(await sb.from('report_comments').insert({ report_id: id, body }), 'Commentaire non envoyé.'); },
    async removeComment(id) { const r = check(await sb.from('report_comments').delete().eq('id', id).select('id'), 'Impossible de supprimer.'); if (!r.length) throw new Error('Action non autorisée.'); },
    async setName(name) { check(await sb.from('profiles').update({ display_name: name }).eq('id', cur.id), 'Nom non enregistré.'); cur = { ...cur, name }; },
    async addDoc(id, file, name, ext, mime, isPublic) {
      const path = `${cur.id}/${utils.uid()}.${ext}`, box = sb.storage.from('report-docs');
      const up = await box.upload(path, new Blob([file], { type: mime }), { contentType: mime, upsert: false });
      if (up.error) throw new Error(/exceeded|too large|size/i.test(up.error.message || '') ? 'Document trop lourd (20 Mo maximum).' : 'Envoi du document impossible.');
      const r = await sb.from('report_documents').insert({ report_id: id, path, name, size: file.size, is_public: !!isPublic });
      if (r.error) { await box.remove([path]).catch(() => {}); throw fail(r.error, 'Impossible d’ajouter le document.'); }
    },
    async setDocPublic(doc, on) { const r = check(await sb.from('report_documents').update({ is_public: !!on }).eq('id', doc.id).select('id'), 'Changement impossible.'); if (!r.length) throw new Error('Action non autorisée.'); },
    async removeDoc(doc) {
      const r = check(await sb.from('report_documents').delete().eq('id', doc.id).select('id'), 'Impossible de retirer le document.'); if (!r.length) throw new Error('Action non autorisée.');
      await sb.storage.from('report-docs').remove([doc.path]).catch(() => {});
    },
    async docBlob(doc) {
      const r = await sb.storage.from('report-docs').download(doc.path);
      if (r.error || !r.data) throw new Error('Document introuvable, ou tu n’as plus le droit de le voir.');
      return r.data;
    },
    /* Fichiers dont la fiche a été supprimée : effacés quand un administrateur ouvre l'administration. */
    async cleanDocs() { const r = await sb.rpc('doc_orphans'), ok = (r.data || []).filter(p => typeof p === 'string' && model.DOC_PATH.test(p)); if (ok.length) await sb.storage.from('report-docs').remove(ok).catch(() => {}); },
    /* Personnes invitées : { email, rights: { voirie: 0|1|2, … }, sensitive } */
    async listAccess() { return check(await sb.from('members').select('email,rights,sensitive,created_at').order('created_at'), 'Liste des invités indisponible.'); },
    async setAccess(email, rights, sensitive) {                               // l'adresse elle-même n'est jamais modifiable : on change les droits, ou on ajoute
      const r = check(await sb.from('members').update({ rights, sensitive: !!sensitive }).eq('email', email).select('email'), 'Invitation impossible.');
      if (!r.length) check(await sb.from('members').insert({ email, rights, sensitive: !!sensitive }), 'Invitation impossible.');
    },
    async removeAccess(email) { check(await sb.from('members').delete().eq('email', email), 'Retrait impossible.'); },
    async myReportIds() { if (ghost()) return new Set(); const r = check(await sb.from('report_owners').select('report_id')); return new Set(r.map(x => x.report_id).filter(utils.isUuid)); },
    async myVotes() { if (ghost()) return new Map(); const r = check(await sb.from('report_votes').select('report_id,value')); return new Map(r.filter(x => utils.isUuid(x.report_id)).map(x => [x.report_id, x.value === -1 ? -1 : 1])); },
    async myFlags() { if (ghost()) return new Set(); const r = check(await sb.from('report_flags').select('report_id')); return new Set(r.map(x => x.report_id).filter(utils.isUuid)); },

    /* Envoie une photo déjà réduite (JPEG) dans son dossier personnel et renvoie son chemin. */
    async uploadPhoto(blob) {
      await ensureSession();
      const path = `${cur.id}/${utils.uid()}.jpg`;
      const r = await sb.storage.from('report-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' });
      if (r.error) throw new Error(/exceeded|too large|size/i.test(r.error.message || '') ? 'Photo trop lourde.' : (/policy|row-level|security/i.test(r.error.message || '') ? 'Trop de photos envoyées, réessaie plus tard.' : 'Envoi de la photo impossible.'));
      return path;
    },
    /* Rattache une photo à une fiche (4 maximum) : visible tout de suite par les personnes qui ont accès à l'onglet. */
    async addPhoto(id, path) {
      check(await sb.from('report_photos').insert({ report_id: id, path }), 'Impossible d’ajouter la photo (4 maximum par fiche).');
      return one(id);
    },
    async removePhoto(reportId, photoId) {
      if (!utils.isUuid(photoId)) throw new Error('Photo invalide.');
      const old = (await sb.from('report_photos').select('path').eq('id', photoId).maybeSingle()).data;
      check(await sb.from('report_photos').delete().eq('id', photoId), 'Impossible de retirer la photo.');
      if (old && old.path) this.removePhotos([old.path]);
      return one(reportId);
    },
    async removePhotos(paths) {
      const ok = (paths || []).filter(p => typeof p === 'string' && model.PATH.test(p));
      if (ok.length) await sb.storage.from('report-photos').remove(ok).catch(() => {});   // au mieux : l'échec n'empêche rien
    },
    async createReport(d) {
      await ensureSession();
      const row = check(await sb.from('reports').insert({ domain: d.domain, title: d.title, category: d.category, severity: d.severity, place: d.place, address: d.address ?? null, description: d.description, lat: d.lat, lng: d.lng, geom: d.geom, icon: d.icon, points: d.points, sketch: d.sketch, project_id: d.project_id }).select(COLS).single(), 'Impossible d’enregistrer.');
      /* La réponse part avant que la base ait compté le vote de l'auteur : on relit la fiche pour avoir le bon nombre de pouces. */
      try { const full = await one(row.id); if (full && full.id === row.id) return full; } catch { /* on garde la première réponse */ }
      return model.fromRow(row);
    },
    async updateReport(id, patch) {
      const allowed = ['title', 'category', 'severity', 'place', 'address', 'description', 'lat', 'lng', 'status', 'hidden', 'geom', 'icon', 'points', 'sketch', 'project_id'];
      const p = {}; for (const k of allowed) if (k in patch) p[k] = patch[k];
      const r = check(await sb.from('reports').update(p).eq('id', id).select(COLS), 'Impossible de modifier.');
      if (!r.length) throw new Error('Action non autorisée.');
      return (await withPhotos([r[0]]))[0];
    },
    async deleteReport(id) {
      const olds = ((await sb.from('report_photos').select('path').eq('report_id', id)).data || []).map(x => x.path);
      const files = ((await sb.from('report_documents').select('path').eq('report_id', id)).data || []).map(x => x.path);
      const r = check(await sb.from('reports').delete().eq('id', id).select('id'), 'Impossible de supprimer.');
      if (!r.length) throw new Error('Action non autorisée.');
      this.removePhotos(olds); if (files.length) sb.storage.from('report-docs').remove(files).catch(() => {});
    },
    async vote(id, value) {
      await ensureSession();
      if (value === 0) check(await sb.from('report_votes').delete().eq('report_id', id).eq('voter', cur.id));
      else check(await sb.from('report_votes').upsert({ report_id: id, voter: cur.id, value: value > 0 ? 1 : -1 }, { onConflict: 'report_id,voter' }), 'Impossible d’enregistrer ton avis.');
      return one(id);
    },
    async flag(id) {
      await ensureSession();
      const r = await sb.from('report_flags').insert({ report_id: id, user_id: cur.id });
      if (r.error && r.error.code !== '23505') throw fail(r.error, 'Impossible de signaler.');
      const g = await sb.from('reports').select(COLS).eq('id', id).maybeSingle();
      return g.data ? (await withPhotos([g.data]))[0] : null;
    },
    async nearby(lat, lng, radius, domain) {
      const r = check(await sb.rpc('nearby_in', { p_lat: lat, p_lng: lng, p_radius: radius, p_domain: domain }));
      return r.map(x => ({ id: x.id, domain, title: String(x.title).slice(0, 80), category: x.category, severity: Number(x.severity), place: String(x.place).slice(0, 80), up: Number(x.up_count) || 0, down: Number(x.down_count) || 0, distance: Number(x.distance_m) || 0 }))
        .filter(x => utils.isUuid(x.id) && Pith.domains[domain].cats[x.category] && Pith.severities[x.severity]);
    },

    async signUp({ email, password, displayName }) {
      const meta = { display_name: displayName || '', accepted_terms: 'true', terms_version: config.TERMS_VERSION }, captchaToken = await Pith.captcha.token();
      pendingSignup = { email, password, meta };                           // gardés en mémoire le temps de saisir le code
      check(await sb.auth.signUp({ email, password, options: { data: meta, emailRedirectTo: location.origin + location.pathname + '?confirmed=1', ...(captchaToken ? { captchaToken } : {}) } }), 'Création du compte impossible.');
      return { needsConfirmation: true, email };
    },
    async refresh() { await refreshUser(); },
    async confirmSignup(code) {
      if (!pendingSignup) throw new Error('Recommence l’inscription.');
      if (!/^\d{6,10}$/.test(code)) throw new Error('Le code est composé de chiffres uniquement.');
      check(await sb.auth.verifyOtp({ email: pendingSignup.email, token: code, type: 'signup' }), 'Code incorrect ou expiré.');
      /* Si quelqu'un d'autre avait commencé une inscription avec cette adresse, Supabase a gardé SON mot de passe :
         on remet toujours celui de la personne qui vient de prouver qu'elle reçoit les e-mails, et on ferme toute autre session. */
      const mine = pendingSignup, up = await sb.auth.updateUser({ password: mine.password, data: mine.meta });
      if (up.error && up.error.code !== 'same_password' && !/different from the old/i.test(up.error.message || '')) { await sb.auth.signOut().catch(() => {}); throw new Error('Ton adresse est confirmée, mais le mot de passe n’a pas pu être enregistré. Utilise « Mot de passe oublié ».'); }
      await sb.auth.signOut({ scope: 'others' }).catch(() => {});
      pendingSignup = null; await refreshUser();
    },
    async signIn({ email, password }) { const captchaToken = await Pith.captcha.token(); check(await sb.auth.signInWithPassword({ email, password, ...(captchaToken ? { options: { captchaToken } } : {}) })); await refreshUser(); },
    async signOut() { await sb.auth.signOut(); await refreshUser(); },
    async resetPassword(email) { const captchaToken = await Pith.captcha.token(); check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '?type=recovery', ...(captchaToken ? { captchaToken } : {}) }), 'Envoi impossible.'); },
    /* Changement de mot de passe / d'e-mail : code à 6 chiffres envoyé à l'adresse actuelle, saisi sur le site. */
    async sendCode() {
      if (ghost() || cur.anonymous || !cur.email) throw new Error('Connecte-toi d’abord.');
      const captchaToken = await Pith.captcha.token();
      check(await sb.auth.signInWithOtp({ email: cur.email, options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) } }), 'Envoi impossible, réessaie dans une minute.');
    },
    async verifyCode(code) {
      if (!/^\d{6,10}$/.test(code)) throw new Error('Le code est composé de chiffres uniquement.');
      check(await sb.auth.verifyOtp({ email: cur.email, token: code, type: 'email' }), 'Code incorrect ou expiré.');
      await refreshUser();
    },
    async changeEmail(email) {
      if (ghost() || cur.anonymous) throw new Error('Connecte-toi d’abord.');
      check(await sb.auth.updateUser({ email }), 'Changement impossible.');
      return { pending: true };
    },
    async confirmNewEmail(email, code) {
      if (!/^\d{6,10}$/.test(code)) throw new Error('Le code est composé de chiffres uniquement.');
      check(await sb.auth.verifyOtp({ email, token: code, type: 'email_change' }), 'Code incorrect ou expiré.');
      await refreshUser();
    },
    async updatePassword(pw) { check(await sb.auth.updateUser({ password: pw }), 'Changement impossible.'); },
    async exportData() { if (ghost()) return { info: 'Aucune donnée : ce navigateur n’a encore ni session, ni signalement, ni avis.' }; return check(await sb.rpc('export_my_data'), 'Export impossible.'); },
    async deleteAccount(withReports) {
      let paths = [];
      if (withReports && !ghost()) {                                      // on récupère les photos avant que le lien auteur disparaisse
        const ids = [...await this.myReportIds()];
        paths = (await Promise.all(chunks(ids, 100).map(part => sb.from('report_photos').select('path').in('report_id', part)))).flatMap(r => r.data || []).map(x => x.path).filter(Boolean);
      }
      if (ghost()) { await sb.auth.signOut({ scope: 'local' }); return; }  // aucune session : rien n'est stocké côté serveur
      check(await sb.rpc('delete_my_account', { delete_reports: !!withReports }), 'Suppression impossible.');
      await this.removePhotos(paths);
      await sb.auth.signOut({ scope: 'local' }); await refreshUser();
    },
    async adminListUsers() { return check(await sb.rpc('admin_list_users'), 'Liste indisponible.'); },
    async adminSetRole(id, role) { check(await sb.rpc('admin_set_role', { target: id, new_role: role }), 'Changement impossible.'); },
    async adminDeleteUser(id, withReports) { check(await sb.rpc('admin_delete_user', { target: id, delete_reports: !!withReports }), 'Suppression impossible.'); }
  };
})();
