const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const feedRules = Array.from(css.matchAll(/\.feed-grid\{([^}]*)\}/g), match => match[1]);

test('Explore tablaturas mantém uma coluna em todos os breakpoints', () => {
  assert.ok(feedRules.length > 0, 'o feed deve ter regras de layout');
  assert.match(feedRules[0], /(?:^|;)grid-template-columns:1fr(?:;|$)/,
    'o layout padrão (desktop) deve exibir um post por linha');

  const declaredColumns = feedRules
    .map(rule => rule.match(/(?:^|;)grid-template-columns:([^;]+)/)?.[1])
    .filter(Boolean);
  assert.ok(declaredColumns.length > 0, 'as regras do feed devem declarar suas colunas');
  for (const columns of declaredColumns) {
    assert.equal(columns.trim(), '1fr', 'nenhum breakpoint deve dividir o feed em várias colunas');
  }
});
