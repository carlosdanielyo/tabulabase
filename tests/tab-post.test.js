const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const editor = require('../tab-editor.js');
const post = require('../tab-post.js');
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('posts.tab versionado preserva acordes, dedilhados, nomes, casas e texto de compatibilidade', () => {
  const state = editor.createState();
  editor.setChord(state, '<img src=x onerror=alert(1)>');
  editor.setNote(state, 0, 0); // corda solta
  editor.setNote(state, 5, 3);
  editor.move(state, 1);
  editor.setMode(state, 'picking');
  editor.setChord(state, 'Am7');
  editor.setNote(state, 1, 10); // traste de dois dígitos
  editor.setNote(state, 4, 2);
  editor.move(state, 1);
  editor.setMode(state, 'chord');
  editor.setNote(state, 2, 12);

  const fallback = editor.render(state);
  const saved = post.encode(state, fallback);
  assert.ok(saved.startsWith(post.MARKER));
  const decoded = post.decode(saved);
  assert.deepEqual(decoded.columns.map(column => ({ ...column, mode: column.mode || 'chord' })), JSON.parse(JSON.stringify(state.columns.map(column => ({ ...column, mode: column.mode || 'chord' })))));
  assert.equal(decoded.text, fallback);
  const html = post.render(saved);
  assert.match(html, /Acorde · Momento 1/);
  assert.match(html, /Dedilhado · Momento 2/);
  assert.match(html, /Acorde · Momento 3/);
  assert.match(html, /casa 10/);
  assert.match(html, /○/);
  assert.match(html, /Ver tablatura em texto/);
  assert.ok(html.indexOf('Momento 1') < html.indexOf('Momento 2') && html.indexOf('Momento 2') < html.indexOf('Momento 3'));
});

test('nome de acorde hostil fica escapado e não produz HTML executável', () => {
  const state = editor.createState();
  state.columns[0].ac = '<img src=x onerror=1>'; // conteúdo malicioso no limite do codec
  const html = post.render(post.encode(state, editor.render(state)));
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;'));
  assert.doesNotMatch(html, /<script>|<img\b|onerror=(?:\"|')/);
});

test('texto antigo e formatos corrompidos caem em fallback sem reconstrução insegura', () => {
  assert.equal(post.decode('e|--0--'), null);
  assert.equal(post.render('e|--0--'), null);
  assert.equal(post.decode(post.MARKER + '{bad json'), null);
  assert.equal(post.decode(post.MARKER + JSON.stringify({ version: 99, columns: [], text: '' })), null);
  assert.equal(post.decode(post.MARKER + JSON.stringify({ version: 1, columns: [{ mode: 'chord', 0: 99 }], text: 'x' })), null);
  assert.equal(post.render(post.MARKER + '{bad json'), null);
  assert.equal(post.encode({ columns: [{ mode: 'evil' }] }, 'text'), null);
});


test('limite de posts.tab mede caracteres Unicode no valor serializado', () => {
  assert.equal(post.unicodeLength('🙂'.repeat(10000)), 10000);
  assert.equal(post.unicodeLength('🙂'.repeat(20000)), 20000);
  const state = editor.createState();
  const saved = post.encode(state, '🙂'.repeat(10000));
  assert.ok(saved);
  assert.ok(post.unicodeLength(saved) <= post.MAX_POST_CHARS);
  assert.equal(post.decode(saved).text, '🙂'.repeat(10000));
  assert.equal(post.encode(state, 'x'.repeat(20001)), null, 'codec não cria payload de texto fora do limite');
});

test('decode rejeita comprimento excessivo e render limita custo total e cai em texto legível', () => {
  const state = { columns: Array.from({ length: 500 }, () => ({ mode: 'chord', 0: 12, 5: 36 })) };
  const raw = post.encode(state, 'Texto de tablatura preservado');
  assert.ok(raw);
  assert.ok(post.unicodeLength(raw) < post.MAX_POST_CHARS, 'payload adversarial permanece abaixo do limite de persistência');
  const decoded = post.decode(raw);
  assert.equal(decoded.columns.length, 500);
  assert.equal(post.render(raw), null, '500 momentos com trastes altos não geram dezenas de milhares de células HTML');
  assert.equal(post.fallbackText(raw, 100), 'Texto de tablatura preservado');
  const budget = { remaining: post.MAX_FEED_CELLS };
  for (let i = 0; i < 100; i++) assert.equal(post.render(raw, { budget }), null);
  assert.equal(budget.remaining, post.MAX_FEED_CELLS, 'payload recusado não consome ou excede o orçamento agregado');
  assert.equal(post.decode(post.MARKER + 'x'.repeat(post.MAX_INPUT_CODE_UNITS + 1)), null);
  assert.match(post.fallbackText(post.MARKER + 'x'.repeat(post.MAX_INPUT_CODE_UNITS + 1)), /muito grande/);
});

test('renderer limita cada post e o orçamento agregado do feed', () => {
  const state = { columns: Array.from({ length: 20 }, () => ({ mode: 'chord', 0: 3 })) };
  const raw = post.encode(state, 'texto');
  const budget = { remaining: 1000 };
  assert.ok(post.render(raw, { budget }), 'um post com custo contido é visualizado');
  assert.ok(budget.remaining < 1000);
  const before = budget.remaining;
  assert.equal(post.render(raw, { budget }), null, 'posts seguintes usam fallback ao esgotar o orçamento global');
  assert.equal(budget.remaining, before);
});

test('render respeita o orçamento HTML agregado sem consumir orçamento quando recusa', () => {
  const state = editor.createState();
  const raw = post.encode(state, 'x'.repeat(19000));
  assert.ok(raw && post.unicodeLength(raw) < post.MAX_POST_CHARS);
  const onePost = post.render(raw);
  assert.ok(onePost && onePost.length < post.MAX_RENDER_HTML_CHARS);
  const htmlBudget = { remaining: onePost.length * 2 - 1 };
  const cellBudget = { remaining: post.MAX_FEED_CELLS };
  assert.ok(post.render(raw, { htmlBudget, budget: cellBudget }));
  const htmlBefore = htmlBudget.remaining;
  const cellsBefore = cellBudget.remaining;
  assert.equal(post.render(raw, { htmlBudget, budget: cellBudget }), null);
  assert.equal(htmlBudget.remaining, htmlBefore);
  assert.equal(cellBudget.remaining, cellsBefore);
  assert.equal(post.fallbackText(raw, 850), 'x'.repeat(850));
});

test('a faixa de momentos mantém navegação horizontal e layout de tela estreita', () => {
  assert.match(css, /\.post-fretboards\s*\{[^}]*overflow-x:auto/s);
  assert.match(css, /@media\s*\(max-width:\s*520px\)/);
  assert.match(css, /scroll-snap-type:x proximity/);
});


test('codec persists recognition origin and keeps legacy chord labels untouched', () => {
  const state = editor.createState();
  editor.setChord(state, 'F#');
  editor.setNote(state, 0, 0);
  const restored = post.decode(post.encode(state, editor.render(state)));
  assert.equal(restored.columns[0].ac, 'F#');
  assert.equal(restored.columns[0].acSource, 'manual');

  const autoState = { columns: [{ mode: 'chord', ac: 'Bb', acSource: 'auto', 1: 3 }], current: 0 };
  assert.equal(post.decode(post.encode(autoState, 'text')).columns[0].acSource, 'auto');
  assert.equal(post.decode(post.MARKER + JSON.stringify({ version: 1, columns: [{ mode: 'chord', ac: 'C' }], text: 'old' })).columns[0].acSource, undefined);
  assert.equal(post.encode({ columns: [{ mode: 'chord', acSource: 'unknown' }] }, 'text'), null);
});
