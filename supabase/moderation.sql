-- ============================================================
--  Mon Harmonie — Modération par le conseil syndical
--
--  Jusqu'ici, seule l'autrice d'une publication pouvait la
--  retirer. Le conseil n'avait aucun recours : à quarante
--  voisins, c'est intenable.
--
--  Choix retenu : masquer plutôt que supprimer. Une publication
--  masquée disparaît du fil mais reste en base, avec le nom du
--  modérateur, la date et le motif. On peut donc revenir en
--  arrière, et une décision contestée se discute sur pièces.
--
--  Les modérateurs sont les rôles conseil, syndic et admin.
--  Seul l'admin attribue les rôles : c'est déjà garanti par le
--  garde-fou posé en novembre. Aux élections du conseil, il
--  suffit de changer les rôles.
--
--  À exécuter dans Supabase → SQL Editor.
-- ============================================================


-- ------------------------------------------------------------
-- 1) Les colonnes de modération
-- ------------------------------------------------------------
alter table public.posts
  add column if not exists masque_le      timestamptz,
  add column if not exists masque_par     uuid references public.profiles(id) on delete set null,
  add column if not exists masque_motif   text;

alter table public.comments
  add column if not exists masque_le      timestamptz,
  add column if not exists masque_par     uuid references public.profiles(id) on delete set null,
  add column if not exists masque_motif   text;


-- ------------------------------------------------------------
-- 2) « Suis-je modérateur ? »
-- ------------------------------------------------------------
create or replace function public.est_moderateur()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid()
       and role = any (array['conseil', 'syndic', 'admin'])
  )
$$;

revoke all on function public.est_moderateur() from public;
grant execute on function public.est_moderateur() to authenticated;


-- ------------------------------------------------------------
-- 3) Ce qui est masqué disparaît du fil
--
--    Sauf pour les modérateurs, qui doivent pouvoir relire et
--    éventuellement rétablir, et pour l'auteur, à qui l'on doit
--    de savoir que sa publication a été retirée et pourquoi.
-- ------------------------------------------------------------
drop policy if exists "Lecture des posts" on public.posts;
create policy "Lecture des posts"
  on public.posts for select
  to authenticated
  using (
    masque_le is null
    or auth.uid() = user_id
    or public.est_moderateur()
  );

drop policy if exists "Commentaires visibles" on public.comments;
create policy "Commentaires visibles"
  on public.comments for select
  to authenticated
  using (
    masque_le is null
    or auth.uid() = user_id
    or public.est_moderateur()
  );


-- ------------------------------------------------------------
-- 4) Qui peut masquer
--
--    La modification d'une publication reste réservée à son
--    auteur ; on ajoute une règle distincte pour les
--    modérateurs. Le garde-fou ci-dessous limite ensuite ce
--    qu'ils ont le droit de changer : les colonnes de
--    modération, et rien d'autre. Un modérateur ne réécrit pas
--    le texte d'un voisin.
-- ------------------------------------------------------------
drop policy if exists "Moderation des posts" on public.posts;
create policy "Moderation des posts"
  on public.posts for update
  to authenticated
  using (public.est_moderateur())
  with check (public.est_moderateur());

drop policy if exists "Moderation des commentaires" on public.comments;
create policy "Moderation des commentaires"
  on public.comments for update
  to authenticated
  using (public.est_moderateur())
  with check (public.est_moderateur());


-- ------------------------------------------------------------
-- 5) Un modérateur ne touche qu'aux colonnes de modération
-- ------------------------------------------------------------
create or replace function public.garde_fou_moderation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  masque_le_demande    timestamptz := new.masque_le;
  masque_motif_demande text        := new.masque_motif;
begin
  -- L'auteur modifie son contenu comme avant, mais ne peut pas
  -- se démasquer lui-même.
  if auth.uid() = old.user_id then
    new.masque_le    := old.masque_le;
    new.masque_par   := old.masque_par;
    new.masque_motif := old.masque_motif;
    return new;
  end if;

  -- Quelqu'un d'autre : seules les colonnes de modération bougent.
  new := old;
  if public.est_moderateur() then
    new.masque_le    := masque_le_demande;
    new.masque_motif := masque_motif_demande;
    new.masque_par   := case when masque_le_demande is null then null else auth.uid() end;
  end if;

  return new;
end
$$;

drop trigger if exists garde_fou_moderation_posts on public.posts;
create trigger garde_fou_moderation_posts
  before update on public.posts
  for each row execute function public.garde_fou_moderation();

drop trigger if exists garde_fou_moderation_comments on public.comments;
create trigger garde_fou_moderation_comments
  before update on public.comments
  for each row execute function public.garde_fou_moderation();


-- ------------------------------------------------------------
-- 6) Les signalements de contenu
--
--    Un résident signale, les modérateurs voient. Un même
--    résident ne signale qu'une fois la même publication.
-- ------------------------------------------------------------
create table if not exists public.content_reports (
  id           uuid primary key default gen_random_uuid(),
  post_id      uuid references public.posts(id) on delete cascade,
  comment_id   uuid references public.comments(id) on delete cascade,
  reporter_id  uuid not null references public.profiles(id) on delete cascade,
  motif        text,
  created_at   timestamptz default now(),
  traite_le    timestamptz,
  constraint une_cible_a_la_fois
    check ((post_id is null) <> (comment_id is null))
);

create unique index if not exists content_reports_unique_post
  on public.content_reports (post_id, reporter_id) where post_id is not null;
create unique index if not exists content_reports_unique_comment
  on public.content_reports (comment_id, reporter_id) where comment_id is not null;

alter table public.content_reports enable row level security;

drop policy if exists "Signaler un contenu" on public.content_reports;
create policy "Signaler un contenu"
  on public.content_reports for insert
  to authenticated
  with check (auth.uid() = reporter_id and public.is_approved());

drop policy if exists "Voir les signalements" on public.content_reports;
create policy "Voir les signalements"
  on public.content_reports for select
  to authenticated
  using (auth.uid() = reporter_id or public.est_moderateur());

drop policy if exists "Traiter les signalements" on public.content_reports;
create policy "Traiter les signalements"
  on public.content_reports for update
  to authenticated
  using (public.est_moderateur())
  with check (public.est_moderateur());


-- ============================================================
--  VÉRIFICATIONS
-- ============================================================
select tablename, cmd as operation, policyname
  from pg_policies
 where schemaname = 'public'
   and tablename in ('posts', 'comments', 'content_reports')
 order by tablename, cmd, policyname;

select first_name, role,
       public.est_moderateur() as cette_requete_est_moderatrice
  from public.profiles
 where role = any (array['conseil', 'syndic', 'admin'])
 order by role, first_name;
