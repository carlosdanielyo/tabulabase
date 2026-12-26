const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const moderation = require('../comment-moderation.js');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase-post-comments-migration.sql'), 'utf8');

test('exposes the browser API and returns booleans', () => {
  const window = {};
  window.window = window;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'comment-moderation.js'), 'utf8'), window);
  assert.equal(typeof window.TabulaCommentModeration.check, 'function');
  assert.match(html, /comment-moderation\.js/);
  assert.equal(window.TabulaCommentModeration.check('Comentário gentil'), true);
  assert.equal(typeof window.TabulaCommentModeration.check('Comentário gentil'), 'boolean');
});

test('shared PostgreSQL 17 Unicode corpus: format/symbol boundaries, accents, and benign near-matches', () => {
  const corpus = [
    ['VAI TOMAR NO CU!', false], ['Seu IDIÓTA', false], ['filha da puta', false],
    ['Caralhô', false], ['QUERO te comer', false], ['manda NÚDES', false],
    ['Você é um arrombado', false], ['masturbação', false], ['senta na minha cara', false],
    ['nude💩suffix', false], ['nude\u200Bsuffix', false], ['nude\u2060suffix', false],
    ['manda💩nude', false], ['x\u200Bsexo', false], ['x\u0890sexo', false],
    ['x\u08E2sexo', false], ['nude☀suffix', false], ['nude⭐suffix', false],
    ['computador novo', true], ['disputado até o fim', true], ['executar o programa', true],
    ['um estudo sobre sexualidade', true], ['essa música é bonita', true],
    ['uma disputa saudável', true], ['capacidade de aprender', true], ['nudez de verão', true],
    ['uma música 🎵 boa', true], ['coração e café', true]
  ];
  for (const [text, expected] of corpus) assert.equal(moderation.check(text), expected, JSON.stringify(text));
});

test('rejects empty, whitespace-only, non-string, and overlong bodies', () => {
  for (const text of ['', '   \n\t', null, 123, 'a'.repeat(1001)]) assert.equal(moderation.check(text), false);
  assert.equal(moderation.check('a'.repeat(1000)), true);
});

test('database migration keeps moderation server-side and only grants client insert/read', () => {
  assert.match(migration, /create table if not exists public\.post_comments/i);
  assert.match(migration, /references public\.posts\(id\) on delete cascade/i);
  assert.match(migration, /foreign key \(parent_id, post_id\)[\s\S]*references public\.post_comments\(id, post_id\) on delete cascade/i);
  assert.match(migration, /before insert or update on public\.post_comments/i);
  assert.match(migration, /ancestor_depth > 20/);
  assert.match(migration, /message = 'Pode não mano'/);
  assert.match(migration, /as restrictive for insert to authenticated with check \(auth\.uid\(\) is not null and auth\.uid\(\) = user_id\)/i);
  assert.match(migration, /grant select on table public\.post_comments to anon, authenticated/i);
  assert.match(migration, /grant insert on table public\.post_comments to authenticated/i);
  assert.match(migration, /tabula_comment_counts\(requested_post_ids uuid\[\]\)/i);
  assert.doesNotMatch(migration, /grant\s+(?:all|update|delete)\s+on table public\.post_comments to (?:anon|authenticated)/i);
});
