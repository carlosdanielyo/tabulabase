const test = require('node:test');
const assert = require('node:assert/strict');
const utils = require('../profile-utils.js');

test('normaliza bio: remove NUL, padroniza quebras e limita a 500 caracteres', () => {
  assert.equal(utils.normalizeBio('  Olá\r\n\0mundo  '), 'Olá\nmundo');
  assert.equal(utils.normalizeBio('x'.repeat(510)).length, 500);
});

test('escapa todo conteúdo HTML destinado a marcação', () => {
  assert.equal(utils.escapeHTML(`<img src=x onerror='alert(1)'>&`), '&lt;img src=x onerror=&#39;alert(1)&#39;&gt;&amp;');
});

test('aceita só JPEG, PNG e WebP e aplica limite estrito de 2 MB', () => {
  assert.equal(utils.validateAvatarFile({ type: 'image/webp', size: utils.MAX_AVATAR_BYTES }), null);
  assert.match(utils.validateAvatarFile({ type: 'image/gif', size: 10 }), /JPEG, PNG ou WebP/);
  assert.match(utils.validateAvatarFile({ type: 'image/png', size: utils.MAX_AVATAR_BYTES + 1 }), /2 MB/);
  assert.match(utils.validateAvatarFile({ type: 'image/jpeg', size: 0 }), /2 MB/);
});

test('barra dimensões inválidas ou excessivas antes de decodificar no canvas', () => {
  assert.equal(utils.validateImageDimensions(6000, 4000), null);
  assert.match(utils.validateImageDimensions(0, 10), /dimensões/);
  assert.match(utils.validateImageDimensions(6001, 1), /grandes demais/);
  assert.match(utils.validateImageDimensions(5000, 5000), /grandes demais/);
});

test('só resolve o caminho WebP UUID dentro da pasta do próprio usuário', () => {
  const path = 'user-123/550e8400-e29b-41d4-a716-446655440000.webp';
  assert.equal(utils.validAvatarPath(path, 'user-123'), true);
  assert.equal(utils.validAvatarPath(path, 'other-user'), false);
  assert.equal(utils.validAvatarPath('https://evil.invalid/photo.webp', 'user-123'), false);
  assert.equal(utils.validAvatarPath('../550e8400-e29b-41d4-a716-446655440000.webp', 'user-123'), false);
});


test('valida links externos com limites e mantém somente campos seguros', () => {
  const valid = utils.validateExternalLinks([
    { label: '  Meu site  ', url: 'https://example.com/perfil' },
    { label: 'Blog', url: 'http://blog.example' },
  ]);
  assert.equal(valid.error, null);
  assert.deepEqual(valid.links, [
    { label: 'Meu site', url: 'https://example.com/perfil' },
    { label: 'Blog', url: 'http://blog.example/' },
  ]);
  assert.equal(utils.validateExternalLinks([{ label: 'x'.repeat(101), url: 'https://example.com' }]).error.includes('100'), true);
  assert.equal(utils.validateExternalLinks([{ label: 'site', url: `https://example.com/${'a'.repeat(2040)}` }]).error.includes('2048'), true);
  assert.equal(utils.validateExternalLinks(Array.from({ length: 6 }, (_, i) => ({ label: `site ${i}`, url: `https://site${i}.example` }))).error.includes('5 links'), true);
});

test('recusa esquemas ativos, URLs inválidas, credenciais e espaços', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'ftp://example.com', 'https://', 'https://user:pass@example.com', 'https://example.com/a b']) {
    assert.ok(utils.validateExternalLinks([{ label: 'link', url }]).error, `deveria recusar ${url}`);
  }
});

test('links inválidos persistidos nunca chegam à interface como hrefs', () => {
  const links = utils.safeExternalLinks([
    { label: 'Seguro', url: 'https://example.com' },
    { label: '<script>', url: 'javascript:alert(1)' },
    { label: 'Demais', url: 'https://safe.example' },
  ]);
  assert.deepEqual(links, [
    { label: 'Seguro', url: 'https://example.com/' },
    { label: 'Demais', url: 'https://safe.example/' },
  ]);
});
