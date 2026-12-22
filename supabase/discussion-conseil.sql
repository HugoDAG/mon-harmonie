-- ============================================================
--  Mon Harmonie — Espace de discussion du conseil syndical
--
--  Un fil de discussion réservé au conseil, au syndic et à
--  l'administrateur. Rien à voir avec le fil d'actualité : ce
--  sont des messages courts, chronologiques, comme une
--  conversation.
--
--  La table prévoit un nom de salon, pour pouvoir en ouvrir
--  d'autres plus tard sans tout refaire. Un seul existe
--  aujourd'hui : « conseil ».
--
--  À exécuter dans Supabase → SQL Editor.
-- ============================================================


-- ------------------------------------------------------------
-- 1) La table
-- ------------------------------------------------------------
create table if not exists public.messages_discussion (
  id          uuid primary key default gen_random_uuid(),
  salon       text not null default 'conseil',
  user_id     uuid not null references public.profiles(id) on delete cascade,
  content     text not null check (length(trim(content)) > 0),
  created_at  timestamptz not null default now()
);

create index if not exists messages_discussion_salon_date
  on public.messages_discussion (salon, created_at desc);

alter table public.messages_discussion enable row level security;


-- ------------------------------------------------------------
-- 2) Qui entre, qui écrit
--
--    Le salon « conseil » n'est accessible qu'aux modérateurs,
--    c'est-à-dire au conseil, au syndic et à l'administrateur —
--    la même fonction que pour la modération, pour qu'il n'y ait
--    qu'une seule définition de « membre du conseil » dans
--    l'application.
--
--    Un salon inconnu n'est accessible à personne : si l'on en
--    ajoute un plus tard, il faudra écrire sa règle, et nul ne
--    pourra y entrer par inadvertance d'ici là.
-- ------------------------------------------------------------
drop policy if exists "Lire la discussion du conseil" on public.messages_discussion;
create policy "Lire la discussion du conseil"
  on public.messages_discussion for select
  to authenticated
  using (salon = 'conseil' and public.est_moderateur());

drop policy if exists "Ecrire dans la discussion du conseil" on public.messages_discussion;
create policy "Ecrire dans la discussion du conseil"
  on public.messages_discussion for insert
  to authenticated
  with check (
    salon = 'conseil'
    and public.est_moderateur()
    and auth.uid() = user_id
  );

-- Chacun retire ses propres messages. Personne ne réécrit ceux
-- des autres : dans une discussion, l'historique compte.
drop policy if exists "Retirer son message" on public.messages_discussion;
create policy "Retirer son message"
  on public.messages_discussion for delete
  to authenticated
  using (auth.uid() = user_id and public.est_moderateur());


-- ------------------------------------------------------------
-- 3) Diffusion en direct
--
--    Sans cette publication, les messages n'arriveraient qu'au
--    rechargement de la page — ce qui n'est pas une discussion.
-- ------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'messages_discussion'
  ) then
    alter publication supabase_realtime add table public.messages_discussion;
    raise notice 'messages_discussion ajoutée à la diffusion en direct';
  end if;
end
$$;


-- ------------------------------------------------------------
-- 4) Limiter l'inondation, comme pour les publications
--    Plus souple ici : une discussion vit de ses échanges.
-- ------------------------------------------------------------
create or replace function public.limite_messages_discussion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  par_minute constant int := 20;
  recent int;
begin
  select count(*) into recent
    from public.messages_discussion
   where user_id = new.user_id
     and created_at > now() - interval '1 minute';

  if recent >= par_minute then
    raise exception 'Trop de messages d''affilée. Patientez quelques instants.'
      using errcode = 'P0001';
  end if;

  return new;
end
$$;

drop trigger if exists limite_messages_discussion_trg on public.messages_discussion;
create trigger limite_messages_discussion_trg
  before insert on public.messages_discussion
  for each row execute function public.limite_messages_discussion();


-- ============================================================
--  VÉRIFICATIONS
-- ============================================================
select policyname, cmd as operation
  from pg_policies
 where schemaname = 'public' and tablename = 'messages_discussion'
 order by cmd;

select tablename
  from pg_publication_tables
 where pubname = 'supabase_realtime'
   and schemaname = 'public'
 order by tablename;
