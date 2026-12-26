-- Read-only SQL assertions for supabase-external-links-migration.sql.
-- Run against a disposable/staging Supabase DB after applying the migration twice.
-- This script performs no INSERT/UPDATE/DELETE and rolls back its transaction.

begin;

do $$
declare
  sample_valid jsonb := '[{"label":"YouTube","url":"https://youtube.com/@tabula"}]'::jsonb;
  five_valid jsonb := '[{"label":"A","url":"https://a.example"},{"label":"B","url":"https://b.example"},{"label":"C","url":"https://c.example"},{"label":"D","url":"https://d.example"},{"label":"E","url":"https://e.example"}]'::jsonb;
  bad_long_label jsonb := jsonb_build_array(jsonb_build_object('label', repeat('x', 101), 'url', 'https://example.com'));
  bad_long_url jsonb := jsonb_build_array(jsonb_build_object('label', 'Site', 'url', 'https://example.com/' || repeat('x', 2041)));
  rel text;
begin
  if not public.tabula_external_links_valid('[]'::jsonb)
     or not public.tabula_external_links_valid(sample_valid)
     or not public.tabula_external_links_valid(five_valid) then
    raise exception 'Validator rejeitou conjunto vazio ou links válidos.';
  end if;

  if public.tabula_external_links_valid('null'::jsonb)
     or public.tabula_external_links_valid('{}'::jsonb)
     or public.tabula_external_links_valid('["https://example.com"]'::jsonb)
     or public.tabula_external_links_valid('[{"label":"x"}]'::jsonb)
     or public.tabula_external_links_valid('[{"label":"x","url":"https://example.com","extra":"x"}]'::jsonb)
     or public.tabula_external_links_valid('[{"label":" ","url":"https://example.com"}]'::jsonb)
     or public.tabula_external_links_valid('[{"label":"x","url":"javascript:alert(1)"}]'::jsonb)
     or not public.tabula_external_links_valid('[{"label":"HTTP","url":"http://example.com"}]'::jsonb)
     or public.tabula_external_links_valid(bad_long_label)
     or public.tabula_external_links_valid(bad_long_url)
     or public.tabula_external_links_valid(five_valid || '[{"label":"F","url":"https://f.example"}]'::jsonb) then
    raise exception 'Validator aceitou payload inválido.';
  end if;

  foreach rel in array array['public.posts', 'public.profiles'] loop
    if not exists (
      select 1 from pg_attribute
      where attrelid = to_regclass(rel) and attname = 'external_links'
        and atttypid = 'jsonb'::regtype and attnotnull and not attisdropped
    ) then
      raise exception 'external_links deve ser jsonb NOT NULL em %.', rel;
    end if;
    if not exists (
      select 1 from pg_attrdef d
      join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = to_regclass(rel) and a.attname = 'external_links'
        and position('[]' in pg_get_expr(d.adbin, d.adrelid)) > 0
    ) then
      raise exception 'external_links deve ter DEFAULT [] em %.', rel;
    end if;
    if not exists (select 1 from pg_class where oid = to_regclass(rel) and relrowsecurity) then
      raise exception 'RLS foi desabilitado em %.', rel;
    end if;
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.posts'::regclass and conname = 'posts_external_links_valid_check' and convalidated
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass and conname = 'profiles_external_links_valid_check' and convalidated
  ) then
    raise exception 'Constraints de links ausentes ou não validadas.';
  end if;
end;
$$;

rollback;
