'use strict';
/* Choisit le backend : Supabase si configuré, sinon le mode local de développement. */
Pith.api = (Pith.config.SUPABASE_URL && Pith.config.SUPABASE_KEY && window.supabase)
  ? Pith.backends.supabase : Pith.backends.local;
