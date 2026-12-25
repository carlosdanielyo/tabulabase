-- TABULA — esquema inicial do banco Supabase
-- Execute todo este arquivo em Supabase > SQL Editor > New query.
-- A chave anon/public pode ficar no frontend. NUNCA exponha service_role.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  artist text not null check (char_length(artist) between 1 and 100),
  description text not null default '' check (char_length(description) <= 800),
  tab text not null check (char_length(tab) between 1 and 20000),
  created_at timestamptz not null default now()
);

create index if not exists posts_created_at_idx on public.posts(created_at desc);
create index if not exists posts_user_id_idx on public.posts(user_id);

alter table public.profiles enable row level security;
alter table public.posts enable row level security;

-- Perfis são públicos para que o feed possa mostrar o autor.
drop policy if exists "Perfis visíveis" on public.profiles;
create policy "Perfis visíveis" on public.profiles for select using (true);

drop policy if exists "Criar próprio perfil" on public.profiles;
create policy "Criar próprio perfil" on public.profiles for insert
with check (auth.uid() = id);

drop policy if exists "Atualizar próprio perfil" on public.profiles;
create policy "Atualizar próprio perfil" on public.profiles for update
using (auth.uid() = id) with check (auth.uid() = id);

-- Todas as tablaturas publicadas são visíveis a qualquer visitante.
drop policy if exists "Tablaturas públicas" on public.posts;
create policy "Tablaturas públicas" on public.posts for select using (true);

-- Usuário autenticado só pode publicar em seu próprio nome.
drop policy if exists "Criar próprias tablaturas" on public.posts;
create policy "Criar próprias tablaturas" on public.posts for insert
to authenticated with check (auth.uid() = user_id);

-- Só o dono pode editar ou apagar sua publicação.
drop policy if exists "Editar próprias tablaturas" on public.posts;
create policy "Editar próprias tablaturas" on public.posts for update
to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Excluir próprias tablaturas" on public.posts;
create policy "Excluir próprias tablaturas" on public.posts for delete
to authenticated using (auth.uid() = user_id);

-- Cria o perfil automaticamente no cadastro, usando os metadados do Auth.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen_username text;
  chosen_display text;
begin
  chosen_username := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)));
  chosen_display := coalesce(new.raw_user_meta_data ->> 'display_name', chosen_username);
  insert into public.profiles (id, username, display_name)
  values (new.id, chosen_username, chosen_display)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Exponha as tabelas no schema public (o Supabase normalmente já faz isso).
grant usage on schema public to anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant select on public.posts to anon, authenticated;
grant insert, update, delete on public.posts to authenticated;
