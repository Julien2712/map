# Pithiviers · Agenda des sorties

Site d'agenda collaboratif pour Pithiviers (45300) : carte OpenStreetMap, événements par catégorie,
proposition d'événements et modération.

## Fonctions

- Ruban des 7 prochains jours (point = il se passe quelque chose), filtres catégorie / gratuit / payant, recherche
- Temps de marche depuis le centre-ville, avec trait pointillé sur la carte
- Pulsation des événements du jour, événements qui se répètent chaque semaine (marchés…)
- Sur mobile, la liste est un tiroir qu'on fait glisser (réduit / moitié / plein)
- « Ajouter à mon agenda » (fichier .ics), lien direct vers un événement, « Surprends-moi », lien vers le site de l'événement

> **État : prototype (façade).** Les données sont stockées dans le navigateur (`localStorage`) et la
> modération n'est pas réellement sécurisée. Voir [docs/ROADMAP.md](docs/ROADMAP.md).

## Lancer

Site statique, aucune installation :

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

La connexion modération demande HTTPS ou localhost. Mot de passe de démo : `pithiviers2026`.

## Arborescence

```
.
├── index.html            Page unique (structure + politique de sécurité CSP)
├── assets/
│   ├── img/              Logo (SVG), favicon et icône d'écran d'accueil
│   ├── css/style.css     Styles (thème papier / vert, responsive)
│   └── js/
│       ├── config.js     Réglages : centre de la carte, limites, catégories
│       ├── utils.js      Fonctions utilitaires (dates, échappement HTML, hash…)
│       ├── seed.js       Événements d'exemple
│       ├── store.js      Couche de données (localStorage → future base)
│       ├── auth.js       Connexion modération (façade)
│       ├── ics.js        Export vers le calendrier (.ics)
│       └── app.js        Carte, liste, fiche, formulaire, modération
└── docs/ROADMAP.md       Prochaines étapes (base de données, vraie sécurité)
```

## Technologies

- [Leaflet](https://leafletjs.com) 1.9.4 + tuiles [OpenStreetMap](https://www.openstreetmap.org/copyright) (gratuit)
- HTML / CSS / JavaScript sans framework ni build

## Sécurité actuelle

- Échappement de tout texte affiché, validation des données (`store.clean`)
- CSP stricte (pas de script/style inline), scripts externes protégés par SRI
- Anti-spam : champ piège, délai minimal, limite d'envois
- Verrouillage après 5 mots de passe faux

⚠️ Le hash du mot de passe est visible dans `config.js` : volontaire pour la démo, pas pour la production.

Données cartographiques © contributeurs OpenStreetMap.
