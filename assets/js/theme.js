'use strict';
/* Appliqué dès le chargement (avant l'affichage) pour éviter un flash clair : lit le choix « Apparence » s'il existe.
   Sans choix, c'est le réglage du système (navigateur / téléphone) qui décide, via la feuille de style. */
(function () {
  try {
    var t = localStorage.getItem('pith_theme');
    if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* stockage indisponible : on reste en automatique */ }
})();
