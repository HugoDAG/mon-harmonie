-- ============================================================
--  Mon Harmonie — Le nom complet, l'email et l'appartement
--  cessent de circuler
--
--  L'interface n'affichait que « Hugo D. », mais la base
--  envoyait la ligne entière au téléphone : nom complet, email,
--  numéro d'appartement, rôle. N'importe quel résident pouvait
--  interroger l'API avec la clé publique — qui est dans le code
--  du site, c'est normal — et reconstituer l'annuaire complet
--  de la résidence.
--
--  Les règles d'accès de Postgres portent sur les lignes, pas
--  sur les colonnes. Il faut donc une autre mécanique : retirer
--  le droit de lecture sur les colonnes sensibles, exposer une
--  initiale calculée, et servir son propre profil par une
--  fonction qui ne renvoie que le sien.
--
--  À exécuter dans Supabase → SQL Editor.
--  À faire AVANT de déployer le code qui l'accompagne : sans
--  ces colonnes, l'application affichera des noms incomplets.
-- ============================================================


-- ------------------------------------------------------------
-- 1) L'initiale, calculée par la base
-- ------------------------------------------------------------
alter table public.profiles
  add column if not exists last_initial text
  generated always as (upper(left(coalesce(last_name, ''), 1))) stored;


-- ------------------------------------------------------------
-- 2) Ce que les résidents ont le droit de lire
--
--    Tout sauf last_name, email, apartment et notif_prefs.
--    Ces quatre colonnes restent lisibles par leur propriétaire
--    via la fonction du point 3, et par l'admin via celle du
--    point 4.
-- ------------------------------------------------------------
revoke select on public.profiles from authenticated, anon;

grant select (
  id, first_name, last_initial, building, role,
  avatar_url, co_resident_id, account_status, created_at
) on public.profiles to authenticated;


-- ------------------------------------------------------------
-- 3) Son propre profil, en entier
-- ------------------------------------------------------------
create or replace function public.mon_profil()
returns public.profiles
language sql
stable
security definer
set search_path = public
as $$
  select * from public.profiles where id = auth.uid()
$$;

revoke all on function public.mon_profil() from public;
grant execute on function public.mon_profil() to authenticated;


-- ------------------------------------------------------------
-- 4) Les demandes d'inscription, pour l'admin et le syndic
--
--    Eux doivent voir le nom complet et l'appartement : c'est
--    la matière même de leur décision. La fonction vérifie le
--    rôle de l'appelant et renvoie, pour chaque demande, les
--    occupants déjà validés du logement revendiqué.
-- ------------------------------------------------------------
create or replace function public.demandes_en_attente()
returns table (
  id          uuid,
  first_name  text,
  last_name   text,
  email       text,
  building    text,
  apartment   text,
  created_at  timestamptz,
  occupants   text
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
       and profiles.role = any (array['admin', 'syndic'])
  ) then
    raise exception 'Réservé à l''administrateur et au syndic';
  end if;

  return query
    select d.id, d.first_name, d.last_name, d.email,
           d.building, d.apartment, d.created_at,
           (
             select string_agg(
                      o.first_name || ' ' || coalesce(upper(left(o.last_name, 1)) || '.', ''),
                      ', ' order by o.first_name)
               from public.profiles o
              where o.account_status = 'approved'
                and o.apartment is not null
                and o.apartment = d.apartment
           ) as occupants
      from public.profiles d
     where d.account_status = 'pending'
     order by d.created_at desc;
end
$$;

revoke all on function public.demandes_en_attente() from public;
grant execute on function public.demandes_en_attente() to authenticated;


-- ------------------------------------------------------------
-- 5) La vue « Ma résidence »
--
--    Tout le monde voit qui habite quel bâtiment, sous la forme
--    « Prénom I. ». Le numéro d'appartement n'est renvoyé qu'à
--    l'admin et au syndic — l'interface le cachait déjà, la
--    base s'en charge maintenant aussi.
-- ------------------------------------------------------------
create or replace function public.vue_residence()
returns table (
  id              uuid,
  first_name      text,
  last_initial    text,
  building        text,
  apartment       text,
  co_resident_id  uuid
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_gestionnaire boolean;
begin
  if not public.is_approved() then
    raise exception 'Compte non validé';
  end if;

  select exists (
    select 1 from public.profiles
     where profiles.id = auth.uid()
       and profiles.role = any (array['admin', 'syndic'])
  ) into v_gestionnaire;

  return query
    select p.id, p.first_name, p.last_initial, p.building,
           case when v_gestionnaire then p.apartment else null end,
           p.co_resident_id
      from public.profiles p
     where p.account_status = 'approved'
     order by p.building, p.apartment nulls last, p.first_name;
end
$$;

revoke all on function public.vue_residence() from public;
grant execute on function public.vue_residence() to authenticated;


-- ============================================================
--  VÉRIFICATION
--
--  La première requête doit lister exactement les colonnes
--  autorisées. La seconde doit échouer : c'est le but.
-- ============================================================
select column_name
  from information_schema.column_privileges
 where table_schema = 'public'
   and table_name   = 'profiles'
   and grantee      = 'authenticated'
   and privilege_type = 'SELECT'
 order by column_name;
