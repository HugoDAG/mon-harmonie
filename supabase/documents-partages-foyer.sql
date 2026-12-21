-- ============================================================
--  Mon Harmonie — Documents personnels partagés par foyer
--
--  Jusqu'ici « Mes documents » était strictement individuel :
--  Hugo et Amelie, dans le même appartement, avaient deux
--  coffres-forts séparés. Ils n'en ont qu'un désormais.
--
--  On réutilise la définition du foyer déjà en place pour les
--  votes — numéro d'appartement, et à défaut le couple de
--  comptes liés — plutôt que d'en inventer une deuxième.
--
--  À exécuter APRÈS correctif-stockage.sql.
--  Aucun fichier n'est déplacé ni supprimé : les documents
--  existants restent là où ils sont et deviennent simplement
--  visibles par le conjoint.
-- ============================================================


-- ------------------------------------------------------------
-- 1) « Cette personne est-elle de mon foyer ? »
--
--    Prend un identifiant sous forme de texte, parce que c'est
--    ainsi qu'il apparaît dans le chemin des fichiers. Un
--    chemin qui ne serait pas un identifiant valide répond non,
--    plutôt que de faire échouer la requête.
-- ------------------------------------------------------------
create or replace function public.meme_foyer(p_identifiant text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_autre uuid;
begin
  if p_identifiant is null or auth.uid() is null then
    return false;
  end if;

  begin
    v_autre := p_identifiant::uuid;
  exception when others then
    return false;
  end;

  if v_autre = auth.uid() then
    return true;
  end if;

  return public.household_key_for(auth.uid()) = public.household_key_for(v_autre);
end
$$;

revoke all on function public.meme_foyer(text) from public;
grant execute on function public.meme_foyer(text) to authenticated;


-- ------------------------------------------------------------
-- 2) La liste des documents
--
--    Lecture et suppression à l'échelle du foyer : un coffre
--    commun où l'on ne pourrait pas ranger ce que l'autre a
--    déposé serait vite encombrant.
--    Le dépôt reste nominatif : on dépose en son propre nom.
-- ------------------------------------------------------------
drop policy if exists "Voir ses documents perso" on public.personal_documents;
drop policy if exists "Voir les documents du foyer" on public.personal_documents;
create policy "Voir les documents du foyer"
  on public.personal_documents for select
  to authenticated
  using (public.meme_foyer(user_id::text));

drop policy if exists "Supprimer ses documents perso" on public.personal_documents;
drop policy if exists "Supprimer un document du foyer" on public.personal_documents;
create policy "Supprimer un document du foyer"
  on public.personal_documents for delete
  to authenticated
  using (public.meme_foyer(user_id::text));

-- Le dépôt ne change pas : chacun dépose sous son propre nom.
drop policy if exists "Ajouter ses documents perso" on public.personal_documents;
create policy "Ajouter ses documents perso"
  on public.personal_documents for insert
  to authenticated
  with check (auth.uid() = user_id);


-- ------------------------------------------------------------
-- 3) Les fichiers eux-mêmes
--
--    Ils sont rangés dans un dossier portant l'identifiant de
--    celui qui les a déposés. On ne déplace rien : on autorise
--    simplement le foyer à ouvrir ces dossiers.
-- ------------------------------------------------------------
drop policy if exists "Voir perso" on storage.objects;
drop policy if exists "Voir les fichiers du foyer" on storage.objects;
create policy "Voir les fichiers du foyer"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'personal'
    and public.meme_foyer((storage.foldername(name))[1])
  );

drop policy if exists "Supprimer perso" on storage.objects;
drop policy if exists "Supprimer un fichier du foyer" on storage.objects;
create policy "Supprimer un fichier du foyer"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'personal'
    and public.meme_foyer((storage.foldername(name))[1])
  );

-- Le dépôt reste dans son propre dossier.
drop policy if exists "Upload perso" on storage.objects;
drop policy if exists "Deposer dans son dossier" on storage.objects;
create policy "Deposer dans son dossier"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'personal'
    and (storage.foldername(name))[1] = auth.uid()::text
  );


-- ============================================================
--  VÉRIFICATIONS
-- ============================================================

-- a) Les règles en place
select tablename, cmd as operation, policyname
  from pg_policies
 where (schemaname = 'public' and tablename = 'personal_documents')
    or (schemaname = 'storage' and tablename = 'objects')
 order by tablename, cmd, policyname;

-- b) Qui partage un foyer avec qui, vu par la base
select p.first_name,
       p.apartment,
       public.household_key_for(p.id) as cle_du_foyer
  from public.profiles p
 where p.account_status = 'approved'
 order by cle_du_foyer, p.first_name;
