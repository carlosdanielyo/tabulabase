# Comentários e moderação (Tabulabase)

## Arquivos

- `supabase-post-comments-migration.sql`: migration aditiva e idempotente; exige `public.posts`, `auth.users` e RLS já habilitado em `public.posts`.
- `comment-moderation.js`: biblioteca browser/Node; o `index.html` a carrega e ela expõe `window.TabulaCommentModeration.check(text)`.
- `tests/comment-moderation.test.js`: testes Node da API, moderação e grants esperados.
- `tests/post-comments-migration.test.sql`: integração transacional para um Supabase local descartável. Fixtures são revertidas por `ROLLBACK`.

## API e limites

```js
if (!window.TabulaCommentModeration.check(text)) {
  // UX local; o banco ainda valida tudo novamente.
  showMessage('Pode não mano');
}
const { data, error } = await supabase.from('post_comments').insert({
  post_id: postId,
  user_id: (await supabase.auth.getUser()).data.user.id,
  parent_id: parentId ?? null,
  body: text
});
```

`check(text)` sempre retorna boolean: `true` se válido/permitido, `false` para corpo vazio, não-string, acima de 1000 caracteres ou frases explícitas reconhecidas. O banco repete a moderação por trigger antes de INSERT/UPDATE e retorna `Pode não mano` em caso de texto bloqueado. Clientes só recebem `SELECT` e `INSERT` (este último apenas autenticados), não podem editar nem apagar comentários. O `user_id` é conferido por RLS e pelo trigger; não confie no valor enviado pelo navegador.

Resposta precisa apontar para outro comentário do mesmo post, garantido pela FK composta; a profundidade máxima é 20 níveis. Deleção do post (e da resposta-pai) propaga em cascata. A policy de leitura de comentários consulta `public.posts` como invoker e respeita a RLS/visibilidade efetiva do post. `public.tabula_comment_counts(uuid[])` também é `SECURITY INVOKER`, aceita até 100 IDs por chamada e retorna somente `post_id` e `comment_count` de posts que o chamador pode ler; seu plano usa índice por `post_id` e não revela corpo nem autor.

## Segurança e limitações

A lista filtra palavrões/ofensas e conteúdo sexual explícito em português, normalizando maiúsculas, acentos Unicode NFKD e pontuação. É uma heurística pequena, não infalível: pode deixar passar formas criativas e pode bloquear uso legítimo de termos explícitos (inclusive educativo). Use como barreira básica, mantenha denúncias/revisão humana e não prometa moderação perfeita. A mensagem fornecida é exatamente `Pode não mano` para bloqueio do servidor.

Aplique primeiro em projeto local/staging depois de revisar as policies e grants já existentes; policies RLS permissivas extras nunca podem ampliar INSERT além da policy restritiva nova, mas outras policies restritivas podem restringir acesso. Esta migration não foi aplicada nem testa um banco remoto. Não exponha `service_role` no navegador.

## Testes

```sh
node --test tests/comment-moderation.test.js
# Em um projeto Supabase local e descartável, após o schema-base e a migration:
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/post-comments-migration.test.sql
# Validado localmente em PostgreSQL 17.12, UTF-8, com schema-base e migration aplicados;
# migration reaplicada (idempotência) e integration test transacional com RLS anon/auth.
```
