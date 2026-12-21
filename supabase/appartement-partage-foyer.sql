-- ============================================================
--  Mon Harmonie — L'appartement se propage au co-résident
--
--  Quand deux comptes sont liés, celui dont l'appartement est
--  vide reprend celui de l'autre. Le foyer ne dépend alors plus
--  du lien entre comptes mais du logement lui-même, ce qui est
--  plus solide : si le lien saute, le partage des documents et
--  le vote unique tiennent toujours.
--
--  À exécuter APRÈS documents-partages-foyer.sql.
-- ============================================================


-- ------------------------------------------------------------
-- 1) Rouvrir une porte étroite dans le garde-fou
--
--    Depuis ce matin, personne ne peut modifier le profil d'un
--    autre — y compris la base elle-même quand elle synchronise
--    un foyer. On ajoute donc un laissez-passer valable le temps
--    d'une seule transaction, posé uniquement par la fonction de
--    synchronisation ci-dessous. Un client ne peut pas le poser :
--    l'API ne permet pas d'exécuter du SQL arbitraire.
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
  c_est_mon_profil boolean := (auth.uid() = old.id);
begin
  -- Synchronisation interne du foyer : on laisse passer.
  if coalesce(current_setting('harmonie.sync_foyer', true), '') = 'oui' then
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

  -- Le profil de quelqu'un d'autre : rien ne bouge.
  new := old;

  if actor_role in ('admin', 'syndic') then
    new.account_status := statut_demande;
  end if;
  new.co_resident_id := lien_demande;

  return new;
end
$$;


-- ------------------------------------------------------------
-- 2) La synchronisation
--
--    Elle ne remplit que ce qui est vide : elle n'écrase jamais
--    un appartement déjà saisi, et ne tranche donc pas à la
--    place de qui que ce soit en cas de désaccord.
-- ------------------------------------------------------------
create or replace function public.sync_appartement_foyer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_autre record;
begin
  if new.co_resident_id is null then
    return null;
  end if;

  select id, building, apartment into v_autre
    from public.profiles
   where id = new.co_resident_id;

  if not found then
    return null;
  end if;

  perform set_config('harmonie.sync_foyer', 'oui', true);

  -- Mon appartement est vide, celui du conjoint est rempli : je le reprends.
  if nullif(trim(coalesce(new.apartment, '')), '') is null
     and nullif(trim(coalesce(v_autre.apartment, '')), '') is not null then
    update public.profiles
       set apartment = v_autre.apartment,
           building  = coalesce(nullif(trim(coalesce(new.building, '')), ''), v_autre.building)
     where id = new.id;
  end if;

  -- Le cas inverse : c'est le conjoint qui n'a rien.
  if nullif(trim(coalesce(v_autre.apartment, '')), '') is null
     and nullif(trim(coalesce(new.apartment, '')), '') is not null then
    update public.profiles
       set apartment = new.apartment,
           building  = coalesce(nullif(trim(coalesce(v_autre.building, '')), ''), new.building)
     where id = v_autre.id;
  end if;

  perform set_config('harmonie.sync_foyer', '', true);
  return null;
end
$$;

drop trigger if exists sync_appartement_foyer_trg on public.profiles;
create trigger sync_appartement_foyer_trg
  after insert or update of co_resident_id, apartment, building on public.profiles
  for each row execute function public.sync_appartement_foyer();


-- ------------------------------------------------------------
-- 3) Rattraper les foyers déjà liés
--
--    Amelie, par exemple, n'a pas d'appartement saisi alors que
--    son compte est lié à celui de Hugo.
-- ------------------------------------------------------------
do $$
declare r record;
begin
  perform set_config('harmonie.sync_foyer', 'oui', true);

  for r in
    select vide.id, plein.apartment, plein.building
      from public.profiles vide
      join public.profiles plein on plein.id = vide.co_resident_id
     where nullif(trim(coalesce(vide.apartment, '')), '') is null
       and nullif(trim(coalesce(plein.apartment, '')), '') is not null
  loop
    update public.profiles
       set apartment = r.apartment,
           building  = coalesce(nullif(trim(coalesce(building, '')), ''), r.building)
     where id = r.id;
    raise notice 'Appartement % recopié sur un profil lié', r.apartment;
  end loop;

  perform set_config('harmonie.sync_foyer', '', true);
end
$$;


-- ============================================================
--  VÉRIFICATION — plus aucun appartement vide sur un compte lié
-- ============================================================
select p.first_name,
       p.building,
       p.apartment,
       public.household_key_for(p.id) as cle_du_foyer
  from public.profiles p
 where p.account_status = 'approved'
 order by cle_du_foyer, p.first_name;
