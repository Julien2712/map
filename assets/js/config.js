'use strict';
/* Configuration générale du site. Namespace global unique : window.Pith */
window.Pith = {
  config: {
    CENTER: [48.1736, 2.2513],                                   // centre-ville de Pithiviers
    BOUNDS: L.latLngBounds([48.10, 2.13], [48.25, 2.38]),
    DUP_RADIUS_M: 35,                                            // rayon de détection des doublons
    TERMS_VERSION: '2026-12',                                    // version des CGU / de la politique de confidentialité

    /* Supabase : l'URL et la clé « publishable » sont publiques par conception, la sécurité repose sur
       les règles RLS de la base (voir supabase/migrations). Ne JAMAIS mettre de clé « service_role » ici.
       Laisse vide pour utiliser le mode local de développement (données dans le navigateur). */
    SUPABASE_URL: 'https://ipimmvqrzcrenptanoks.supabase.co',
    SUPABASE_KEY: 'sb_publishable_01TBDg8DT8IzBTq8onuA4w_2-CSPFW7',

    /* Cloudflare Turnstile (anti-robot) : clé de SITE, publique. Laisse vide pour désactiver. */
    TURNSTILE_SITEKEY: ''
  },

  /* Onglets. Les clés (onglets et types) sont fixes : elles sont aussi vérifiées par la base de données.
     « team » : seuls l'administrateur et les personnes qu'il invite y ont accès (contrôlé par la base, pas par le site). */
  domains: {
    voirie: {
      label: 'Voirie', long: 'Voirie', one: 'signalement', many: 'signalements',
      add: 'Signaler un problème', titleLabel: 'Qu’est-ce qui est dégradé ?', titleHint: 'Trottoir cassé, lampadaire éteint…',
      sevLabel: 'Gravité', up: 'Toujours dégradé', down: 'Réparé ou faux', done: 'Réparé', doneAct: 'Marquer réparé',
      cats: {
        voirie:    { label: 'Voirie & trottoirs' },
        eclairage: { label: 'Éclairage public' },
        proprete:  { label: 'Propreté & déchets' },
        mobilier:  { label: 'Mobilier urbain' },
        nature:    { label: 'Espaces verts' },
        autre:     { label: 'Autre' }
      }
    },
    muni: {
      label: 'Bât. municipaux', long: 'Bâtiments municipaux', one: 'bâtiment', many: 'bâtiments',
      add: 'Ajouter un bâtiment', titleLabel: 'Quel bâtiment, ou quel problème ?', titleHint: 'École, gymnase, salle des fêtes…',
      sevLabel: 'Importance', up: 'Toujours d’actualité', down: 'Réglé ou faux', done: 'Réglé', doneAct: 'Marquer réglé',
      cats: {
        scolaire:      { label: 'Scolaire, crèche' },
        sport:         { label: 'Sport' },
        culture:       { label: 'Culture' },
        administratif: { label: 'Administratif' },
        social:        { label: 'Social & santé' },
        autre:         { label: 'Autre' }
      }
    },
    prive: {
      label: 'Bât. privés', long: 'Bâtiments privés', one: 'bâtiment', many: 'bâtiments',
      add: 'Ajouter un bâtiment', titleLabel: 'Quel bâtiment, ou quel problème ?', titleHint: 'Façade dégradée, immeuble vacant…',
      sevLabel: 'Importance', up: 'Toujours d’actualité', down: 'Réglé ou faux', done: 'Réglé', doneAct: 'Marquer réglé',
      cats: {
        logement:  { label: 'Logement' },
        commerce:  { label: 'Commerce' },
        bureaux:   { label: 'Bureaux' },
        industrie: { label: 'Industrie, artisan' },
        vacant:    { label: 'Vacant, abandonné' },
        autre:     { label: 'Autre' }
      }
    },
    projet_muni: {
      label: 'Municipaux', long: 'Projets municipaux', one: 'projet', many: 'projets', team: true,
      add: 'Ajouter un projet', titleLabel: 'Nom du projet', titleHint: 'Réaménagement de la place…',
      sevLabel: 'Priorité', done: 'Terminé', doneAct: 'Marquer terminé'
    },
    projet_prive: {
      label: 'Privés', long: 'Projets privés', one: 'projet', many: 'projets', team: true,
      add: 'Ajouter un projet', titleLabel: 'Nom du projet', titleHint: 'Construction de 12 logements…',
      sevLabel: 'Priorité', done: 'Terminé', doneAct: 'Marquer terminé'
    }
  },
  /* Ce que montre chaque bouton d'onglet */
  tabs: {
    voirie:  { label: 'Voirie', domains: ['voirie'] },
    muni:    { label: 'Bâtiments municipaux', short: 'Bât. municipaux', domains: ['muni'] },
    prive:   { label: 'Bâtiments privés', short: 'Bât. privés', domains: ['prive'] },
    projets: { label: 'Projets', domains: ['projet_muni', 'projet_prive'], team: true }
  },

  /* Importance : 1 à 3 */
  severities: {
    1: { label: 'Mineur',    hint: 'Gêne légère' },
    2: { label: 'Gênant',    hint: 'Difficile à utiliser' },
    3: { label: 'Dangereux', hint: 'Risque d’accident' }
  },
  severitiesBuild: {
    1: { label: 'Faible',  hint: 'Peut attendre' },
    2: { label: 'Moyenne', hint: 'À prévoir' },
    3: { label: 'Urgente', hint: 'À traiter en premier' }
  }
};
(() => {
  const P = Pith, projects = {
    amenagement:  { label: 'Aménagement' },
    construction: { label: 'Construction' },
    renovation:   { label: 'Rénovation' },
    reseaux:      { label: 'Voirie & réseaux' },
    etude:        { label: 'Étude' },
    autre:        { label: 'Autre' }
  };
  P.domains.projet_muni.cats = P.domains.projet_prive.cats = projects;

  /* Critères des fiches. type : select, text, area (texte long), m2, eur, date. */
  const YN = ['Oui', 'Non', 'À vérifier'], STATE = ['Très bon', 'Bon', 'Moyen', 'Mauvais', 'Très mauvais'];
  const parcelle = { k: 'parcelle', label: 'Parcelles cadastrales', type: 'text', hint: 'AN 135, AN 136', max: 400, cadastre: true };
  const zone = { k: 'zone_plu', label: 'Zone du PLU', type: 'text', hint: 'UFa' };
  P.criteria = {
    muni: [
      { title: 'Administratif', fields: [
        { k: 'erp', label: 'Classement ERP : type', type: 'select', options: ['Non classé ERP', 'L · Salle de réunion, spectacle', 'M · Magasin', 'N · Restaurant, débit de boissons', 'O · Hôtel, hébergement', 'P · Salle de danse, de jeux', 'R · Enseignement, crèche', 'S · Bibliothèque, archives', 'T · Salle d’exposition', 'U · Soins', 'V · Lieu de culte', 'W · Administration, bureaux', 'X · Sport couvert', 'Y · Musée', 'J · Accueil de personnes âgées ou handicapées', 'PA · Plein air', 'Autre', 'À vérifier'] },
        { k: 'erp_cat', label: 'Classement ERP : catégorie', type: 'select', options: ['1re catégorie (plus de 1 500 personnes)', '2e catégorie (701 à 1 500)', '3e catégorie (301 à 700)', '4e catégorie (300 et moins)', '5e catégorie (petits établissements)', 'Sans objet'] },
        { k: 'usage', label: 'Utilisation, occupation', type: 'text', hint: 'École, 6 classes, associations le soir' },
        { k: 'convention', label: 'Convention d’occupation', type: 'select', options: YN },
        { k: 'convention_detail', label: 'Détail de la convention', type: 'text', hint: 'Avec qui, jusqu’à quand' },
        parcelle,
        zone,
        { k: 'surf_parcelle', label: 'Surface des parcelles', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface de plancher', type: 'm2' },
        { k: 'contrats', label: 'Contrats d’entretien des équipements', type: 'area', hint: 'Chaudière, ascenseur, alarme incendie… et leur échéance' }
      ] },
      { title: 'Technique', fields: [
        { k: 'chauffage', label: 'Type de chauffage', type: 'select', options: ['Gaz', 'Fioul', 'Électrique', 'Pompe à chaleur', 'Réseau de chaleur', 'Bois, granulés', 'Aucun', 'Autre', 'À vérifier'] },
        { k: 'isolation', label: 'Niveau d’isolation', type: 'select', options: ['Bon', 'Moyen', 'Faible', 'Aucune isolation', 'À vérifier'] },
        { k: 'clim', label: 'Climatisation', type: 'select', options: ['Oui', 'En partie', 'Non', 'À vérifier'] },
        { k: 'etat', label: 'État global du bâtiment', type: 'select', options: STATE },
        { k: 'problemes', label: 'Problèmes connus', type: 'area' },
        { k: 'travaux', label: 'Préconisation de travaux', type: 'area' }
      ] }
    ],
    prive: [
      { title: 'Le bâtiment', fields: [
        { k: 'usage', label: 'Utilisation, occupation', type: 'text' },
        { k: 'etat', label: 'État global du bâtiment', type: 'select', options: STATE },
        parcelle,
        zone,
        { k: 'surf_parcelle', label: 'Surface des parcelles', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface de plancher', type: 'm2' },
        { k: 'problemes', label: 'Problèmes connus', type: 'area' },
        { k: 'suites', label: 'Suites données', type: 'area', hint: 'Courrier, visite, procédure en cours' }
      ] }
    ],
    projet_muni: [
      { title: 'Le projet', fields: [
        { k: 'porteur', label: 'Porteur du projet', type: 'text', hint: 'Service, élu, maître d’œuvre' },
        { k: 'etape', label: 'Étape', type: 'select', options: ['Idée', 'Étude', 'Autorisations', 'Appel d’offres', 'Travaux', 'Terminé', 'Suspendu'] },
        { k: 'budget', label: 'Budget estimé', type: 'eur' },
        { k: 'financement', label: 'Financement, subventions', type: 'text' },
        { k: 'debut', label: 'Début prévu', type: 'date' },
        { k: 'fin', label: 'Fin prévue', type: 'date' },
        parcelle,
        zone,
        { k: 'surf_parcelle', label: 'Surface du terrain', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface de plancher', type: 'm2' },
        { k: 'notes', label: 'Points à suivre', type: 'area' }
      ] }
    ],
    projet_prive: [
      { title: 'Le projet', fields: [
        { k: 'porteur', label: 'Porteur du projet', type: 'text', hint: 'Promoteur, entreprise, particulier' },
        { k: 'etape', label: 'Étape', type: 'select', options: ['Premier contact', 'Étude', 'Permis déposé', 'Permis accordé', 'Travaux', 'Terminé', 'Refusé', 'Suspendu'] },
        { k: 'permis', label: 'N° d’autorisation d’urbanisme', type: 'text', hint: 'PC 045 252…' },
        { k: 'debut', label: 'Début prévu', type: 'date' },
        { k: 'fin', label: 'Fin prévue', type: 'date' },
        parcelle,
        zone,
        { k: 'surf_parcelle', label: 'Surface du terrain', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface de plancher', type: 'm2' },
        { k: 'notes', label: 'Points à suivre', type: 'area' }
      ] }
    ]
  };
  /* Couleur d'un type : les six couleurs du site, dans l'ordre des types de l'onglet */
  const TONES = ['voirie', 'eclairage', 'proprete', 'mobilier', 'nature', 'autre'];
  P.tone = (domain, cat) => TONES[Object.keys(P.domains[domain].cats).indexOf(cat)] || 'autre';
  P.catOf = r => P.domains[r.domain].cats[r.category];
  P.sevOf = (domain, n) => (domain === 'voirie' ? P.severities : P.severitiesBuild)[n];
})();
