-- ============================================================
--  Mon Harmonie — Le profil d'autrui devient intouchable
--
--  Jusqu'ici, la règle « Conseil gère les profils » autorisait
--  syndic, admin ET conseil à modifier n'importe quel profil,
--  sans aucune condition sur le résultat. Le rôle et le statut
--  étaient protégés par le garde-fou de novembre, mais le nom,
--  le bâtiment et l'appartement de n'importe qui restaient
--  réécrivables.
--
--  Désormais : personne ne peut réécrire le profil d'un autre,
--  pas même le conseil, pas même l'administrateur. La seule
--  exception est la validation d'une inscription, qui ne touche
--  qu'au statut du compte.
--
--  À exécuter dans Supabase → SQL Editor.
-- ============================================================


-- ------------------------------------------------------------
-- 1) Qui a le droit de lancer une modification
--
--    Le conseil sort de la liste : dans l'application, seule la
--    validation des inscriptions touche au profil d'autrui, et
--    elle est réservée à l'admin et au syndic.
-- ------------------------------------------------------------
drop policy if exists "Conseil gère les profils" on public.profiles;
drop policy if exists "Admin et syndic gerent les profils" on public.profiles;

create policy "Admin et syndic valident les inscriptions"
  on public.profiles for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
       where p.id = auth.uid()
         and p.role = any (array['syndic', 'admin'])
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
       where p.id = auth.uid()
         and p.role = any (array['syndic', 'admin'])
    )
  );


-- ------------------------------------------------------------
-- 2) Et ce qu'ils ont le droit de changer
--
--    Une règle d'accès dit qui peut écrire, pas quelles
--    colonnes. C'est donc le garde-fou qui s'en charge : sur le
--    profil de quelqu'un d'autre, tout revient à sa valeur
--    précédente, sauf le statut du compte.
--
--    co_resident_id reste modifiable : c'est le champ par
--    lequel deux comptes d'un même foyer se lient, et seules
--    les fonctions d'inscription et de suppression de compte y
--    touchent. Les règles ci-dessus empêchent déjà un résident
--    ordinaire de modifier la ligne d'un voisin.
-- ------------------------------------------------------------
create or replace function public.profiles_guard_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role     text;
  statut_demande text := new.account_status;
  lien_demande   uuid := new.co_resident_id;
  c_est_mon_profil boolean := (auth.uid() = old.id);
begin
  select coalesce(role, '') into actor_role
    from public.profiles
   where id = auth.uid();
  actor_role := coalesce(actor_role, '');

  if c_est_mon_profil then
    -- Son propre profil : tout est modifiable, sauf se donner un
    -- rôle ou valider soi-même son compte.
    if actor_role <> 'admin' then
      new.role := old.role;
    end if;
    if actor_role not in ('admin', 'syndic') then
      new.account_status := old.account_status;
    end if;
    return new;
  end if;

  -- Le profil de quelqu'un d'autre : rien ne bouge.
  new := old;

  -- Seule exception : valider ou refuser une inscription.
  if actor_role in ('admin', 'syndic') then
    new.account_status := statut_demande;
  end if;

  -- Et le lien de co-résidence, posé par les fonctions
  -- d'inscription et de suppression de compte.
  new.co_resident_id := lien_demande;

  return new;
end
$$;

drop trigger if exists profiles_guard_privileges_trg on public.profiles;
create trigger profiles_guard_privileges_trg
  before update on public.profiles
  for each row execute function public.profiles_guard_privileges();


-- ------------------------------------------------------------
-- 3) Les options d'un sondage n'appartiennent qu'à son auteur
--
--    « Créer options » n'exigeait que d'être connecté : un
--    résident pouvait ajouter une réponse au sondage d'un autre,
--    même après les premiers votes.
-- ------------------------------------------------------------
drop policy if exists "Créer options" on public.poll_options;
drop policy if exists "L auteur cree les options de son sondage" on public.poll_options;

create policy "L auteur cree les options de son sondage"
  on public.poll_options for insert
  to authenticated
  with check (
    exists (
      select 1 from public.posts
       where posts.id = poll_options.post_id
         and posts.user_id = auth.uid()
    )
  );


-- ============================================================
--  VÉRIFICATION
-- ============================================================
select tablename, cmd as operation, policyname
  from pg_policies
 where schemaname = 'public'
   and tablename in ('profiles', 'poll_options')
 order by tablename, cmd, policyname;
