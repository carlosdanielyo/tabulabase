const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const links = require('../post-links.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const appLinks = fs.readFileSync(path.join(__dirname, '..', 'post-links.js'), 'utf8');

test('permite 1 a 5 links http(s), remove linhas completamente vazias', () => {
  assert.deepEqual(links.fromRows([
    { label: '', url: '' },
    { label: 'Ouvir', url: ' https://music.example/song ' },
    { label: 'Vídeo', url: 'http://video.example/watch' }
  ]), [
    { label: 'Ouvir', url: 'https://music.example/song' },
    { label: 'Vídeo', url: 'http://video.example/watch' }
  ]);
  assert.equal(links.fromRows(Array.from({ length: 5 }, (_, i) => ({ label: `Link ${i + 1}`, url: `https://example.com/${i}` }))).length, 5);
});

test('validação rejeita pares incompletos, seis links e protocolos que não sejam web', () => {
  assert.throws(() => links.fromRows([{ label: 'Som', url: '' }]), /Preencha o nome e a URL/);
  assert.throws(() => links.validate(Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, url: 'https://example.com' }))), /no máximo 5/);
  for (const url of ['javascript:alert(1)', 'data:text/html,oi', 'ftp://example.com/file', '/relative/path', 'not a url']) {
    assert.throws(() => links.fromRows([{ label: 'X', url }]), /URL válida|http:\/\/ ou https:\/\/|HTTP\(S\)/);
  }
});

test('limita nome em 100 e URL em 2048 caracteres', () => {
  assert.throws(() => links.validate([{ label: 'x'.repeat(101), url: 'https://example.com' }]), /até 100 caracteres/);
  assert.throws(() => links.validate([{ label: 'X', url: `https://example.com/${'a'.repeat(2048)}` }]), /até 2.048 caracteres/);
  assert.equal(links.validate([{ label: 'x'.repeat(100), url: `https://e.co/${'a'.repeat(2035)}` }])[0].label.length, 100);
});

test('HTML dos links escapa rótulo e URL e usa target/rel seguros', () => {
  const html = links.render([{ label: '<img src=x onerror=alert(1)> & "', url: 'https://example.com/?a=1&b="x"' }]);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;/);
  assert.match(html, /href="https:\/\/example\.com\/\?a=1&amp;b=%22x%22"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<img\b/);
  assert.equal(links.render([{ label: 'URL ruim', url: 'javascript:alert(1)' }]), '');
});

test('banco sem external_links é identificado sem alterar tabelas nem políticas', () => {
  assert.equal(links.isMissingColumn({ code: '42703', message: 'column external_links does not exist' }), true);
  assert.equal(links.isMissingColumn({ code: 'PGRST204', message: 'Could not find external_links in schema cache' }), true);
  assert.equal(links.isMissingColumn({ code: '42501', message: 'permission denied for table posts' }), false);
  assert.match(app, /select\("id,user_id,title,artist,description,tab,external_links/);
  assert.match(app, /Seus dados continuam no formulário e nada foi salvo/);
  const schema = fs.readFileSync(path.join(__dirname, '..', 'supabase-schema.sql'), 'utf8');
  assert.match(schema, /create policy "Editar próprias tablaturas"[\s\S]*?using \(auth\.uid\(\) = user_id\) with check \(auth\.uid\(\) = user_id\)/);
  assert.doesNotMatch(schema, /external_links/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'supabase-external-links-migration.sql'), 'utf8'), /alter table public\.posts add column if not exists external_links[\s\S]*?alter table public\.profiles add column if not exists external_links/);
});

test('formulário tem cinco pares opcionais de nome e URL e carrega utilitário antes do app', () => {
  for (let i = 1; i <= 5; i++) {
    assert.match(source, new RegExp(`id="externalLinkLabel${i}" maxlength="100"`));
    assert.match(source, new RegExp(`id="externalLinkUrl${i}" maxlength="2048"`));
  }
  assert.match(source, /Links externos[\s\S]*até 5/);
  assert.ok(source.indexOf('post-links.js') < source.indexOf('app.js'));
  assert.match(appLinks, /rel="noopener noreferrer"/);
});

test('URLs com credenciais não são aceitas nem renderizadas', () => {
  for (const url of ['https://user:pass@example.com/x', 'http://user@example.com']) {
    assert.throws(() => links.validate([{ label: 'X', url }]), /credenciais/);
    assert.equal(links.render([{ label: 'X', url }]), '');
  }
});
