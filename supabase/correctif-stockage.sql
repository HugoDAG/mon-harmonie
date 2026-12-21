-- ============================================================
--  Mon Harmonie — Correctif des accès aux fichiers
--
--  Problème : deux règles générées automatiquement sur le
--  stockage avaient pour condition « true », sans restriction
--  d'espace. Dans Postgres, les règles permissives s'ajoutent :
--  il suffit qu'une seule autorise pour que l'accès passe. Ces
--  deux-là écrasaient donc les règles « perso » pourtant
--  correctes.
--
--  Conséquences :
--   - lecture : tout résident connecté pouvait lire les
--     documents personnels de tous les autres ;
--   - écriture : tout résident connecté pouvait déposer un
--     fichier n'importe où, y compris dans le dossier privé
--     d'un voisin.
--
--  À exécuter d'un bloc dans Supabase → SQL Editor.
--  Aucun fichier n'est supprimé.
-- ============================================================


-- ------------------------------------------------------------
-- 1) Retirer les règles sans condition
--
--    On les repère par leur contenu plutôt que par leur nom :
--    ces noms sont générés et contiennent des caractères
--    faciles à confondre (un « l » et un « 1 » s'y ressemblent).
-- ------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select policyname
      from pg_policies
     where schemaname = 'storage'
       and tablename  = 'objects'
       and (qual = 'true' or with_check = 'true')
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
    raise notice 'Règle sans condition supprimée : %', r.policyname;
  end loop;
end
$$;

-- La règle de dépôt du syndic est remplacée plus bas par une
-- version qui vérifie aussi le rôle.
drop policy if exists "Syndic upload f1reew_0" on storage.objects;
drop policy if exists "Syndic upload flreew_0" on storage.objects;


-- ------------------------------------------------------------
-- 2) Lecture
--
--    L'espace « documents » contient les images des
--    publications, les photos de profil et les documents de la
--    copropriété : visible par les résidents validés.
--
--    L'espace « personal » garde ses propres règles, déjà
--    justes : chacun ne voit que son dossier.
-- ------------------------------------------------------------
drop policy if exists "Lire les fichiers de la residence" on storage.objects;
create policy "Lire les fichiers de la residence"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'documents' and public.is_approved());


-- ------------------------------------------------------------
-- 3) Dépôt
--
--    Un résident validé peut déposer une image de publication
--    ou sa photo de profil. Le reste de l'espace « documents »,
--    c'est-à-dire les documents de la copropriété, reste
--    réservé au syndic et à l'administrateur — comme la table
--    documents elle-même.
-- ------------------------------------------------------------
drop policy if exists "Deposer image de publication ou avatar" on storage.objects;
create policy "Deposer image de publication ou avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and public.is_approved()
    and (storage.foldername(name))[1] in ('posts', 'avatars')
  );

drop policy if exists "Deposer un document de la copropriete" on storage.objects;
create policy "Deposer un document de la copropriete"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and exists (
      select 1 from public.profiles
       where id = auth.uid()
         and role = any (array['syndic', 'admin'])
    )
  );


-- ------------------------------------------------------------
-- 4) Remplacement
--
--    Changer sa photo de profil écrase l'ancienne : sans règle
--    de modification, l'opération échouait silencieusement dès
--    la deuxième photo.
-- ------------------------------------------------------------
drop policy if exists "Remplacer sa photo de profil" on storage.objects;
create policy "Remplacer sa photo de profil"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'documents'
    and name like 'avatars/avatar-' || auth.uid()::text || '.%'
  )
  with check (
    bucket_id = 'documents'
    and name like 'avatars/avatar-' || auth.uid()::text || '.%'
  );


-- ------------------------------------------------------------
-- 5) Suppression
--
--    Le syndic et l'administrateur peuvent retirer un document
--    de la copropriété. Chacun peut retirer ses propres
--    documents personnels : cette règle existe déjà et n'est
--    pas touchée.
-- ------------------------------------------------------------
drop policy if exists "Retirer un document de la copropriete" on storage.objects;
create policy "Retirer un document de la copropriete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'documents'
    and exists (
      select 1 from public.profiles
       where id = auth.uid()
         and role = any (array['syndic', 'admin'])
    )
  );


-- ============================================================
--  VÉRIFICATION — plus aucune ligne ne doit avoir « true »
--  comme condition unique.
-- ============================================================
select policyname,
       cmd        as operation,
       roles,
       qual       as condition_lecture,
       with_check as condition_ecriture
  from pg_policies
 where schemaname = 'storage'
   and tablename  = 'objects'
 order by cmd, policyname;
