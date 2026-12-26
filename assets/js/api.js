'use strict';
/* Choisit le backend : Supabase si configuré, sinon le mode local de développement.
   Si la bibliothèque Supabase n'a pas pu se charger, on reste sur Supabase (qui affiche une erreur) :
   surtout ne pas basculer en mode local, qui montrerait de faux signalements d'exemple. */
Pith.api = (Pith.config.SUPABASE_URL && Pith.config.SUPABASE_KEY)
  ? Pith.backends.supabase : Pith.backends.local;
