-- ============================================================
--  Mon Harmonie — Diffusion en direct du fil d'actualité
--
--  Sans cette publication, l'application a beau écouter, la base
--  n'envoie rien : l'abonnement reste silencieux, sans erreur.
--
--  Les politiques de sécurité continuent de s'appliquer : un
--  compte en attente de validation ne recevra rien, et une
--  publication de bâtiment ne sortira pas du bâtiment.
--
--  À exécuter dans Supabase → SQL Editor.
-- ============================================================

-- La publication existe déjà sur tout projet Supabase ; on se
-- contente d'y ajouter la table, si elle n'y est pas encore.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'posts'
  ) then
    alter publication supabase_realtime add table public.posts;
    raise notice 'posts ajoutée à la diffusion en direct';
  else
    raise notice 'posts y était déjà';
  end if;
end
$$;

-- Pour que l'application sache quelle ligne a changé lors d'une
-- modification, et pas seulement qu'il y a eu un changement.
alter table public.posts replica identity full;


-- ------------------------------------------------------------
--  Vérification : doit renvoyer une ligne « posts »
-- ------------------------------------------------------------
select schemaname, tablename
  from pg_publication_tables
 where pubname = 'supabase_realtime'
   and schemaname = 'public'
 order by tablename;
