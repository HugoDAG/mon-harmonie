-- ============================================================
--  Mon Harmonie — Gérer les rôles depuis l'application
--
--  Le conseil syndical se renouvelle tous les deux ans. Jusqu'ici
--  il fallait passer par le tableau de bord Supabase pour changer
--  un rôle ; c'est désormais faisable depuis l'application.
--
--  Deux fonctions, toutes deux réservées à l'administrateur :
--  l'une liste les résidents avec leur rôle, l'autre le change.
--
--  Le garde-fou posé en novembre reste en place et continue de
--  s'appliquer : ces fonctions ne le contournent pas, elles
--  passent par lui.
--
--  À exécuter dans Supabase → SQL Editor.
-- ============================================================


-- ------------------------------------------------------------
-- 0) Corriger le garde-fou
--
--    Dans sa version de ce matin, il remet à sa valeur précédente
--    TOUT changement portant sur le profil d'autrui — le rôle
--    compris. Conséquence : il est actuellement impossible de
--    nommer qui que ce soit, y compris depuis le tableau de bord
--    Supabase, et sans le moindre message d'erreur.
--
--    On ouvre donc deux portes supplémentaires, toutes deux
--    étroites : le rôle, modifiable par un administrateur ; et
--    l'accès direct à la base, où il n'y a pas d'utilisateur
--    connecté — quelqu'un qui a les clés du serveur n'a de toute
--    façon pas besoin de passer par là.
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
  c_est_mon_profil boolean := (auth.uid() = old.id);
begin
  -- Synchronisation interne du foyer.
  if coalesce(current_setting('harmonie.sync_foyer', true), '') = 'oui' then
    return new;
  end if;

  -- Accès direct à la base (éditeur SQL, Table Editor, maintenance) :
  -- aucun utilisateur connecté, donc aucune requête d'application à
  -- contrôler.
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
    return new;
  end if;

  -- Le profil de quelqu'un d'autre : rien ne bouge, sauf les trois
  -- exceptions ci-dessous.
  new := old;

  -- Valider ou refuser une inscription.
  if actor_role in ('admin', 'syndic') then
    new.account_status := statut_demande;
  end if;

  -- Attribuer un rôle : l'administrateur, et lui seul.
  if actor_role = 'admin' then
    new.role := role_demande;
  end if;

  -- Le lien de co-résidence, posé par les fonctions d'inscription
  -- et de suppression de compte.
  new.co_resident_id := lien_demande;

  return new;
end
$$;

drop trigger if exists profiles_guard_privileges_trg on public.profiles;
create trigger profiles_guard_privileges_trg
  before update on public.profiles
  for each row execute function public.profiles_guard_privileges();


-- ------------------------------------------------------------
-- 1) La liste des résidents et de leurs rôles
-- ------------------------------------------------------------
create or replace function public.liste_roles()
returns table (
  id            uuid,
  first_name    text,
  last_initial  text,
  building      text,
  role          text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
     where profiles.id = auth.uid()
       and profiles.role = 'admin'
  ) then
    raise exception 'Réservé à l''administrateur';
  end if;

  return query
    select p.id, p.first_name, p.last_initial, p.building, p.role
      from public.profiles p
     where p.account_status = 'approved'
     order by
       case p.role
         when 'admin'   then 1
         when 'syndic'  then 2
         when 'conseil' then 3
         when 'gardien' then 4
         else 5
       end,
       p.first_name;
end
$$;

revoke all on function public.liste_roles() from public;
grant execute on function public.liste_roles() to authenticated;


-- ------------------------------------------------------------
-- 2) Changer le rôle de quelqu'un
--
--    Trois protections :
--     - seul un administrateur peut appeler la fonction ;
--     - les rôles possibles sont une liste fermée ;
--     - un administrateur ne peut pas se retirer son propre rôle,
--       ce qui laisserait la résidence sans personne pour valider
--       les inscriptions ni nommer qui que ce soit.
-- ------------------------------------------------------------
create or replace function public.definir_role(p_resident uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ancien text;
begin
  if not exists (
    select 1 from public.profiles
     where profiles.id = auth.uid()
       and profiles.role = 'admin'
  ) then
    raise exception 'Seul l''administrateur peut attribuer un rôle';
  end if;

  if p_role not in ('resident', 'conseil', 'syndic', 'gardien', 'admin') then
    raise exception 'Rôle inconnu : %', p_role;
  end if;

  select role into v_ancien from public.profiles where id = p_resident;
  if v_ancien is null then
    raise exception 'Résident introuvable';
  end if;

  if p_resident = auth.uid() and p_role <> 'admin' then
    raise exception
      'Vous ne pouvez pas renoncer à votre propre rôle d''administrateur. Nommez d''abord quelqu''un d''autre.';
  end if;

  -- Le garde-fou n'autorise un changement de rôle que pour un admin.
  -- Cette fonction en est appelée par un, la modification passe donc.
  update public.profiles set role = p_role where id = p_resident;
end
$$;

revoke all on function public.definir_role(uuid, text) from public;
grant execute on function public.definir_role(uuid, text) to authenticated;


-- ============================================================
--  VÉRIFICATION : les deux fonctions existent
-- ============================================================
select p.proname as fonction,
       pg_get_function_identity_arguments(p.oid) as arguments
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('liste_roles', 'definir_role')
 order by p.proname;
