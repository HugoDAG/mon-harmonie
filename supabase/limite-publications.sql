-- ============================================================
--  Mon Harmonie — Limiter l'inondation du fil
--
--  Rien n'empêchait un résident fâché, ou un compte dont le mot
--  de passe a fuité, de publier cent messages d'affilée.
--
--  La limite est posée dans la base, seule façon qu'elle soit
--  infranchissable : une limite côté application se contourne
--  en appelant l'API directement.
--
--  Les COMMENTAIRES ne sont pas limités : répondre à un
--  signalement ou poursuivre une discussion doit rester libre.
--
--  Les seuils sont larges pour un usage normal — on peut
--  déposer cinq signalements d'affilée — et serrés pour une
--  inondation. Ils se changent en modifiant les deux nombres
--  ci-dessous.
--
--  À exécuter dans Supabase → SQL Editor.
-- ============================================================

create or replace function public.limite_publications()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  par_dix_minutes constant int := 5;
  par_jour        constant int := 25;
  recent int;
  journalier int;
begin
  select count(*) into recent
    from public.posts
   where user_id = new.user_id
     and created_at > now() - interval '10 minutes';

  if recent >= par_dix_minutes then
    raise exception
      'Vous avez publié % messages en dix minutes. Patientez un moment avant le suivant.',
      recent
      using errcode = 'P0001';
  end if;

  select count(*) into journalier
    from public.posts
   where user_id = new.user_id
     and created_at > now() - interval '24 hours';

  if journalier >= par_jour then
    raise exception
      'Vous avez publié % messages aujourd''hui, c''est la limite quotidienne. Reprenez demain.',
      journalier
      using errcode = 'P0001';
  end if;

  return new;
end
$$;

drop trigger if exists limite_publications_trg on public.posts;
create trigger limite_publications_trg
  before insert on public.posts
  for each row execute function public.limite_publications();


-- ------------------------------------------------------------
--  Un index pour que le comptage reste instantané quand le fil
--  aura grossi.
-- ------------------------------------------------------------
create index if not exists posts_auteur_date
  on public.posts (user_id, created_at desc);


-- ============================================================
--  VÉRIFICATION : le déclencheur est en place
-- ============================================================
select tgname as declencheur
  from pg_trigger
 where tgrelid = 'public.posts'::regclass
   and not tgisinternal
 order by tgname;
