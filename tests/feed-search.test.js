const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUsername, matchesPost } = require('../feed-search.js');

test('normaliza nome de usuário com @, maiúsculas, espaços e acentos', () => {
  assert.equal(normalizeUsername('  @@CÁrLoS  '), 'carlos');
});

test('busca só compara username quando ele existe; busca de conteúdo continua funcionando', () => {
  assert.equal(matchesPost({ username: 'José' }, '@JOSE'), true);
  assert.equal(matchesPost({ profiles: { username: 'María' } }, 'maria'), true);
  assert.equal(matchesPost({ title: 'Canção', username: null }, 'Canção'), true);
  assert.equal(matchesPost({ title: 'Canção', profiles: null }, '@músico'), false);
  assert.equal(matchesPost({ title: 'Canção', username: 'Carlos' }, '@músico'), false);
});
