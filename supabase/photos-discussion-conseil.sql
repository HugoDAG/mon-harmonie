-- ============================================================
--  Mon Harmonie — Photos dans la discussion du conseil
--
--  Un seau PRIVÉ, distinct de « documents ».
--
--  Le seau « documents » est public : son contenu est lisible par
--  quiconque possède l'adresse, sans compte ni mot de passe. Y
--  déposer les photos du conseil aurait vidé de son sens un espace
--  dont tout l'intérêt est de ne pas sortir du conseil — il aurait
--  suffi qu'une adresse circule.
--
--  Les photos d'ici ne s'affichent donc que par une adresse signée,
--  valable une heure, délivrée à ceux qui ont déjà le droit de lire
--  la discussion.
--
--  À exécuter dans Supabase → SQL Editor.
--  Prérequis : supabase/discussion-conseil.sql
-- ============================================================


-- ------------------------------------------------------------
-- 1) Le seau, privé
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('conseil', 'conseil', false)
on conflict (id) do update set public = false;


-- ------------------------------------------------------------
-- 2) Qui dépose, qui lit, qui retire
--
--    La même porte que la discussion elle-même : est_moderateur().
--    Une photo ne doit pas être plus accessible que le message
--    auquel elle est attachée.
-- ------------------------------------------------------------
drop policy if exists "Deposer une photo du conseil" on storage.objects;
create policy "Deposer une photo du conseil"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'conseil' and public.est_moderateur());

drop policy if exists "Lire les photos du conseil" on storage.objects;
create policy "Lire les photos du conseil"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'conseil' and public.est_moderateur());

-- Chacun retire ses propres photos, en même temps que son message.
-- Le chemin commence par l'identifiant de son auteur, ce qui permet
-- de le vérifier sans jointure.
drop policy if exists "Retirer sa photo du conseil" on storage.objects;
create policy "Retirer sa photo du conseil"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'conseil'
    and public.est_moderateur()
    and name like auth.uid()::text || '/%'
  );


-- ------------------------------------------------------------
-- 3) Le chemin de la photo sur le message
--
--    On range le chemin, pas une adresse : une adresse signée
--    expire, et une adresse publique n'existe pas pour ce seau.
-- ------------------------------------------------------------
alter table public.messages_discussion
  add column if not exists image_chemin text;


-- ------------------------------------------------------------
-- 4) Un message peut n'être qu'une photo
--
--    La contrainte posée à la création exigeait un texte non vide.
--    Envoyer une photo seule aurait été refusé.
-- ------------------------------------------------------------
alter table public.messages_discussion
  drop constraint if exists messages_discussion_content_check;

alter table public.messages_discussion
  drop constraint if exists messages_discussion_contenu_non_vide;

alter table public.messages_discussion
  add constraint messages_discussion_contenu_non_vide
  check (length(trim(content)) > 0 or image_chemin is not null);


-- ============================================================
--  VÉRIFICATIONS
-- ============================================================

-- Le seau doit être privé : public = false
select id, public as est_public
  from storage.buckets
 where id = 'conseil';

-- Les trois règles du seau
select policyname, cmd as operation
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname like '%photo%conseil%'
 order by cmd;

-- La colonne et la contrainte
select column_name
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'messages_discussion'
   and column_name = 'image_chemin';
