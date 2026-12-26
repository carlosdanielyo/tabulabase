-- Links externos em posts e profiles. Revise o schema antes de aplicar em produção.
-- A alteração é aditiva: preserva os registros existentes (default []), funções,
-- políticas RLS e grants. Não execute automaticamente pelo cliente.
-- Aceita HTTP e HTTPS para manter o contrato do frontend.
begin;

do $$
declare
  rel regclass;
  col_type oid;
begin
  if to_regclass('public.posts') is null or to_regclass('public.profiles') is null then
    raise exception 'Pré-requisito ausente: public.posts e public.profiles devem existir.';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.posts'::regclass and relrowsecurity)
     or not exists (select 1 from pg_class where oid = 'public.profiles'::regclass and relrowsecurity) then
    raise exception 'RLS deve estar habilitado em posts e profiles; migração interrompida sem alterar políticas.';
  end if;
  foreach rel in array array['public.posts'::regclass, 'public.profiles'::regclass] loop
    select atttypid into col_type from pg_attribute
      where attrelid = rel and attname = 'external_links' and not attisdropped;
    if col_type is not null and col_type <> 'jsonb'::regtype then
      raise exception '%.external_links existe com tipo diferente de jsonb.', rel;
    end if;
  end loop;
end $$;

create or replace function public.tabula_external_links_valid(links jsonb)
returns boolean
language plpgsql
immutable
strict
parallel safe
set search_path = pg_catalog
as $$
declare
  entry jsonb;
  label_value text;
  url_value text;
  host_value text;
  blocked_domain text;
begin
  if jsonb_typeof(links) <> 'array' or jsonb_array_length(links) > 5 then
    return false;
  end if;
  for entry in select value from jsonb_array_elements(links) as rows(value) loop
    if jsonb_typeof(entry) <> 'object'
       or (select count(*) from jsonb_object_keys(entry)) <> 2
       or not (entry ?& array['label', 'url'])
       or jsonb_typeof(entry -> 'label') <> 'string'
       or jsonb_typeof(entry -> 'url') <> 'string' then
      return false;
    end if;
    label_value := entry ->> 'label';
    url_value := entry ->> 'url';
    if btrim(label_value) = '' or char_length(label_value) > 100
       or label_value ~ '[[:cntrl:]]'
       or btrim(url_value) = '' or char_length(url_value) > 2048
       or url_value ~ '[[:space:][:cntrl:]]'
       or url_value !~* '^https?://[[:alnum:].-]+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'
       or url_value ~* '^https?://[^/?#]*@' then
      return false;
    end if;
    -- Normalize the host separately; only ASCII DNS names are accepted by the
    -- database. The client stores IDNs in their browser-normalized punycode.
    host_value := lower(split_part(split_part(regexp_replace(url_value, '^https?://', '', 'i'), '/', 1), '?', 1));
    host_value := split_part(split_part(host_value, '#', 1), ':', 1);
    host_value := regexp_replace(host_value, '[.]+$', '');
    if host_value = '' or host_value COLLATE "C" !~ '^[a-z0-9.-]+$' then return false; end if;
    foreach blocked_domain in array array['xvideos.com', 'xhamster.com', 'xnxx.com', 'pornhub.com', 'redtube.com', 'youporn.com', 'snapdo.com', 'livejasmin.com', 'youjizz.com', 'tube8.com', 'dmm.co.jp', 'cam4.com', 'hardsextube.com', 'e-hentai.org', 'beeg.com', '2ch.net', 'kickass.to', 'myfreecams.com', 'imagefap.com', 'chaturbate.com', '4chan.org', 'drtuber.com', 'adnxs.com', 'webalta.ru', 'abril.com.br', 'lxxx.com', 'largeporntube.com', 'adultfriendfinder.com', 'porn.com', 'perfectgirls.com', 'xtube.com', 'nuvid.com', 'nudevista.com', 'video-one.com', 'porntube.com', 'bravotube.com', 'yourlust.com', 'fucked-tube.com', 'spankwire.com', 'adam4adam.com', 'motherless.com', 'pornerbros.com', 'batepapo.uol.com.br', '4tube.com', 'sunporno.com', 'eroprofile.com', 'say-move.org', 'streamcloud.eu', 'pornmd.com', 'keezmovies.com', 'h2porn.com', 'contenko.com', 'xhamstercams.com', 'pornhublive.com', 'ryushare.com', 'alphaporno.com', 'anysex.com', 'adult-empire.com', 'brazzers.com', 'sambaporno.com', 'claro-search.com', 'tubegalore.com', 'videosexarchive.com', 'exhentai.org', 'tnaflix.com', 'redtubelive.com', 'vporn.com', 'fakku.net', 'anitube.se', 'pornoxo.com', 'freeones.com', 'youjizzlive.com', 'petardas.com', 'woozworld.com', 'literotica.com', 'dojki.com', 'manhunt.net', 'ashemaletube.com', 'ultrasurf.us', 'gayromeo.com', 'liveinternet.ru', 'roulettebotplus.com', 'xn--pornshara-n5a.com'] loop
      if host_value = blocked_domain or right(host_value, length(blocked_domain) + 1) = '.' || blocked_domain then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end;
$$;

alter table public.posts add column if not exists external_links jsonb not null default '[]'::jsonb;
alter table public.profiles add column if not exists external_links jsonb not null default '[]'::jsonb;
alter table public.posts alter column external_links set default '[]'::jsonb;
alter table public.profiles alter column external_links set default '[]'::jsonb;
update public.posts set external_links = '[]'::jsonb where external_links is null;
update public.profiles set external_links = '[]'::jsonb where external_links is null;
alter table public.posts alter column external_links set not null;
alter table public.profiles alter column external_links set not null;

-- Recreate our named constraints when necessary so a previously-applied,
-- weaker profile-only check cannot silently bypass the shared validator.
do $$
declare
  rel regclass;
  constraint_name text;
  definition text;
begin
  foreach rel in array array['public.posts'::regclass, 'public.profiles'::regclass] loop
    constraint_name := case when rel = 'public.posts'::regclass then 'posts_external_links_valid_check' else 'profiles_external_links_valid_check' end;
    select pg_get_constraintdef(oid) into definition from pg_constraint where conrelid = rel and conname = constraint_name;
    if definition is not null and position('tabula_external_links_valid' in definition) = 0 then
      execute format('alter table %s drop constraint %I', rel, constraint_name);
      definition := null;
    end if;
    if definition is null then
      execute format('alter table %s add constraint %I check (external_links is not null and public.tabula_external_links_valid(external_links)) not valid', rel, constraint_name);
    end if;
    execute format('alter table %s validate constraint %I', rel, constraint_name);
  end loop;
end $$;

commit;
