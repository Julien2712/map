'use strict';
/* Configuration générale du site. Namespace global unique : window.Pith */
window.Pith = {
  config: {
    NAME: 'Pithiviers d’un coup d’œil',
    CENTER: [48.1736, 2.2513],                                   // centre-ville de Pithiviers
    BOUNDS: L.latLngBounds([48.10, 2.13], [48.25, 2.38]),
    DUP_RADIUS_M: 35,                                            // rayon de détection des doublons
    TERMS_VERSION: '2027-01',                                    // version des CGU / de la politique de confidentialité

    /* Supabase : l'URL et la clé « publishable » sont publiques par conception, la sécurité repose sur
       les règles RLS de la base (voir supabase/migrations). Ne JAMAIS mettre de clé « service_role » ici.
       Laisse vide pour utiliser le mode local de développement (données dans le navigateur). */
    SUPABASE_URL: 'https://ipimmvqrzcrenptanoks.supabase.co',
    SUPABASE_KEY: 'sb_publishable_01TBDg8DT8IzBTq8onuA4w_2-CSPFW7',

    /* Cloudflare Turnstile (anti-robot) : clé de SITE, publique. Laisse vide pour désactiver. */
    TURNSTILE_SITEKEY: ''
  },

  /* Rubriques. Les clés (rubriques et types) sont fixes : elles sont aussi vérifiées par la base de données.
     right : clé du droit d'accès (voir la table « members ») ; votes : pouces « toujours dégradé » ; noStatus : pas de suivi ouvert / en cours / réglé. */
  domains: {
    voirie: {
      right: 'voirie', votes: true, icon: 'goutte',
      label: 'Voirie', long: 'Voirie et propreté', one: 'signalement', many: 'signalements',
      add: 'Signaler un problème', titleLabel: 'Sujet du signalement', titleHint: 'Trottoir cassé, lampadaire éteint…',
      descHint: 'Depuis quand ? Qu’est-ce qui est dangereux ?', catLabel: 'Type de problème', place: 'le problème',
      sevLabel: 'Gravité', up: 'Toujours dégradé', down: 'Réparé ou faux', done: 'Réparé', doneAct: 'Marquer réparé',
      cats: {
        voirie:    { label: 'Voirie & trottoirs' },
        eclairage: { label: 'Éclairage public' },
        proprete:  { label: 'Propreté & déchets' },
        mobilier:  { label: 'Mobilier urbain' },
        nature:    { label: 'Espaces verts' },
        securite:  { label: 'Sécurité', tone: 'violet' },
        autre:     { label: 'Autre' }
      }
    },
    muni: {
      right: 'muni', votes: true, icon: 'batiment',
      label: 'Bât. municipaux', long: 'Bâtiments municipaux', one: 'bâtiment', many: 'bâtiments',
      add: 'Ajouter un bâtiment', titleLabel: 'Quel bâtiment, ou quel problème ?', titleHint: 'École, gymnase, salle des fêtes…',
      descHint: 'Ce qu’il faut savoir sur ce bâtiment', catLabel: 'Type de bâtiment', place: 'le bâtiment',
      sevLabel: 'Importance', up: 'Toujours d’actualité', down: 'Réglé ou faux', done: 'Réglé', doneAct: 'Marquer réglé',
      cats: {
        scolaire:      { label: 'Scolaire, crèche', icon: 'ecole' },
        sport:         { label: 'Sport' },
        culture:       { label: 'Culture' },
        administratif: { label: 'Administratif' },
        social:        { label: 'Social & santé' },
        autre:         { label: 'Autre' }
      }
    },
    prive: {
      right: 'prive', votes: true, icon: 'maison',
      label: 'Bât. privés', long: 'Bâtiments privés', one: 'bâtiment', many: 'bâtiments',
      add: 'Signaler un bâtiment', titleLabel: 'Quel bâtiment, et quel problème ?', titleHint: 'Travaux sans autorisation, toiture qui menace…',
      descHint: 'Ce qui a été constaté, et depuis quand', catLabel: 'Type de problème', place: 'le bâtiment',
      sevLabel: 'Importance', up: 'Toujours d’actualité', down: 'Réglé ou faux', done: 'Réglé', doneAct: 'Marquer réglé',
      cats: {
        urbanisme:     { label: 'Urbanisme' },
        peril:         { label: 'Péril, sécurité', icon: 'attention' },
        salubrite:     { label: 'Salubrité, logement' },
        environnement: { label: 'Environnement' },
        abandon:       { label: 'Abandon' },
        autre:         { label: 'Autre' }
      }
    },
    verrue: {
      right: 'verrue', icon: 'ruine',
      label: 'Verrues', long: 'Verrues urbaines et industrielles', one: 'site', many: 'sites',
      add: 'Ajouter un site', titleLabel: 'Quel bâtiment ou terrain ?', titleHint: 'Ancienne quincaillerie, friche de la gare…',
      descHint: 'Depuis quand le site est à l’abandon, ce qu’on y voit', catLabel: 'Type de verrue', place: 'le site',
      sevLabel: 'Importance', done: 'Traité', doneAct: 'Marquer traité',
      cats: {
        urbaine:      { label: 'Verrue urbaine', icon: 'ruine', tone: 'mobilier' },
        industrielle: { label: 'Verrue industrielle', icon: 'usine', tone: 'autre' }
      }
    },
    local: {
      right: 'local', noStatus: true, icon: 'commerce',
      label: 'Locaux', long: 'Locaux commerciaux', one: 'local', many: 'locaux',
      add: 'Ajouter un local', titleLabel: 'Quel local ?', titleHint: 'Boulangerie du Martroi, ancien magasin de chaussures…',
      descHint: 'Ce qu’il faut savoir sur ce local', catLabel: 'Occupation actuelle', place: 'le local',
      sevLabel: 'Importance', done: 'Clos', doneAct: 'Clore',
      cats: {
        occupe:  { label: 'Occupé', tone: 'nature' },
        vacant:  { label: 'Vacant', tone: 'voirie' },
        depart:  { label: 'Départ annoncé', tone: 'eclairage' },
        travaux: { label: 'En travaux', tone: 'proprete' },
        inconnu: { label: 'À vérifier', tone: 'autre' }
      }
    },
    projet_muni:   { label: 'Municipal', long: 'Projet municipal', titleHint: 'Réaménagement de la place…' },
    projet_ccdp:   { label: 'CCDP',      long: 'Projet CCDP',      titleHint: 'Zone d’activités, piscine…' },
    projet_cdg45:  { label: 'CDG45',     long: 'Projet CDG45',     titleHint: 'Nom du projet' },
    projet_region: { label: 'Région',    long: 'Projet de la Région', titleHint: 'Lycée, gare routière…' },
    projet_etat:   { label: 'État',      long: 'Projet de l’État', titleHint: 'Nom du projet' },
    projet_prive:  { label: 'Privé',     long: 'Projet privé',     titleHint: 'Construction de 12 logements…' },
    orient: {
      right: 'orient', sketch: true, icon: 'drapeau',
      label: 'Orientations', long: 'Grandes orientations', one: 'orientation', many: 'orientations',
      add: 'Ajouter une orientation', titleLabel: 'Nom de l’orientation', titleHint: 'Voie verte de la gare au centre…',
      descHint: 'L’idée générale, l’objectif', catLabel: 'Thème', place: 'l’orientation',
      sevLabel: 'Priorité', done: 'Réalisé', doneAct: 'Marquer réalisé',
      cats: {
        douces:  { label: 'Circulations douces', icon: 'velo', tone: 'proprete' },
        coulee:  { label: 'Coulées vertes', icon: 'arbre', tone: 'nature' },
        chaleur: { label: 'Réseau de chaleur', icon: 'chaleur', tone: 'voirie' },
        telecom: { label: 'Communications', icon: 'antenne', tone: 'mobilier' },
        reseaux: { label: 'Autres réseaux', icon: 'eau', tone: 'eclairage' },
        autre:   { label: 'Autre', tone: 'autre' }
      }
    }
  },
  /* Boutons d'onglets, dans l'ordre. « right » : droit demandé (l'accueil montre tous les onglets auxquels on a accès). tone : couleur sur l'accueil. */
  tabs: {
    accueil: { label: 'Accueil', domains: [] },
    voirie:  { label: 'Signalement voirie et propreté', short: 'Voirie et propreté', right: 'voirie', tone: 'voirie', domains: ['voirie'] },
    muni:    { label: 'Bâtiments municipaux', short: 'Bât. municipaux', right: 'muni', tone: 'proprete', domains: ['muni'] },
    prive:   { label: 'Bâtiments privés', short: 'Bât. privés', right: 'prive', tone: 'mobilier', domains: ['prive'] },
    verrue:  { label: 'Verrues', right: 'verrue', tone: 'autre', domains: ['verrue'] },
    local:   { label: 'Locaux commerciaux', short: 'Locaux', right: 'local', tone: 'eclairage', domains: ['local'] },
    projets: { label: 'Projets', right: 'projet', tone: 'nature', domains: ['projet_muni', 'projet_ccdp', 'projet_cdg45', 'projet_region', 'projet_etat', 'projet_prive'] },
    orient:  { label: 'Grandes orientations', short: 'Orientations', right: 'orient', tone: 'violet', domains: ['orient'] }
  },

  /* Repères au choix. Les dessins sont des tracés SVG dans un carré de 20 × 20. « goutte » est le repère classique. */
  icons: {
    goutte:    { label: 'Goutte' },
    pelle:     { label: 'Pelle', d: '<path d="M15.500 2.500l2 2M16.500 3.500l-6.500 6.500M7.500 7.500l5 5-2.500 4c-.800 1.200-3.500 1.500-5.500.800-.700-2-.400-4.700.800-5.500z"/>' },
    pont:      { label: 'Pont', d: '<path d="M1.500 7.500h17M3.500 7.500v8M16.500 7.500v8M3.500 15.500c0-8 13-8 13 0M10 7.500v2M6.500 7.500v2.500M13.500 7.500v2.500"/>' },
    cone:      { label: 'Chantier', d: '<path d="M10 2.500l4.500 13h-9zM3 15.500h14M7.800 9h4.400M6.800 12h6.400"/>' },
    attention: { label: 'Attention', d: '<path d="M10 3l7.500 13.500h-15zM10 8v4M10 14.200v.1"/>' },
    nidpoule:  { label: 'Nid-de-poule', d: '<path d="M1.500 7h4.200l1 3.200 2.300.600 1.300 2.200 2-1.700 1.700-.300.800-4h3.700M1.500 16.500h17M4 11.500l-1 2M16 10.500l1 2.500M10.300 2.500v3M8.800 4.200l1.500 1.500 1.500-1.500"/>' },
    route:     { label: 'Route', d: '<path d="M7 3L3.500 17M13 3l3.500 14M10 3.500v2.500M10 9v2.500M10 14.500v2.500"/>' },
    soutenement: { label: 'Mur de soutènement', d: '<path d="M7 3h5l2.500 14H7zM7 7.700h5.800M7 12.300h6.600M10.200 7.700v4.600M1.500 4.500H7M14.500 17h4M4 8v.1M2.500 11.500v.1M4.500 15v.1"/>' },
    velo:      { label: 'Vélo', d: '<circle cx="5" cy="13" r="3"/><circle cx="15" cy="13" r="3"/><path d="M5 13l3-6h4.500M8 7l3.500 6H5M15 13l-3-8h2"/>' },
    autopartage: { label: 'Autopartage', d: '<path d="M4.200 15.500H2V12l2.500-.700L6.300 8h6l2.700 3.300 3 .700v3.500h-1.700M8 15.500h4.500M4.500 11.300H15M9.300 8v3.300M4.500 4h11M6.300 2.200L4.500 4l1.800 1.800M13.700 2.200L15.500 4l-1.800 1.800"/><circle cx="6.100" cy="15.500" r="1.800"/><circle cx="14.400" cy="15.500" r="1.800"/>' },
    pieton:    { label: 'Piéton', d: '<circle cx="10.500" cy="3.500" r="1.500"/><path d="M10.500 6.500L9 12l-2.500 5M9 12l3.500 1.500.500 3.500M10.500 6.500l3.500 3M10.500 6.500L6.500 9"/>' },
    arbre:     { label: 'Arbre', d: '<path d="M10 17.500v-6M10 13l2.500-2M10 2.500c3 0 5 2.200 5 4.700s-2 4.300-5 4.300-5-1.800-5-4.300 2-4.700 5-4.700z"/>' },
    lampe:     { label: 'Éclairage', d: '<path d="M6 17.500v-13a2 2 0 012-2h4.500M4 17.500h4M10.500 5.500h6l-1.500-3h-3zM13.500 8v1.500"/>' },
    borne:     { label: 'Borne électrique', d: '<path d="M3.500 17.500v-13a2 2 0 012-2h4a2 2 0 012 2v13M2 17.500h11M8.200 5.500L6 9.700h3l-2.200 4.200M11.500 10h1a1.300 1.300 0 011.300 1.300v2.500a1.600 1.600 0 003.200 0V8M15.200 8h3.300M15.800 8V5.800M17.900 8V5.800"/>' },
    poubelle:  { label: 'Déchets', d: '<path d="M3.500 5.500h13M8 5.500V3.500h4v2M5 5.500l1 12h8l1-12M8.500 8.500v6M11.500 8.500v6"/>' },
    batiment:  { label: 'Bâtiment', d: '<path d="M4 17.500v-15h12v15M2.500 17.500h15M7.500 6v.1M12.500 6v.1M7.500 9.500v.1M12.500 9.500v.1M8.500 17.500v-4h3v4"/>' },
    maison:    { label: 'Maison', d: '<path d="M2.500 9.500L10 3l7.500 6.500M4.500 8v9.500h11V8M8.500 17.500v-5h3v5"/>' },
    ecole:     { label: 'École', d: '<path d="M10 3.500l8 4-8 4-8-4zM5.500 9.500v4c2.500 2 6.500 2 9 0v-4M18 7.500v5"/>' },
    usine:     { label: 'Usine', d: '<path d="M2.500 17.500v-8l4.500 3v-3l4.500 3v-9.500h4l1 14.500zM6 15h.1M9.500 15h.1M13 15h.1"/>' },
    ruine:     { label: 'Ruine', d: '<path d="M3.500 17.500V7l3-2.500 2 3 2-4 2.500 5.500 3.500-1.500v10M2 17.500h16M7 11.500h2.500v3H7zM12.500 13.500l2 1.500"/>' },
    commerce:  { label: 'Commerce', d: '<path d="M3 7.500l1.500-4.500h11L17 7.500M3 7.500c0 2.700 3.500 2.700 3.500 0 0 2.700 3.500 2.700 3.500 0 0 2.700 3.500 2.700 3.500 0 0 2.700 3.500 2.700 3.500 0M4.500 10v7.500h11V10M8.500 17.500v-4h3v4"/>' },
    chaleur:   { label: 'Chaleur', d: '<path d="M10 2.500c.500 3 4.500 4.500 4.500 9a4.500 4.500 0 01-9 0c0-2 1-3 1.800-4 .300 1.300 1 2 1.700 2 .500-2-.300-4.500 1-7z"/>' },
    antenne:   { label: 'Antenne', d: '<path d="M10 9.500L6.500 17.500M10 9.500l3.500 8M8 14h4M6.500 11a5 5 0 010-7M13.500 11a5 5 0 000-7M4 13a8.500 8.500 0 010-11M16 13a8.500 8.500 0 000-11"/><circle cx="10" cy="7.500" r="1.300"/>' },
    eau:       { label: 'Eau', d: '<path d="M1.500 7c2-2 3.700-2 5.700 0s3.700 2 5.600 0 3.700-2 5.700 0M1.500 13c2-2 3.700-2 5.700 0s3.700 2 5.600 0 3.700-2 5.700 0"/>' },
    fontaine:  { label: 'Fontaine', d: '<path d="M2.500 11.500h15c0 2.500-2 4-4.500 4H7c-2.500 0-4.500-1.500-4.500-4zM8 15.500l-.700 2.500h5.400l-.700-2.500M10 11.500V5M10 5C9 2.300 5.700 2.500 5.500 6v2.500M10 5c1-2.700 4.300-2.500 4.500 1v2.500"/>' },
    parking:   { label: 'Parking', d: '<path d="M7 16.500v-13h4a4 4 0 010 8H7"/>' },
    drapeau:   { label: 'Drapeau', d: '<path d="M5 17.500v-15M5 3.500c4-2 6 2 10.500 0v7.500c-4.500 2-6.500-2-10.500 0"/>' },
    etoile:    { label: 'Étoile', d: '<path d="M10 2.500l2.300 4.900 5.200.700-3.800 3.700.9 5.300-4.600-2.600-4.600 2.600.9-5.300L2.500 8.100l5.200-.700z"/>' }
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
  P.PROJECTS = P.tabs.projets.domains; P.tabs.accueil.domains = Object.keys(P.domains);
  for (const k of P.PROJECTS) Object.assign(P.domains[k], { right: 'projet', icon: 'cone', one: 'projet', many: 'projets', add: 'Ajouter un projet', titleLabel: 'Nom du projet', descHint: 'En quoi consiste le projet ?',
    catLabel: 'Nature du projet', place: 'le projet', sevLabel: 'Priorité', done: 'Terminé', doneAct: 'Marquer terminé', cats: projects });

  /* Critères des fiches. type : select, multi (plusieurs choix), text, area (texte long), m2, eur, date.
     Groupe « secret » (clés en « p_ ») : infos sensibles, rangées à part et visibles seulement des personnes autorisées (contrôlé par la base). */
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
        { k: 'type_bat', label: 'Type de bâtiment', type: 'select', options: ['Logement', 'Commerce', 'Bureaux', 'Industrie, artisan', 'Mixte', 'Autre'] },
        { k: 'usage', label: 'Utilisation, occupation', type: 'text' },
        { k: 'etat', label: 'État global du bâtiment', type: 'select', options: STATE },
        parcelle,
        zone,
        { k: 'surf_parcelle', label: 'Surface des parcelles', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface de plancher', type: 'm2' },
        { k: 'problemes', label: 'Problèmes constatés', type: 'area' }
      ] },
      { title: 'Propriétaire et procédures', secret: true, fields: [
        { k: 'p_proprietaire', label: 'Propriétaire', type: 'text' },
        { k: 'p_locataire', label: 'Locataire ou occupant', type: 'text' },
        { k: 'p_proc', label: 'Procédure', type: 'select', options: ['Aucune', 'À engager', 'En cours', 'Terminée', 'À vérifier'] },
        { k: 'p_proc_date', label: 'Date de l’arrêté ou du courrier', type: 'date' },
        { k: 'p_procs', label: 'De quoi s’agit-il ?', type: 'multi', options: ['Arrêté de péril', 'Arrêté de mise en sécurité', 'Refus d’un permis de louer', 'Insalubrité', 'Atteinte au code de l’urbanisme', 'Atteinte au code de l’environnement', 'Règlement sanitaire', 'Autre'] },
        { k: 'p_abandon', label: 'État d’abandon manifeste', type: 'select', options: ['Non', 'En cours', 'Déclaré', 'À vérifier'] },
        { k: 'p_abandon_date', label: 'Date du procès-verbal d’abandon', type: 'date' },
        { k: 'p_proc_detail', label: 'Suites données', type: 'area', hint: 'Courriers, visites, numéros d’arrêtés, prochaine étape' }
      ] }
    ],
    verrue: [
      { title: 'Le site', fields: [
        { k: 'nature', label: 'Nature', type: 'select', options: ['Bâtiment', 'Terrain', 'Bâtiment et terrain'] },
        parcelle,
        zone,
        { k: 'surf_parcelle', label: 'Surface des parcelles', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface des bâtiments', type: 'm2' },
        { k: 'surf_vente', label: 'Surface de vente', type: 'm2' },
        { k: 'etat', label: 'État général des bâtiments', type: 'select', options: STATE },
        { k: 'etat_terrain', label: 'État général du terrain', type: 'select', options: STATE },
        { k: 'interet', label: 'Intérêt pour la commune', type: 'select', options: ['Fort', 'Moyen', 'Faible', 'Aucun', 'À étudier'] },
        { k: 'interet_detail', label: 'Pourquoi, et pour quel usage', type: 'area' },
        { k: 'notes', label: 'Commentaire libre', type: 'area' }
      ] },
      { title: 'Propriétaire et estimation', secret: true, fields: [
        { k: 'p_proprietaire', label: 'Propriétaire connu', type: 'text' },
        { k: 'p_locataire', label: 'Locataire connu', type: 'text' },
        { k: 'p_estimation', label: 'Estimation du bien', type: 'eur' },
        { k: 'p_estim_par', label: 'Estimation faite par', type: 'select', options: ['France Domaines', 'Agent extérieur', 'Estimation interne', 'À faire'] },
        { k: 'p_estim_date', label: 'Date de l’estimation', type: 'date' },
        { k: 'p_estim_detail', label: 'Précisions sur l’estimation', type: 'area' }
      ] }
    ],
    local: [
      { title: 'Le local', fields: [
        { k: 'activite', label: 'Activité actuelle', type: 'text', hint: 'Boulangerie, coiffeur, banque…' },
        { k: 'enseigne', label: 'Enseigne', type: 'text' },
        { k: 'surf_vente', label: 'Surface de vente', type: 'm2' },
        { k: 'surf_plancher', label: 'Surface totale', type: 'm2' },
        parcelle,
        zone,
        { k: 'contraintes', label: 'Contraintes connues', type: 'area', hint: 'Accès, stationnement, extraction, secteur protégé…' }
      ] },
      { title: 'Si le local est vide', fields: [
        { k: 'vacant_depuis', label: 'Vide depuis le', type: 'date' },
        { k: 'vacant_cause', label: 'Pourquoi ?', type: 'area', hint: 'Loyer trop élevé, travaux, succession, départ en retraite…' }
      ] },
      { title: 'Dossiers administratifs déposés', fields: [
        { k: 'dossiers', label: 'Dossiers', type: 'multi', options: ['Dossier ERP', 'Déclaration préalable', 'Permis de construire', 'Permis d’enseigne', 'Dossier ICPE', 'Autre'] },
        { k: 'dossiers_detail', label: 'Numéros, dates et suites', type: 'area' }
      ] },
      { title: 'Propriétaires et loyer', secret: true, fields: [
        { k: 'p_murs', label: 'Propriétaire des murs', type: 'text' },
        { k: 'p_fonds', label: 'Propriétaire du fonds', type: 'text' },
        { k: 'p_loyer', label: 'Loyer mensuel', type: 'eur' },
        { k: 'p_loyer_type', label: 'Ce loyer est', type: 'select', options: ['Connu', 'Estimé'] }
      ] }
    ],
    orient: [
      { title: 'L’orientation', fields: [
        { k: 'horizon', label: 'Horizon', type: 'select', options: ['Court terme (moins de 2 ans)', 'Moyen terme (2 à 5 ans)', 'Long terme (plus de 5 ans)', 'À définir'] },
        { k: 'etape', label: 'Étape', type: 'select', options: ['Idée', 'Étude', 'Concertation', 'Validé', 'Travaux', 'Réalisé', 'Suspendu'] },
        { k: 'role', label: 'Réseau de chaleur : rôle', type: 'select', options: ['Producteur', 'Consommateur', 'Producteur et consommateur', 'Tracé du réseau'] },
        { k: 'puissance', label: 'Puissance ou consommation', type: 'text', hint: '450 kW, 1 200 MWh par an' },
        { k: 'porteur', label: 'Porteur', type: 'text' },
        { k: 'partenaires', label: 'Partenaires', type: 'text' },
        { k: 'budget', label: 'Budget estimé', type: 'eur' },
        { k: 'notes', label: 'Points à suivre', type: 'area' }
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
  for (const k of P.PROJECTS) if (!P.criteria[k]) P.criteria[k] = P.criteria.projet_muni;
  /* Couleur d'un type : celle indiquée, sinon les six couleurs du site dans l'ordre des types */
  const TONES = ['voirie', 'eclairage', 'proprete', 'mobilier', 'nature', 'autre'];
  P.tone = (domain, cat) => { const c = P.domains[domain].cats; return (c[cat] && c[cat].tone) || TONES[Object.keys(c).indexOf(cat)] || 'autre'; };
  P.catOf = r => P.domains[r.domain].cats[r.category];
  P.tabOf = domain => Object.keys(P.tabs).find(t => t !== 'accueil' && P.tabs[t].domains.includes(domain));
  P.iconOf = r => { const c = P.catOf(r); return P.icons[r.icon] ? r.icon : (c && c.icon) || P.domains[r.domain].icon || 'goutte'; };
  P.sevOf = (domain, n) => (domain === 'voirie' ? P.severities : P.severitiesBuild)[n];
})();
