-- Teste de integração SQL independente; execute após supabase-profile-migration.sql
-- em uma cópia/staging Supabase com ON_ERROR_STOP. Não altera dados.
begin;

-- Avalia os predicados efetivos (lidos do catálogo) sobre linhas sintéticas;
-- não insere/edita objetos nem dados.
create or replace function pg_temp.test_policy_expr(expr text, bucket text, object_name text)
returns boolean
language plpgsql
as $$
declare
  result boolean;
begin
  execute format(
    'select coalesce((%s), false) from (values ($1::text, $2::text)) as candidate(bucket_id, name)',
    expr
  ) into result using bucket, object_name;
  return result;
end;
$$;

do $$
declare
  profile_rel oid := to_regclass('public.profiles');
  constraint_def text;
  expected_policies text[] := array[
    'tabulabase avatars public read',
    'tabulabase avatars owner insert',
    'tabulabase avatars owner update',
    'tabulabase avatars owner delete',
    'tabulabase avatars guard insert owner path',
    'tabulabase avatars guard update owner path',
    'tabulabase avatars guard delete owner path',
    'tabulabase profile owner insert',
    'tabulabase profile owner update',
    'tabulabase profile guard insert owner',
    'tabulabase profile guard update owner',
    'tabulabase profile guard delete owner'
  ];
  policy_name text;
  public_read text;
  insert_check text;
  update_using text;
  update_check text;
  delete_using text;
  owner_id constant text := '11111111-1111-4111-8111-111111111111';
  other_id constant text := '22222222-2222-4222-8222-222222222222';
  owner_path constant text := '11111111-1111-4111-8111-111111111111/01234567-89ab-cdef-0123-456789abcdef.webp';
begin
  if profile_rel is null then raise exception 'FAIL: public.profiles não existe'; end if;
  if not exists (
    select 1 from pg_attribute where attrelid = profile_rel and attname = 'bio'
      and atttypid = 'text'::regtype and not attisdropped
  ) then raise exception 'FAIL: bio text ausente'; end if;
  if not exists (
    select 1 from pg_attribute where attrelid = profile_rel and attname = 'avatar_path'
      and atttypid = 'text'::regtype and not attisdropped
  ) then raise exception 'FAIL: avatar_path text ausente'; end if;

  select pg_get_constraintdef(oid) into constraint_def from pg_constraint
  where conrelid = profile_rel and conname = 'profiles_bio_max_500_check'
    and contype = 'c' and convalidated;
  if constraint_def is null or constraint_def not ilike '%char_length(bio) <= 500%'
     or constraint_def not ilike '%bio IS NULL%' then
    raise exception 'FAIL: constraint bio <= 500 ausente ou incorreta: %', constraint_def;
  end if;

  select pg_get_constraintdef(oid) into constraint_def from pg_constraint
  where conrelid = profile_rel and conname = 'profiles_avatar_path_owner_uuid_webp_check'
    and contype = 'c' and convalidated;
  if constraint_def is null or constraint_def not ilike '%avatar_path%'
     or constraint_def not ilike '%[.]webp%' then
    raise exception 'FAIL: constraint de caminho do avatar ausente ou incorreta: %', constraint_def;
  end if;

  if not exists (
    select 1 from storage.buckets
    where id = 'tabulabase-avatars' and name = 'tabulabase-avatars'
      and public is true and file_size_limit = 2097152
      and allowed_mime_types = array['image/webp']::text[]
  ) then raise exception 'FAIL: bucket não corresponde a público/2 MiB/WebP'; end if;

  foreach policy_name in array expected_policies loop
    if not exists (
      select 1 from pg_policies
      where schemaname = case when policy_name like 'tabulabase avatars %' then 'storage' else 'public' end
        and tablename = case when policy_name like 'tabulabase avatars %' then 'objects' else 'profiles' end
        and policyname = policy_name
    ) then raise exception 'FAIL: política ausente: %', policy_name; end if;
  end loop;

  if (select count(*) from pg_policies
      where schemaname = 'storage' and tablename = 'objects'
        and policyname like 'tabulabase avatars guard %' and permissive = 'RESTRICTIVE') <> 3 then
    raise exception 'FAIL: guardas RESTRICTIVE do Storage ausentes/incorretas';
  end if;
  if exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'tabulabase avatars guard read scope'
  ) then raise exception 'FAIL: guarda SELECT antiga e global ainda existe'; end if;

  select qual into public_read from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'tabulabase avatars public read';
  if public_read is null then raise exception 'FAIL: política de leitura pública ausente'; end if;
  if not pg_temp.test_policy_expr(public_read, 'tabulabase-avatars', owner_path)
     or pg_temp.test_policy_expr(public_read, 'other-existing-bucket', owner_path) then
    raise exception 'FAIL: leitura pública não está restrita ao bucket de avatares';
  end if;

  select with_check into insert_check from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'tabulabase avatars guard insert owner path';
  select qual, with_check into update_using, update_check from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'tabulabase avatars guard update owner path';
  select qual into delete_using from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'tabulabase avatars guard delete owner path';
  if insert_check is null or update_using is null or update_check is null or delete_using is null then
    raise exception 'FAIL: predicados storage guard incompletos';
  end if;

  -- Avalia os predicados catalogados com um JWT sintético, sem tocar storage.objects.
  perform set_config('request.jwt.claim.sub', owner_id, true);
  if not pg_temp.test_policy_expr(insert_check, 'other-existing-bucket', 'not/our/path') then
    raise exception 'FAIL: INSERT restrictive não é neutro em bucket alheio';
  end if;
  if not pg_temp.test_policy_expr(insert_check, 'tabulabase-avatars', owner_path) then
    raise exception 'FAIL: INSERT do dono e path válido foi bloqueado';
  end if;
  if pg_temp.test_policy_expr(insert_check, 'tabulabase-avatars', other_id || '/01234567-89ab-cdef-0123-456789abcdef.webp')
     or pg_temp.test_policy_expr(insert_check, 'tabulabase-avatars', owner_id || '/not-a-uuid.webp') then
    raise exception 'FAIL: INSERT aceita path alheio ou formato inválido';
  end if;

  if not pg_temp.test_policy_expr(update_using, 'other-existing-bucket', 'not/our/path') then
    raise exception 'FAIL: UPDATE USING não é neutro em bucket alheio';
  end if;
  if not pg_temp.test_policy_expr(update_using, 'tabulabase-avatars', owner_path) then
    raise exception 'FAIL: UPDATE USING bloqueou a linha antiga do dono';
  end if;
  if pg_temp.test_policy_expr(update_using, 'tabulabase-avatars', other_id || '/01234567-89ab-cdef-0123-456789abcdef.webp') then
    raise exception 'FAIL: UPDATE USING permite mover linha alheia para fora do bucket';
  end if;

  if not pg_temp.test_policy_expr(update_check, 'other-existing-bucket', 'not/our/path') then
    raise exception 'FAIL: UPDATE WITH CHECK não é neutro em bucket alheio';
  end if;
  if not pg_temp.test_policy_expr(update_check, 'tabulabase-avatars', owner_path) then
    raise exception 'FAIL: UPDATE WITH CHECK rejeita destino próprio válido';
  end if;
  if pg_temp.test_policy_expr(update_check, 'tabulabase-avatars', other_id || '/01234567-89ab-cdef-0123-456789abcdef.webp')
     or pg_temp.test_policy_expr(update_check, 'tabulabase-avatars', owner_id || '/not-a-uuid.webp') then
    raise exception 'FAIL: UPDATE WITH CHECK aceita destino de outro dono ou formato inválido';
  end if;
  -- Para mudança de bucket, as duas pontas precisam passar: um não-dono não pode
  -- tirar avatar alheio (USING) nem inserir destino no bucket reservado (CHECK).
  if pg_temp.test_policy_expr(update_using, 'tabulabase-avatars', other_id || '/01234567-89ab-cdef-0123-456789abcdef.webp')
     or pg_temp.test_policy_expr(update_check, 'tabulabase-avatars', other_id || '/01234567-89ab-cdef-0123-456789abcdef.webp') then
    raise exception 'FAIL: mudança entre buckets pode contornar validação do dono';
  end if;

  if not pg_temp.test_policy_expr(delete_using, 'other-existing-bucket', 'not/our/path')
     or not pg_temp.test_policy_expr(delete_using, 'tabulabase-avatars', owner_path) then
    raise exception 'FAIL: DELETE não é neutro fora do bucket ou bloqueia o dono';
  end if;
  if pg_temp.test_policy_expr(delete_using, 'tabulabase-avatars', other_id || '/01234567-89ab-cdef-0123-456789abcdef.webp') then
    raise exception 'FAIL: DELETE permite apagar avatar de outro dono';
  end if;

  if (select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'profiles'
        and policyname like 'tabulabase profile guard %' and permissive = 'RESTRICTIVE') <> 3 then
    raise exception 'FAIL: guardas RESTRICTIVE de profiles ausentes/incorretas';
  end if;

  -- Validação positiva/negativa do padrão de path, sem inserir objetos ou dados.
  if not ('11111111-1111-4111-8111-111111111111/01234567-89ab-cdef-0123-456789abcdef.webp'
          ~ '^11111111-1111-4111-8111-111111111111/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$')
     or ('11111111-1111-4111-8111-111111111111/../other.webp'
          ~ '^11111111-1111-4111-8111-111111111111/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$') then
    raise exception 'FAIL: validação do padrão <uid>/<uuid>.webp';
  end if;
end;
$$;

rollback;
