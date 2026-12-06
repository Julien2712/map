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

  /* Types de dégradations (clés fixes : elles sont aussi vérifiées côté base de données) */
  cats: {
    voirie:    { label: 'Voirie & trottoirs' },
    eclairage: { label: 'Éclairage public' },
    proprete:  { label: 'Propreté & déchets' },
    mobilier:  { label: 'Mobilier urbain' },
    nature:    { label: 'Espaces verts' },
    autre:     { label: 'Autre' }
  },

  /* Gravité : 1 à 3 */
  severities: {
    1: { label: 'Mineur',    hint: 'Gêne légère' },
    2: { label: 'Gênant',    hint: 'Difficile à utiliser' },
    3: { label: 'Dangereux', hint: 'Risque d’accident' }
  }
};
