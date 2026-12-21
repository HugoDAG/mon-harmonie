-- ============================================================
--  Mon Harmonie — Audit de sécurité (LECTURE SEULE)
--
--  Ne modifie rien. Lance les quatre requêtes une par une et
--  envoie-moi les résultats : l'éditeur Supabase n'affiche que
--  le résultat de la dernière requête d'un bloc.
-- ============================================================


-- ------------------------------------------------------------
-- A) Toutes les règles d'accès, table par table
--
--    Ce que je cherche : une règle de modification ou de
--    suppression qui dirait seulement « être connecté »
--    (authenticated) au lieu de « être l'auteur ».
-- ------------------------------------------------------------
select tablename,
       cmd        as operation,
       policyname,
       permissive,
       qual       as condition_lecture,
       with_check as condition_ecriture
  from pg_policies
 where schemaname = 'public'
 order by tablename, cmd, policyname;


-- ------------------------------------------------------------
-- B) Le code des fonctions appelées par l'application
--
--    Ce que je cherche : une fonction SECURITY DEFINER (qui
--    contourne les règles d'accès) sans vérification de qui
--    l'appelle ni de ce qu'il demande.
-- ------------------------------------------------------------
select p.proname                                  as fonction,
       p.prosecdef                                as contourne_les_regles,
       pg_get_function_identity_arguments(p.oid)  as arguments,
       pg_get_functiondef(p.oid)                  as code
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('link_coresident',
                     'create_apartment_if_not_exists',
                     'delete_my_account',
                     'household_key_for',
                     'is_approved')
 order by p.proname;


-- ------------------------------------------------------------
-- C) Les espaces de stockage
--
--    Ce que je cherche : un espace public contenant autre chose
--    que des images d'illustration — les documents de la
--    copropriété, par exemple, seraient alors lisibles par
--    quiconque connaît l'adresse.
-- ------------------------------------------------------------
select id       as espace,
       public   as accessible_sans_compte,
       file_size_limit,
       allowed_mime_types
  from storage.buckets
 order by id;


-- ------------------------------------------------------------
-- D) Les règles d'accès aux fichiers
--
--    Ce que je cherche : qui peut déposer, remplacer ou
--    supprimer un fichier — notamment s'il est possible
--    d'écraser l'avatar ou un document d'un voisin.
-- ------------------------------------------------------------
select policyname,
       cmd        as operation,
       qual       as condition_lecture,
       with_check as condition_ecriture
  from pg_policies
 where schemaname = 'storage'
   and tablename  = 'objects'
 order by cmd, policyname;
