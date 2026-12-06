-- Signalements d'exemple (sans auteur). À supprimer depuis l'administration
-- dès que de vrais signalements existent.
insert into public.reports (title, category, severity, place, description, lat, lng, up_count)
values
  ('Trottoir défoncé',        'voirie',    2, 'Rue de la République',  'Plusieurs dalles soulevées, difficile pour les poussettes. (exemple)', 48.1729, 2.2508, 3),
  ('Lampadaire éteint',       'eclairage', 2, 'Boulevard Beauvallet',  'Éteint depuis plusieurs jours, la zone est très sombre le soir. (exemple)', 48.1702, 2.2531, 5),
  ('Dépôt sauvage',           'proprete',  1, 'Sortie de la ville',    'Sacs et encombrants déposés au bord du chemin. (exemple)', 48.1788, 2.2631, 2),
  ('Banc cassé',              'mobilier',  1, 'Place du Martroi',      'Une planche manque sur le banc côté nord. (exemple)', 48.1737, 2.2514, 1),
  ('Nid-de-poule profond',    'voirie',    3, 'Avenue de la Gare',     'Dangereux pour les vélos et les deux-roues. (exemple)', 48.1693, 2.2478, 7);
