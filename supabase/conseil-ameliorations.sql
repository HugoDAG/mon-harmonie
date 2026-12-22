-- ============================================================
--  Mon Harmonie — Discussion du conseil : quatre améliorations
--
--  1) La lecture suit d'un appareil à l'autre
--  2) Un nouvel élu ne voit pas l'historique d'avant son mandat
--  3) L'administrateur peut retirer un message, et ça se voit
--  4) Une taille maximale pour les photos
--
--  À exécuter dans Supabase → SQL Editor.
--  Prérequis : discussion-conseil.sql, photos-discussion-conseil.sql,
--              gestion-roles.sql
-- ============================================================


-- ============================================================
--  1) LA LECTURE SUIT D'UN APPAREIL À L'AUTRE
--
--     La date de dernière visite vivait dans le téléphone : lire
--     sur mobile laissait la pastille allumée sur l'ordinateur, et
--     un appareil neuf affichait tout l'historique comme non lu.
-- ============================================================
alter table public.profiles
  add column if not exists derniere_lecture_conseil timestamptz;


-- ============================================================
--  2) CE QU'UN NOUVEL ÉLU DÉCOUVRE EN ARRIVANT
--
--     Le conseil se renouvelle tous les deux ans. Sans limite, la
--     personne nommée accède d'un coup à des années d'échanges —
--     sur des voisins, parfois sur elle. Personne ne s'y attend en
--     acceptant un mandat.
--
--     NULL = aucune limite. Les membres actuels gardent donc tout
--     l'historique : la règle ne vaut que pour les élus à venir.
-- ============================================================
alter table public.profiles
  add column if not exists conseil_depuis timestamptz;


-- Lecture de sa propre date d'entrée, en une fois par requête
-- plutôt qu'une fois par message : une règle de sécurité se paie
-- sur chaque ligne lue.
create or replace function public.conseil_depuis()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select conseil_depuis from public.profiles where id = auth.uid()
$$;

grant execute on function public.conseil_depuis() to authenticated;


drop policy if exists "Lire la discussion du conseil" on public.messages_discussion;
create policy "Lire la discussion du conseil"
  on public.messages_discussion for select
  to authenticated
  using (
    salon = 'conseil'
    and public.est_moderateur()
    and created_at >= coalesce(public.conseil_depuis(), '-infinity'::timestamptz)
  );


-- ------------------------------------------------------------
--  Le garde-fou doit laisser passer cette date
--
--  Il remet à sa valeur précédente tout changement porté sur le
--  profil d'autrui. Sans cette exception, definir_role poserait la
--  date et le garde-fou l'effacerait aussitôt, sans erreur — le
--  genre de panne qu'on ne découvre que deux ans plus tard.
-- ------------------------------------------------------------
create or replace function public.profiles_guard_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role       text;
  statut_demande   text := new.account_status;
  lien_demande     uuid := new.co_resident_id;
  role_demande     text := new.role;
  conseil_demande  timestamptz := new.conseil_depuis;
  c_est_mon_profil boolean := (auth.uid() = old.id);
begin
  if coalesce(current_setting('harmonie.sync_foyer', true), '') = 'oui' then
    return new;
  end if;

  if auth.uid() is null then
    return new;
  end if;

  select coalesce(role, '') into actor_role
    from public.profiles
   where id = auth.uid();
  actor_role := coalesce(actor_role, '');

  if c_est_mon_profil then
    if actor_role <> 'admin' then
      new.role := old.role;
    end if;
    if actor_role not in ('admin', 'syndic') then
      new.account_status := old.account_status;
    end if;
    -- Sa date d'entrée au conseil ne se modifie pas soi-même :
    -- ce serait rouvrir l'historique qu'on vient de fermer.
    new.conseil_depuis := old.conseil_depuis;
    return new;
  end if;

  new := old;

  if actor_role in ('admin', 'syndic') then
    new.account_status := statut_demande;
  end if;

  if actor_role = 'admin' then
    new.role := role_demande;
    new.conseil_depuis := conseil_demande;
  end if;

  new.co_resident_id := lien_demande;

  return new;
end
$$;


-- ------------------------------------------------------------
--  definir_role pose la date d'entrée
--
--  Seulement pour qui n'était pas déjà au conseil : passer un
--  membre de « conseil » à « syndic » ne doit pas lui faire perdre
--  l'historique qu'il suit déjà.
-- ------------------------------------------------------------
create or replace function public.definir_role(p_resident uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  roles_conseil constant text[] := array['conseil', 'syndic', 'admin'];
  ancien_role   text;
begin
  if not exists (
    select 1 from public.profiles
     where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Seul un administrateur peut attribuer un rôle.';
  end if;

  if p_role not in ('resident', 'conseil', 'syndic', 'gardien', 'admin') then
    raise exception 'Rôle inconnu : %', p_role;
  end if;

  if p_resident = auth.uid() and p_role <> 'admin' then
    raise exception
      'Vous ne pouvez pas renoncer à votre propre rôle d''administrateur. Nommez d''abord quelqu''un d''autre.';
  end if;

  select role into ancien_role from public.profiles where id = p_resident;
  if ancien_role is null then
    raise exception 'Ce résident n''existe pas.';
  end if;

  if p_role = any (roles_conseil) and not (ancien_role = any (roles_conseil)) then
    -- Entrée au conseil : l'historique commence maintenant.
    update public.profiles
       set role = p_role, conseil_depuis = now()
     where id = p_resident;

  elsif not (p_role = any (roles_conseil)) and ancien_role = any (roles_conseil) then
    -- Sortie du conseil : la date n'a plus d'objet, et une
    -- éventuelle réélection repartira de sa propre date.
    update public.profiles
       set role = p_role, conseil_depuis = null
     where id = p_resident;

  else
    update public.profiles set role = p_role where id = p_resident;
  end if;
end
$$;


-- ============================================================
--  3) RETRAIT D'UN MESSAGE PAR L'ADMINISTRATEUR
--
--     Un conseil syndical parle de personnes : impayés, nuisances,
--     litiges. Si un résident demande l'effacement de ce qui le
--     concerne, il faut pouvoir le faire — or chacun ne supprime
--     que ses propres messages.
--
--     Le contenu part, la trace reste : qui a retiré, quand, et
--     pourquoi. Un effacement discret serait pire que le message.
-- ============================================================
alter table public.messages_discussion
  add column if not exists retire_le    timestamptz,
  add column if not exists retire_par   uuid references public.profiles(id),
  add column if not exists retire_motif text;


-- Un message retiré n'a plus ni texte ni photo : la contrainte
-- posée jusqu'ici l'aurait refusé.
alter table public.messages_discussion
  drop constraint if exists messages_discussion_contenu_non_vide;

alter table public.messages_discussion
  add constraint messages_discussion_contenu_non_vide
  check (
    retire_le is not null
    or length(trim(content)) > 0
    or image_chemin is not null
  );


create or replace function public.retirer_message_conseil(
  p_message uuid,
  p_motif   text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  chemin_photo text;
begin
  if not exists (
    select 1 from public.profiles
     where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Seul un administrateur peut retirer le message d''un autre membre.';
  end if;

  if coalesce(trim(p_motif), '') = '' then
    raise exception 'Un motif est nécessaire : le retrait doit rester explicable.';
  end if;

  select image_chemin into chemin_photo
    from public.messages_discussion
   where id = p_message;

  update public.messages_discussion
     set content      = '',
         image_chemin = null,
         retire_le    = now(),
         retire_par   = auth.uid(),
         retire_motif = trim(p_motif)
   where id = p_message;

  if not found then
    raise exception 'Ce message n''existe plus.';
  end if;

  -- Rendu à l'appelant pour qu'il efface la photo du seau : SQL ne
  -- sait pas supprimer un fichier de stockage.
  return chemin_photo;
end
$$;

grant execute on function public.retirer_message_conseil(uuid, text) to authenticated;


-- L'administrateur doit pouvoir effacer la photo d'un message
-- qu'il retire, pas seulement les siennes.
drop policy if exists "Retirer une photo du conseil en tant qu admin" on storage.objects;
create policy "Retirer une photo du conseil en tant qu admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'conseil'
    and exists (
      select 1 from public.profiles
       where id = auth.uid() and role = 'admin'
    )
  );


-- ============================================================
--  4) TAILLE MAXIMALE DES PHOTOS
--
--     La compression renvoie le fichier d'origine quand elle
--     échoue. Sans plafond, une photo de 12 Mo partait telle
--     quelle, et c'est l'application qui ramait ensuite.
-- ============================================================
update storage.buckets
   set file_size_limit = 5242880          -- 5 Mo
 where id = 'conseil';


-- ============================================================
--  VÉRIFICATIONS
-- ============================================================

-- Les colonnes ajoutées
select column_name
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'profiles'
         and column_name in ('derniere_lecture_conseil', 'conseil_depuis'))
     or (table_name = 'messages_discussion'
         and column_name in ('retire_le', 'retire_par', 'retire_motif')))
 order by column_name;

-- Les membres actuels doivent avoir conseil_depuis à NULL,
-- c'est-à-dire garder tout l'historique.
select first_name, role, conseil_depuis
  from public.profiles
 where role in ('conseil', 'syndic', 'admin')
 order by role;

-- Le plafond du seau
select id, file_size_limit
  from storage.buckets
 where id = 'conseil';
