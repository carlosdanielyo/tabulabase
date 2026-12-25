-- Tabulabase — migração de perfil/foto de perfil.
-- Aplicar após supabase-schema.sql. NÃO altera dados existentes.
-- Intencionalmente falha se o bucket já existir com configuração diferente:
-- não torna arquivos antigos públicos nem muda a política de upload às escondidas.
-- A migração não remove políticas preexistentes. Políticas permissivas do PostgreSQL
-- são combinadas por OR; as políticas RESTRICTIVE abaixo limitam escritas mesmo
-- se houver outra permissiva ampla. Políticas RESTRICTIVE preexistentes também
-- podem restringir operações; inspecione-as antes de uso em produção.
-- Nota: bucket público torna URLs dos objetos acessíveis sem RLS; qualquer objeto
-- que já esteja nesse bucket poderá ser público, conforme comportamento do Storage.

begin;

-- Pré-condições: schema-base e Supabase Storage estão instalados e habilitados.
do $$
declare
  profile_rel oid := to_regclass('public.profiles');
  objects_rel oid := to_regclass('storage.objects');
begin
  if profile_rel is null then
    raise exception 'Pré-requisito ausente: public.profiles. Aplique supabase-schema.sql primeiro.';
  end if;
  if objects_rel is null or to_regclass('storage.buckets') is null then
    raise exception 'Pré-requisito ausente: Supabase Storage (storage.objects/storage.buckets).';
  end if;
  if not (select relrowsecurity from pg_class where oid = profile_rel) then
    raise exception 'RLS está desabilitado em public.profiles; habilite e investigue o setup antes da migração.';
  end if;
  if not (select relrowsecurity from pg_class where oid = objects_rel) then
    raise exception 'RLS está desabilitado em storage.objects; corrija o setup do Supabase Storage antes da migração.';
  end if;
  if not exists (
    select 1 from pg_attribute
    where attrelid = profile_rel and attname = 'id' and atttypid = 'uuid'::regtype
      and not attisdropped
  ) then
    raise exception 'public.profiles.id deve existir e ser uuid.';
  end if;
end;
$$;

alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists avatar_path text;

do $$
declare
  profile_rel oid := 'public.profiles'::regclass;
begin
  if not exists (
    select 1 from pg_attribute
    where attrelid = profile_rel and attname = 'bio' and atttypid = 'text'::regtype
      and not attisdropped
  ) then
    raise exception 'public.profiles.bio já existe com tipo diferente de text.';
  end if;
  if not exists (
    select 1 from pg_attribute
    where attrelid = profile_rel and attname = 'avatar_path' and atttypid = 'text'::regtype
      and not attisdropped
  ) then
    raise exception 'public.profiles.avatar_path já existe com tipo diferente de text.';
  end if;
end;
$$;

-- Constraints são nomeados e adicionados uma só vez. Dados incompatíveis já
-- existentes fazem a transação falhar (sem truncar/reescrever dados).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_bio_max_500_check'
  ) then
    alter table public.profiles
      add constraint profiles_bio_max_500_check
      check (bio is null or char_length(bio) <= 500);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_avatar_path_owner_uuid_webp_check'
  ) then
    alter table public.profiles
      add constraint profiles_avatar_path_owner_uuid_webp_check
      check (
        avatar_path is null
        or avatar_path ~ (
          '^' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_bio_max_500_check'
      and contype = 'c' and convalidated
      and pg_get_constraintdef(oid) ilike '%char_length(bio) <= 500%'
      and pg_get_constraintdef(oid) ilike '%bio IS NULL%'
  ) then
    raise exception 'Constraint profiles_bio_max_500_check existe incorreta ou não foi validada.';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_avatar_path_owner_uuid_webp_check'
      and contype = 'c' and convalidated
      and pg_get_constraintdef(oid) ilike '%avatar_path%'
      and pg_get_constraintdef(oid) ilike '%[.]webp%'
  ) then
    raise exception 'Constraint profiles_avatar_path_owner_uuid_webp_check existe incorreta ou não foi validada.';
  end if;
end;
$$;

-- Não adota nem reconfigura um bucket preexistente. O bloco de validação abaixo
-- interrompe e reverte tudo se suas propriedades não forem exatamente as pedidas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tabulabase-avatars', 'tabulabase-avatars', true, 2097152, array['image/webp']::text[])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'tabulabase-avatars'
      and name = 'tabulabase-avatars'
      and public is true
      and file_size_limit = 2097152
      and allowed_mime_types = array['image/webp']::text[]
  ) then
    raise exception 'Bucket tabulabase-avatars preexistente diverge do esperado (público, até 2 MiB, somente image/webp); revise-o manualmente.';
  end if;
end;
$$;

-- Remove/recria apenas nomes pertencentes a esta migração, tornando a execução
-- repetível sem apagar políticas de terceiros ou as do schema-base.
drop policy if exists "tabulabase avatars public read" on storage.objects;
create policy "tabulabase avatars public read"
on storage.objects for select to public
using (bucket_id = 'tabulabase-avatars');

drop policy if exists "tabulabase avatars owner insert" on storage.objects;
create policy "tabulabase avatars owner insert"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'tabulabase-avatars'
  and auth.uid() is not null
  and name ~ (
    '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
  )
);

drop policy if exists "tabulabase avatars owner update" on storage.objects;
create policy "tabulabase avatars owner update"
on storage.objects for update to authenticated
using (
  bucket_id = 'tabulabase-avatars'
  and auth.uid() is not null
  and name ~ (
    '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
  )
)
with check (
  bucket_id = 'tabulabase-avatars'
  and auth.uid() is not null
  and name ~ (
    '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
  )
);

drop policy if exists "tabulabase avatars owner delete" on storage.objects;
create policy "tabulabase avatars owner delete"
on storage.objects for delete to authenticated
using (
  bucket_id = 'tabulabase-avatars'
  and auth.uid() is not null
  and name ~ (
    '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
  )
);

-- Guardas RESTRICTIVE do Storage são escopadas por bucket. Para qualquer outro
-- bucket, cada predicado retorna true (neutro) em USING e WITH CHECK, preservando
-- as políticas existentes desses buckets. Em UPDATE, USING valida a linha antiga
-- e WITH CHECK a nova: sair do bucket exige ser dono da linha original; entrar
-- nele exige path próprio válido. Assim trocar bucket não contorna a guarda.
-- Não há guarda RESTRICTIVE de SELECT: a leitura pública desta migração já é
-- permissiva e limitada ao bucket de avatares; omitir a guarda preserva intactas
-- as permissões de leitura dos demais buckets.
drop policy if exists "tabulabase avatars guard read scope" on storage.objects;

drop policy if exists "tabulabase avatars guard insert owner path" on storage.objects;
create policy "tabulabase avatars guard insert owner path"
on storage.objects as restrictive for insert to public
with check (
  bucket_id <> 'tabulabase-avatars'
  or (
    auth.uid() is not null
    and name ~ (
      '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
    )
  )
);

drop policy if exists "tabulabase avatars guard update owner path" on storage.objects;
create policy "tabulabase avatars guard update owner path"
on storage.objects as restrictive for update to public
using (
  bucket_id <> 'tabulabase-avatars'
  or (
    auth.uid() is not null
    and name ~ (
      '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
    )
  )
)
with check (
  bucket_id <> 'tabulabase-avatars'
  or (
    auth.uid() is not null
    and name ~ (
      '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
    )
  )
);

drop policy if exists "tabulabase avatars guard delete owner path" on storage.objects;
create policy "tabulabase avatars guard delete owner path"
on storage.objects as restrictive for delete to public
using (
  bucket_id <> 'tabulabase-avatars'
  or (
    auth.uid() is not null
    and name ~ (
      '^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
    )
  )
);

-- Escrita de perfil também fica limitada ao dono mesmo se houver políticas
-- permissivas adicionais. Leitura pública existente do schema-base é preservada.
drop policy if exists "tabulabase profile owner insert" on public.profiles;
create policy "tabulabase profile owner insert"
on public.profiles for insert to authenticated
with check (auth.uid() = id);

drop policy if exists "tabulabase profile owner update" on public.profiles;
create policy "tabulabase profile owner update"
on public.profiles for update to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "tabulabase profile guard insert owner" on public.profiles;
create policy "tabulabase profile guard insert owner"
on public.profiles as restrictive for insert to public
with check (auth.uid() = id);

drop policy if exists "tabulabase profile guard update owner" on public.profiles;
create policy "tabulabase profile guard update owner"
on public.profiles as restrictive for update to public
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "tabulabase profile guard delete owner" on public.profiles;
create policy "tabulabase profile guard delete owner"
on public.profiles as restrictive for delete to public
using (auth.uid() = id);

commit;
