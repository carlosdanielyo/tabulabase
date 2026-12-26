-- Integration test for a disposable local Supabase database only.
-- Run after supabase-schema.sql and supabase-post-comments-migration.sql:
-- psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/post-comments-migration.test.sql
-- All fixtures are inside one transaction and rolled back at the end.
begin;

-- Verify catalog objects, policy roles, least privilege, normalized filter, and count RPC.
do $$
begin
  if not exists (select 1 from pg_class where oid = 'public.post_comments'::regclass and relrowsecurity) then
    raise exception 'FAIL: RLS não está habilitado em post_comments';
  end if;
  if not has_table_privilege('anon', 'public.post_comments', 'SELECT')
     or not has_table_privilege('authenticated', 'public.post_comments', 'INSERT')
     or has_table_privilege('anon', 'public.post_comments', 'INSERT')
     or has_table_privilege('authenticated', 'public.post_comments', 'UPDATE')
     or has_table_privilege('authenticated', 'public.post_comments', 'DELETE') then
    raise exception 'FAIL: grants de comentários incorretos';
  end if;
  if not public.tabula_comment_body_allowed('Um comentário gentil com coração') then
    raise exception 'FAIL: comentário benigno rejeitado';
  end if;
  if exists (
    select 1 from (values
      ('VAI TOMAR NO CU!', false), ('Seu IDIÓTA', false), ('filha da puta', false),
      ('Caralhô', false), ('QUERO te comer', false), ('manda NÚDES', false),
      ('Você é um arrombado', false), ('masturbação', false), ('senta na minha cara', false),
      ('nude💩suffix', false), ('nude' || U&'\200B' || 'suffix', false),
      ('nude' || U&'\2060' || 'suffix', false), ('manda💩nude', false),
      ('x' || U&'\200B' || 'sexo', false), ('x' || U&'\0890' || 'sexo', false),
      ('x' || U&'\08E2' || 'sexo', false), ('nude☀suffix', false), ('nude⭐suffix', false),
      ('computador novo', true),
      ('disputado até o fim', true), ('executar o programa', true),
      ('um estudo sobre sexualidade', true), ('essa música é bonita', true),
      ('uma disputa saudável', true), ('capacidade de aprender', true),
      ('nudez de verão', true), ('uma música 🎵 boa', true), ('coração e café', true)
    ) as corpus(body, expected)
    where public.tabula_comment_body_allowed(body) is distinct from expected
  ) then
    raise exception 'FAIL: corpus Unicode PostgreSQL/JS divergiu do comportamento esperado';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.post_comments'::regclass
                 and conname = 'post_comments_parent_same_post_fk' and contype = 'f') then
    raise exception 'FAIL: FK composta que limita resposta ao mesmo post ausente';
  end if;
end $$;

-- Fixed UUIDs and username values are safe because the entire fixture is rolled back.
insert into auth.users (id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('7f100000-0000-4000-8000-000000000001','authenticated','authenticated','comments-a@test.invalid','', '{}'::jsonb, '{"username":"comment_test_a","display_name":"Test A"}'::jsonb, now(), now()),
 ('7f100000-0000-4000-8000-000000000002','authenticated','authenticated','comments-b@test.invalid','', '{}'::jsonb, '{"username":"comment_test_b","display_name":"Test B"}'::jsonb, now(), now());
insert into public.profiles (id, username, display_name)
values
 ('7f100000-0000-4000-8000-000000000001','comment_test_a','Test A'),
 ('7f100000-0000-4000-8000-000000000002','comment_test_b','Test B')
on conflict (id) do nothing;
insert into public.posts (id, user_id, title, artist, description, tab)
values
 ('7f200000-0000-4000-8000-000000000001','7f100000-0000-4000-8000-000000000001','Fixture A','Tester','','C G'),
 ('7f200000-0000-4000-8000-000000000002','7f100000-0000-4000-8000-000000000002','Fixture B','Tester','','C G');

select set_config('request.jwt.claim.sub','7f100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;
insert into public.post_comments (id, post_id, user_id, body)
values ('7f300000-0000-4000-8000-000000000001','7f200000-0000-4000-8000-000000000001','7f100000-0000-4000-8000-000000000001','Comentário normal');

-- A different author, prohibited text, and a parent from another post are rejected.
do $$
declare rejected boolean;
        actual_message text;
begin
  rejected := false;
  begin
    insert into public.post_comments (post_id,user_id,body)
    values ('7f200000-0000-4000-8000-000000000001','7f100000-0000-4000-8000-000000000002','texto permitido');
  exception when insufficient_privilege then rejected := true;
  end;
  if not rejected then raise exception 'FAIL: aceitou user_id de outra conta'; end if;

  rejected := false;
  begin
    insert into public.post_comments (post_id,user_id,body)
    values ('7f200000-0000-4000-8000-000000000001','7f100000-0000-4000-8000-000000000001','manda nude');
  exception when check_violation then
    get stacked diagnostics actual_message = message_text;
    rejected := actual_message = 'Pode não mano';
  end;
  if not rejected then raise exception 'FAIL: moderação não bloqueou com a mensagem contratada'; end if;

  rejected := false;
  begin
    insert into public.post_comments (post_id,user_id,parent_id,body)
    values ('7f200000-0000-4000-8000-000000000002','7f100000-0000-4000-8000-000000000001','7f300000-0000-4000-8000-000000000001','resposta em outro post');
  exception when foreign_key_violation then rejected := true;
  end;
  if not rejected then raise exception 'FAIL: aceitou resposta ligada a post diferente'; end if;
end $$;

-- The count endpoint returns only per-post totals and accepts batches, not row/user data.
do $$
declare got bigint;
begin
  select comment_count into got from public.tabula_comment_counts(array['7f200000-0000-4000-8000-000000000001'::uuid]);
  if got <> 1 then raise exception 'FAIL: contagem esperada 1, recebida %', got; end if;
end $$;

insert into public.post_comments (id, post_id, user_id, parent_id, body)
values ('7f300000-0000-4000-8000-000000000002','7f200000-0000-4000-8000-000000000001','7f100000-0000-4000-8000-000000000001','7f300000-0000-4000-8000-000000000001','Resposta válida');
reset role;

-- RESET ROLE does not clear JWT GUCs. Switch to B explicitly before B's insert.
select set_config('request.jwt.claim.sub','7f100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;
insert into public.post_comments (id, post_id, user_id, body)
values ('7f300000-0000-4000-8000-000000000003','7f200000-0000-4000-8000-000000000002','7f100000-0000-4000-8000-000000000002','Comentário de fixture');
reset role;

-- Restrict post B with a restrictive SELECT policy. Comments and the count RPC
-- must follow the caller's effective post visibility, for anonymous and auth users.
create policy test_hide_post_b on public.posts
  as restrictive for select to anon, authenticated
  using (id <> '7f200000-0000-4000-8000-000000000002'::uuid);
set local role anon;
do $$
declare n integer; total bigint;
begin
  select count(*) into n from public.post_comments where post_id = '7f200000-0000-4000-8000-000000000002';
  if n <> 0 then raise exception 'FAIL: anon leu comentários de post invisível'; end if;
  select count(*) into n from public.post_comments where post_id = '7f200000-0000-4000-8000-000000000001';
  if n <> 2 then raise exception 'FAIL: anon não leu os 2 comentários do post visível'; end if;
  begin
    insert into public.post_comments (post_id,user_id,body)
    values ('7f200000-0000-4000-8000-000000000001','7f100000-0000-4000-8000-000000000001','anon não pode inserir');
    raise exception 'FAIL: anon conseguiu inserir comentário';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.tabula_comment_counts(array['7f200000-0000-4000-8000-000000000002'::uuid]);
  if n <> 0 then raise exception 'FAIL: RPC retornou contagem de post invisível para anon'; end if;
  select comment_count into total from public.tabula_comment_counts(array['7f200000-0000-4000-8000-000000000001'::uuid]);
  if total <> 2 then raise exception 'FAIL: RPC anon deveria retornar 2 comentários visíveis, retornou %', total; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub','7f100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;
do $$
declare n integer; total bigint;
begin
  select count(*) into n from public.post_comments where post_id = '7f200000-0000-4000-8000-000000000002';
  if n <> 0 then raise exception 'FAIL: authenticated leu comentários de post invisível'; end if;
  select count(*) into n from public.post_comments where post_id = '7f200000-0000-4000-8000-000000000001';
  if n <> 2 then raise exception 'FAIL: authenticated não leu os 2 comentários do post visível'; end if;
  select comment_count into total from public.tabula_comment_counts(array['7f200000-0000-4000-8000-000000000001'::uuid]);
  if total <> 2 then raise exception 'FAIL: RPC auth deveria retornar 2 comentários visíveis'; end if;
  select count(*) into n from public.tabula_comment_counts(array['7f200000-0000-4000-8000-000000000002'::uuid]);
  if n <> 0 then raise exception 'FAIL: RPC retornou contagem de post invisível para authenticated'; end if;
end $$;
reset role;

-- Deleting a post cascades into its comments (and this fixture leaves no data behind).
select set_config('request.jwt.claim.sub','7f100000-0000-4000-8000-000000000002',true);
insert into public.post_comments (id, post_id, user_id, body)
values ('7f300000-0000-4000-8000-000000000004','7f200000-0000-4000-8000-000000000002','7f100000-0000-4000-8000-000000000002','Comentário de cascade');
delete from public.posts where id = '7f200000-0000-4000-8000-000000000002';
do $$
begin
  if exists (select 1 from public.post_comments where id in ('7f300000-0000-4000-8000-000000000003','7f300000-0000-4000-8000-000000000004')) then
    raise exception 'FAIL: apagar post não removeu comentários';
  end if;
end $$;

-- A privileged writer still cannot introduce a parent cycle; clear the previous
-- JWT claim so the guard tests the cycle invariant rather than user ownership.
select set_config('request.jwt.claim.sub','',true);
do $$
declare rejected boolean := false;
        actual_message text;
begin
  begin
    update public.post_comments set parent_id = '7f300000-0000-4000-8000-000000000002'
     where id = '7f300000-0000-4000-8000-000000000001';
  exception when check_violation then
    get stacked diagnostics actual_message = message_text;
    rejected := actual_message = 'Comentário não pode criar uma resposta circular.';
  end;
  if not rejected then raise exception 'FAIL: trigger aceitou encadeamento circular'; end if;
end $$;

rollback;
