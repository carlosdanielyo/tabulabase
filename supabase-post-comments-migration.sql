-- Tabulabase: comentários públicos seguros.
-- Aplique após supabase-schema.sql em uma cópia/staging Supabase primeiro.
-- A migração é aditiva/idempotente; não remove nem altera dados existentes.
-- Nenhuma moderação automática é infalível: o filtro complementa, não substitui,
-- denúncia/revisão humana. O trigger do banco é a autoridade, não o navegador.

begin;

do $$
declare
  posts_rel oid := to_regclass('public.posts');
begin
  if posts_rel is null then
    raise exception 'Pré-requisito ausente: public.posts. Aplique o schema-base primeiro.';
  end if;
  if not exists (
    select 1 from pg_attribute
    where attrelid = posts_rel and attname = 'id' and atttypid = 'uuid'::regtype
      and not attisdropped
  ) then
    raise exception 'public.posts.id deve existir e ser uuid.';
  end if;
  if not (select relrowsecurity from pg_class where oid = posts_rel) then
    raise exception 'RLS deve estar habilitado em public.posts antes da migração.';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'Pré-requisito ausente: auth.users do Supabase.';
  end if;
end $$;

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  user_id uuid not null,
  parent_id uuid,
  body text not null,
  created_at timestamptz not null default now(),
  constraint post_comments_post_fk foreign key (post_id)
    references public.posts(id) on delete cascade,
  constraint post_comments_user_fk foreign key (user_id)
    references auth.users(id) on delete cascade,
  constraint post_comments_id_post_unique unique (id, post_id),
  constraint post_comments_parent_same_post_fk foreign key (parent_id, post_id)
    references public.post_comments(id, post_id) on delete cascade,
  constraint post_comments_body_length_check check (
    char_length(body) between 1 and 1000 and body ~ '[^[:space:]]'
  )
);

-- Se já existia uma tabela de mesmo nome, pare sem tentar reinterpretar ou
-- sobrescrever silenciosamente sua estrutura/dados.
do $$
declare
  rel oid := to_regclass('public.post_comments');
  column_name text;
  expected_type regtype;
begin
  foreach column_name in array array['id','post_id','user_id','parent_id','body','created_at'] loop
    expected_type := case column_name
      when 'id' then 'uuid'::regtype
      when 'post_id' then 'uuid'::regtype
      when 'user_id' then 'uuid'::regtype
      when 'parent_id' then 'uuid'::regtype
      when 'body' then 'text'::regtype
      else 'timestamptz'::regtype
    end;
    if not exists (
      select 1 from pg_attribute
      where attrelid = rel and attname = column_name and atttypid = expected_type
        and not attisdropped
    ) then
      raise exception 'public.post_comments.%. ausente ou tipo inesperado; migração interrompida.', column_name;
    end if;
  end loop;
end $$;

-- Ensure important constraints exist for previously-created compatible tables;
-- constraints are additive and validated, never dropped/replaced.
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass and conname = 'post_comments_post_fk') then
    alter table public.post_comments add constraint post_comments_post_fk
      foreign key (post_id) references public.posts(id) on delete cascade not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass and conname = 'post_comments_user_fk') then
    alter table public.post_comments add constraint post_comments_user_fk
      foreign key (user_id) references auth.users(id) on delete cascade not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass and conname = 'post_comments_id_post_unique') then
    alter table public.post_comments add constraint post_comments_id_post_unique unique (id, post_id);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass and conname = 'post_comments_parent_same_post_fk') then
    alter table public.post_comments add constraint post_comments_parent_same_post_fk
      foreign key (parent_id, post_id) references public.post_comments(id, post_id) on delete cascade not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass and conname = 'post_comments_body_length_check') then
    alter table public.post_comments add constraint post_comments_body_length_check
      check (char_length(body) between 1 and 1000 and body ~ '[^[:space:]]') not valid;
  end if;
  alter table public.post_comments validate constraint post_comments_post_fk;
  alter table public.post_comments validate constraint post_comments_user_fk;
  alter table public.post_comments validate constraint post_comments_parent_same_post_fk;
  alter table public.post_comments validate constraint post_comments_body_length_check;
end $$;

-- Normalize required column guarantees for a compatible pre-existing table. These
-- statements do not rewrite values; existing NULLs make the whole transaction fail.
alter table public.post_comments alter column id set default gen_random_uuid();
alter table public.post_comments alter column created_at set default now();
alter table public.post_comments alter column id set not null;
alter table public.post_comments alter column post_id set not null;
alter table public.post_comments alter column user_id set not null;
alter table public.post_comments alter column body set not null;
alter table public.post_comments alter column created_at set not null;

do $$
declare
  primary_def text;
begin
  select pg_get_constraintdef(oid) into primary_def
    from pg_constraint where conrelid = 'public.post_comments'::regclass and contype = 'p';
  if primary_def is null then
    alter table public.post_comments add constraint post_comments_pkey primary key (id);
  elsif primary_def not ilike 'PRIMARY KEY (id)' then
    raise exception 'public.post_comments já tem uma PK incompatível: %', primary_def;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass
                 and contype = 'u' and pg_get_constraintdef(oid) ilike 'UNIQUE (id, post_id)') then
    raise exception 'Constraint UNIQUE (id, post_id) ausente ou incompatível.';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass
                 and conname = 'post_comments_post_fk' and contype = 'f' and convalidated
                 and pg_get_constraintdef(oid) ilike '%FOREIGN KEY (post_id)%posts(id)%ON DELETE CASCADE%') then
    raise exception 'FK post_comments_post_fk ausente ou incompatível.';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass
                 and conname = 'post_comments_user_fk' and contype = 'f' and convalidated
                 and pg_get_constraintdef(oid) ilike '%FOREIGN KEY (user_id)%users(id)%ON DELETE CASCADE%') then
    raise exception 'FK post_comments_user_fk ausente ou incompatível.';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass
                 and conname = 'post_comments_parent_same_post_fk' and contype = 'f' and convalidated
                 and pg_get_constraintdef(oid) ilike '%FOREIGN KEY (parent_id, post_id)%post_comments(id, post_id)%ON DELETE CASCADE%') then
    raise exception 'FK composta post_comments_parent_same_post_fk ausente ou incompatível.';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass
                 and conname = 'post_comments_body_length_check' and contype = 'c' and convalidated
                 and pg_get_constraintdef(oid) ilike '%char_length(body)%1000%'
                 and pg_get_constraintdef(oid) ilike '%body ~%[:space:]%') then
    raise exception 'CHECK post_comments_body_length_check ausente ou incompatível.';
  end if;
end $$;

create index if not exists post_comments_post_created_idx
  on public.post_comments(post_id, created_at, id);
create index if not exists post_comments_parent_idx
  on public.post_comments(parent_id) where parent_id is not null;

create or replace function public.tabula_comment_normalize(input_body text)
returns text
language plpgsql
immutable
parallel safe
set search_path = pg_catalog
as $$
declare
  decomposed text;
  normalized text := '';
  character text;
  codepoint integer;
  i integer;
  separator boolean;
begin
  if input_body is null then return ''; end if;
  -- Avoid relying on locale-dependent Unicode character classes: PostgreSQL 17
  -- NFKD handles decomposition, then codepoint ranges cover combining marks,
  -- control/format/space and symbol blocks. Symbols/formats are token boundaries
  -- (not deleted), so nude + emoji/ZWSP + suffix cannot evade token detection.
  decomposed := lower(normalize(input_body, NFKD));
  for i in 1..char_length(decomposed) loop
    character := substr(decomposed, i, 1);
    codepoint := ascii(character);
    if codepoint between 768 and 879 -- U+0300..U+036F combining marks
       or codepoint between 6832 and 6911 -- U+1AB0..U+1AFF
       or codepoint between 7616 and 7679 -- U+1DC0..U+1DFF
       or codepoint between 8400 and 8447 -- U+20D0..U+20FF
       or codepoint between 65056 and 65071 then -- U+FE20..U+FE2F
      continue;
    end if;
    separator := codepoint <= 31 or codepoint between 127 and 159
      or codepoint = 173 or codepoint = 1564 or codepoint = 6158
      or codepoint between 1536 and 1541 or codepoint = 1757 or codepoint = 1807
      or codepoint between 2192 and 2193 or codepoint = 2274
      or codepoint between 8203 and 8207 or codepoint between 8232 and 8233
      or codepoint between 8234 and 8238 or codepoint between 8288 and 8292
      or codepoint between 8294 and 8303 or codepoint = 65279
      or codepoint between 65529 and 65531 or codepoint = 917505 or codepoint between 917536 and 917631
      or codepoint = 69821 or codepoint = 69837
      or codepoint between 78896 and 78911 or codepoint between 113824 and 113827
      or codepoint between 119155 and 119162
      or codepoint between 32 and 32 or codepoint between 160 and 160
      or codepoint between 8192 and 8202 or codepoint between 8239 and 8239
      or codepoint = 8287 or codepoint = 12288
      -- Symbol blocks (including supplementary emoji), plus compatibility punctuation.
      or codepoint between 162 and 169 or codepoint between 172 and 174
      or codepoint between 176 and 177 or codepoint = 180
      or codepoint between 182 and 184 or codepoint = 215 or codepoint = 247
      or codepoint between 8192 and 8303 or codepoint between 8352 and 8399
      or codepoint between 8448 and 8527 or codepoint between 8592 and 11263
      or codepoint between 11776 and 11903 or codepoint between 12289 and 12351
      or codepoint between 12544 and 13311 or codepoint between 19904 and 19967
      or codepoint between 65024 and 65039 or codepoint between 65040 and 65055
      or codepoint between 65072 and 65103 or codepoint between 65281 and 65312
      or codepoint between 65339 and 65344 or codepoint between 65371 and 65381
      or codepoint between 65504 and 65510 or codepoint between 65512 and 65518
      or codepoint between 126976 and 129791 or codepoint between 129792 and 131071
      or character ~ '[[:punct:][:space:][:cntrl:]]';
    normalized := normalized || case when separator then ' ' else character end;
  end loop;
  return btrim(regexp_replace(normalized, ' +', ' ', 'g'));
end;
$$;

revoke all on function public.tabula_comment_normalize(text) from public;
grant execute on function public.tabula_comment_normalize(text) to anon, authenticated;

create or replace function public.tabula_comment_body_allowed(input_body text)
returns boolean
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, public
as $$
declare
  normalized text;
begin
  if input_body is null or char_length(input_body) < 1 or char_length(input_body) > 1000 then
    return false;
  end if;
  normalized := public.tabula_comment_normalize(input_body);
  if normalized = '' then return false; end if;

  return normalized !~ '(^| )(puta|puto|arrombado|arrombada|babaca|imbecil|idiota|retardado|retardada|viado|veado)( |$)'
     and normalized !~ '(^| )(caralho|porra|merda|foda|fodase|foder|fodendo|fodido|fodida|fudendo|fudido|fudida)( |$)'
     and normalized !~ '(^| )(sexo|transar|transa|transando|transou|penis|vagina|vulva|buceta|clitoris|boquete|masturbar|masturbacao|gozar|gozando|gozada|tesao|nude|nudes|punheta|siririca|ejacular|ejaculacao)( |$)'
     and normalized !~ '(^| )(filho da puta|filha da puta|vai tomar no cu|tomar no cu|vai se foder|vai foder|foda se|puta que pariu|vai pra puta que pariu|vai para puta que pariu|quero te comer|me chupa|me mama|senta na minha cara|manda nude|manda nudes|manda foto pelada|manda foto pelado|manda foto da buceta|manda foto do pau|me mostra a buceta)( |$)';
end;
$$;

revoke all on function public.tabula_comment_body_allowed(text) from public;
grant execute on function public.tabula_comment_body_allowed(text) to anon, authenticated;

create or replace function public.tabula_guard_post_comment()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  cursor_id uuid;
  visited uuid[];
  ancestor_depth integer := 0;
  is_cycle boolean := false;
begin
  if not public.tabula_comment_body_allowed(new.body) then
    raise exception using errcode = '23514', message = 'Pode não mano';
  end if;

  if auth.uid() is not null and new.user_id is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'Comentário deve pertencer à conta autenticada.';
  end if;

  if tg_op = 'INSERT' then
    -- Never trust client-supplied timestamps.
    new.created_at := transaction_timestamp();
  else
    if new.id is distinct from old.id or new.post_id is distinct from old.post_id
       or new.user_id is distinct from old.user_id or new.created_at is distinct from old.created_at then
      raise exception using errcode = '42501', message = 'Campos de identidade do comentário são imutáveis.';
    end if;
  end if;

  if new.parent_id is not null then
    cursor_id := new.parent_id;
    visited := array[]::uuid[];
    while cursor_id is not null loop
      if cursor_id = new.id or cursor_id = any(visited) then
        is_cycle := true;
        exit;
      end if;
      ancestor_depth := ancestor_depth + 1;
      if ancestor_depth > 20 then
        raise exception using errcode = '23514', message = 'Profundidade máxima de respostas atingida.';
      end if;
      visited := array_append(visited, cursor_id);
      select pc.parent_id into cursor_id
        from public.post_comments pc
       where pc.id = cursor_id and pc.post_id = new.post_id;
      if not found then exit; end if; -- The composite FK reports a missing/mismatched parent.
    end loop;
  end if;
  if is_cycle then
    raise exception using errcode = '23514', message = 'Comentário não pode criar uma resposta circular.';
  end if;
  return new;
end;
$$;
revoke all on function public.tabula_guard_post_comment() from public, anon, authenticated;

drop trigger if exists tabula_post_comments_guard on public.post_comments;
create trigger tabula_post_comments_guard
before insert or update on public.post_comments
for each row execute function public.tabula_guard_post_comment();

alter table public.post_comments enable row level security;

drop policy if exists tabula_post_comments_public_read on public.post_comments;
create policy tabula_post_comments_public_read on public.post_comments
  as permissive for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_comments.post_id));

drop policy if exists tabula_post_comments_owner_insert on public.post_comments;
create policy tabula_post_comments_owner_insert on public.post_comments
  as permissive for insert to authenticated with check (auth.uid() = user_id);
-- A restritiva continua valendo mesmo se outra policy permissiva antiga/ampla existir.
drop policy if exists tabula_post_comments_owner_insert_guard on public.post_comments;
create policy tabula_post_comments_owner_insert_guard on public.post_comments
  as restrictive for insert to authenticated with check (auth.uid() is not null and auth.uid() = user_id);

revoke all on table public.post_comments from public, anon, authenticated;
grant select on table public.post_comments to anon, authenticated;
grant insert on table public.post_comments to authenticated;
-- Intencionalmente sem UPDATE/DELETE: comentários são imutáveis para clientes.

create or replace function public.tabula_comment_counts(requested_post_ids uuid[])
returns table (post_id uuid, comment_count bigint)
language plpgsql
stable
security invoker
set search_path = pg_catalog, public
as $$
begin
  if coalesce(cardinality(requested_post_ids), 0) > 100 then
    raise exception using errcode = '22023', message = 'Informe no máximo 100 posts por consulta.';
  end if;
  return query
    select p.id, count(c.id)::bigint
      from (select distinct unnest(coalesce(requested_post_ids, array[]::uuid[])) as id) requested
      join public.posts p on p.id = requested.id
      left join public.post_comments c on c.post_id = p.id
     group by p.id;
end;
$$;
revoke all on function public.tabula_comment_counts(uuid[]) from public;
grant execute on function public.tabula_comment_counts(uuid[]) to anon, authenticated;

commit;
