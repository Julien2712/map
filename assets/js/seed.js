'use strict';
/* Événements d'exemple (dates relatives à aujourd'hui). À supprimer une fois la vraie base branchée. */
Pith.seed = () => {
  const d = Pith.utils.addDays, ex = ' (exemple à remplacer)';
  return [
    { id: 'demo-noel', title: 'Marché de Noël', cat: 'fete', date: d(2), time: '10:00', place: 'Place du Martroi', org: 'Comité des fêtes', link: 'https://www.pithiviers.fr', price: 'free', desc: 'Chalets, vin chaud et animations pour les enfants.' + ex, lat: 48.1737, lng: 2.2514 },
    { id: 'demo-marche', title: 'Marché des producteurs', cat: 'marche', date: d(3), time: '08:00', place: 'Centre-ville', recur: 'weekly', price: 'free', desc: 'Fruits, légumes et produits locaux.' + ex, lat: 48.1731, lng: 2.2503 },
    { id: 'demo-chorale', title: 'Concert de chorale', cat: 'culture', date: d(6), time: '20:30', place: 'Église Saint-Salomon', org: 'Chorale locale', price: 'free', desc: 'Répertoire de fin d’année, entrée libre.' + ex, lat: 48.1727, lng: 2.2519 },
    { id: 'demo-balade', title: 'Balade nature', cat: 'nature', date: d(9), time: '14:00', place: 'Sortie de la ville', desc: 'Environ 6 km, chaussures de marche conseillées.' + ex, lat: 48.1788, lng: 2.2631 },
    { id: 'demo-badminton', title: 'Tournoi de badminton', cat: 'sport', date: d(12), time: '13:30', place: 'Gymnase', org: 'Club de badminton', price: 'paid', desc: 'Ouvert à tous les niveaux, inscriptions sur place.' + ex, lat: 48.1693, lng: 2.2478 }
  ];
};
