'use strict';
/* Événements d'exemple (dates relatives à aujourd'hui). À supprimer une fois la vraie base branchée. */
Pith.seed = () => {
  const d = Pith.utils.addDays, ex = ' (exemple à remplacer)';
  return [
    { title: 'Marché de Noël', cat: 'fete', date: d(2), time: '10:00', place: 'Place du Martroi', desc: 'Chalets, vin chaud et animations pour les enfants.' + ex, lat: 48.1737, lng: 2.2514 },
    { title: 'Marché des producteurs', cat: 'marche', date: d(3), time: '08:00', place: 'Centre-ville', desc: 'Fruits, légumes et produits locaux.' + ex, lat: 48.1731, lng: 2.2503 },
    { title: 'Concert de chorale', cat: 'culture', date: d(6), time: '20:30', place: 'Église Saint-Salomon', desc: 'Répertoire de fin d’année, entrée libre.' + ex, lat: 48.1727, lng: 2.2519 },
    { title: 'Balade nature', cat: 'nature', date: d(9), time: '14:00', place: 'Sortie de la ville', desc: 'Environ 6 km, chaussures de marche conseillées.' + ex, lat: 48.1788, lng: 2.2631 },
    { title: 'Tournoi de badminton', cat: 'sport', date: d(12), time: '13:30', place: 'Gymnase', desc: 'Ouvert à tous les niveaux, inscriptions sur place.' + ex, lat: 48.1693, lng: 2.2478 }
  ];
};
