'use strict';
/* Appliqué dès le chargement (avant l'affichage) pour éviter un flash clair : lit le choix « Apparence » s'il existe.
   Sans choix, c'est le réglage du système (navigateur / téléphone) qui décide, via la feuille de style. */
(function () {
  /* Protection contre le « détournement de clic » : si un autre site affiche celui-ci dans un cadre, il reste invisible.
     (L'en-tête frame-ancestors fait mieux, mais GitHub Pages ne permet pas d'envoyer d'en-têtes : voir _headers.) */
  if (window.top !== window.self) { document.documentElement.style.display = 'none'; try { window.top.location.href = window.self.location.href; } catch (e) { /* refusé par le navigateur : la page reste cachée */ } }
  try {
    var t = localStorage.getItem('pith_theme');
    if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* stockage indisponible : on reste en automatique */ }
})();
