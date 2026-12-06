'use strict';
/* Backend Supabase. Chaque visiteur reçoit en silence une session ANONYME (pas de compte, pas d'e-mail) :
   elle sert à retrouver ses signalements, à ne voter qu'une fois et à limiter les abus.
   Un compte (e-mail + mot de passe) est facultatif et se « branche » sur cette session. */
Pith.backends = Pith.backends || {};
Pith.backends.supabase = (() => {
  const { config, model, utils } = Pith;
  const COLS = 'id,title,category,severity,place,description,lat,lng,up_count,down_count,flag_count,status,resolved_by,hidden,created_at,updated_at';
  let sb, cur = { id: null, anonymous: true, email: null, role: null, name: null };

  // Traduit les erreurs techniques en messages clairs (les messages de la base sont déjà en français).
  function fail(error, fallback) {
    if (!error) return null;
    const m = String(error.message || '');
    if (error.code === '42501' || /permission denied|row-level security/i.test(m)) return new Error('Action non autorisée.');
    if (error.code === 'P0001' || error.code === '22023' || error.code === '23514') {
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
    if (!u) { cur = { id: null, anonymous: true, email: null, role: null, name: null }; return; }
    cur = { id: u.id, anonymous: !!u.is_anonymous, email: u.email || null, role: null, name: null };
    if (!cur.anonymous) {
      await sb.rpc('complete_signup');                                   // crée le profil la 1re fois (sans effet ensuite)
      const p = await sb.from('profiles').select('role,display_name').eq('id', u.id).maybeSingle();
      if (p.data) { cur.role = p.data.role === 'admin' ? 'admin' : 'user'; cur.name = p.data.display_name || null; }
    }
  }
  async function ensureSession() {
    const { data } = await sb.auth.getSession();
    if (!data.session) check(await sb.auth.signInAnonymously(), 'Impossible d’ouvrir une session.');
    await refreshUser();
  }

  const rows = data => (data || []).map(model.fromRow).filter(Boolean);

  return {
    name: 'supabase',
    async init() {
      sb = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
      });
      await ensureSession();
    },
    user() { return { ...cur }; },
    onAuthChange(f) {
      sb.auth.onAuthStateChange((event) => { setTimeout(async () => { if (event !== 'TOKEN_REFRESHED') await refreshUser(); f(event); }, 0); });
    },

    async listReports() {
      const r = await sb.from('reports').select(COLS).order('created_at', { ascending: false }).limit(1000);
      return rows(check(r, 'Impossible de charger les signalements.'));
    },
    async myReportIds() { const r = check(await sb.from('report_owners').select('report_id')); return new Set(r.map(x => x.report_id).filter(utils.isUuid)); },
    async myVotes() { const r = check(await sb.from('report_votes').select('report_id,value')); return new Map(r.filter(x => utils.isUuid(x.report_id)).map(x => [x.report_id, x.value === -1 ? -1 : 1])); },
    async myFlags() { const r = check(await sb.from('report_flags').select('report_id')); return new Set(r.map(x => x.report_id).filter(utils.isUuid)); },

    async createReport(d) {
      const r = await sb.from('reports').insert({ title: d.title, category: d.category, severity: d.severity, place: d.place, description: d.description, lat: d.lat, lng: d.lng }).select(COLS).single();
      return model.fromRow(check(r, 'Impossible d’enregistrer le signalement.'));
    },
    async updateReport(id, patch) {
      const allowed = ['title', 'category', 'severity', 'place', 'description', 'lat', 'lng', 'status', 'hidden'];
      const p = {}; for (const k of allowed) if (k in patch) p[k] = patch[k];
      const r = check(await sb.from('reports').update(p).eq('id', id).select(COLS), 'Impossible de modifier.');
      if (!r.length) throw new Error('Action non autorisée.');
      return model.fromRow(r[0]);
    },
    async deleteReport(id) {
      const r = check(await sb.from('reports').delete().eq('id', id).select('id'), 'Impossible de supprimer.');
      if (!r.length) throw new Error('Action non autorisée.');
    },
    async vote(id, value) {
      if (value === 0) check(await sb.from('report_votes').delete().eq('report_id', id).eq('voter', cur.id));
      else check(await sb.from('report_votes').upsert({ report_id: id, voter: cur.id, value: value > 0 ? 1 : -1 }, { onConflict: 'report_id,voter' }), 'Impossible d’enregistrer ton avis.');
      return model.fromRow(check(await sb.from('reports').select(COLS).eq('id', id).single()));
    },
    async flag(id) {
      const r = await sb.from('report_flags').insert({ report_id: id, user_id: cur.id });
      if (r.error && r.error.code !== '23505') throw fail(r.error, 'Impossible de signaler.');
      const g = await sb.from('reports').select(COLS).eq('id', id).maybeSingle();
      return g.data ? model.fromRow(g.data) : null;
    },
    async nearby(lat, lng, radius) {
      const r = check(await sb.rpc('nearby_reports', { p_lat: lat, p_lng: lng, p_radius: radius }));
      return r.map(x => ({ id: x.id, title: String(x.title).slice(0, 80), category: x.category, severity: Number(x.severity), place: String(x.place).slice(0, 80), up: Number(x.up_count) || 0, down: Number(x.down_count) || 0, distance: Number(x.distance_m) || 0 }))
        .filter(x => utils.isUuid(x.id) && Pith.cats[x.category] && Pith.severities[x.severity]);
    },

    async signUp({ email, password, displayName }) {
      const meta = { display_name: displayName || '', accepted_terms: 'true', terms_version: config.TERMS_VERSION };
      if (cur.anonymous && cur.id) {                                      // on garde la session : ses signalements suivent
        check(await sb.auth.updateUser({ email, password, data: meta }), 'Création du compte impossible.');
      } else {
        check(await sb.auth.signUp({ email, password, options: { data: meta, emailRedirectTo: location.origin + location.pathname } }), 'Création du compte impossible.');
      }
      return { needsConfirmation: true };
    },
    async signIn({ email, password }) { check(await sb.auth.signInWithPassword({ email, password })); await refreshUser(); },
    async signOut() { await sb.auth.signOut(); await ensureSession(); },
    async resetPassword(email) { check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }), 'Envoi impossible.'); },
    async updatePassword(pw) { check(await sb.auth.updateUser({ password: pw }), 'Changement impossible.'); },
    async exportData() { return check(await sb.rpc('export_my_data'), 'Export impossible.'); },
    async deleteAccount(withReports) {
      check(await sb.rpc('delete_my_account', { delete_reports: !!withReports }), 'Suppression impossible.');
      await sb.auth.signOut({ scope: 'local' }); await ensureSession();
    },
    async adminListUsers() { return check(await sb.rpc('admin_list_users'), 'Liste indisponible.'); },
    async adminSetRole(id, role) { check(await sb.rpc('admin_set_role', { target: id, new_role: role }), 'Changement impossible.'); },
    async adminDeleteUser(id, withReports) { check(await sb.rpc('admin_delete_user', { target: id, delete_reports: !!withReports }), 'Suppression impossible.'); }
  };
})();
