const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('publishing modal contains every visual editor control wired by app.js', () => {
  for (const id of [
    'tablature', 'tabMode', 'chordName', 'editorMoment', 'editorStatus', 'fretboard',
    'tabPrev', 'tabNext', 'tabClear', 'tabRebuild', 'charCount'
  ]) {
    assert.match(html, new RegExp(`\\bid=["']${id}["']`), `missing #${id}`);
  }
});

test('fretboard buttons are generated as keyboard-operable controls', () => {
  assert.match(html, /id="fretboard"[^>]*role="group"/);
  assert.match(html, /aria-label="Editor visual de tablatura"/);
  assert.match(html, /id="tablature"[^>]*aria-label="Tablatura em texto editável"/);
});

test('publicações antigas continuam exibindo o texto salvo, sem reformatá-lo pelo editor', () => {
  assert.match(app, /TabulaTabPost\.render\(t\.tab,\{budget:visualBudget,htmlBudget:visualHtmlBudget\}\)/, 'posts visuais usam renderer com orçamento agregado');
  assert.match(app, /fallbackText\(t\.tab,850\)/, 'o feed mostra o texto antigo ou texto preservado por fallback');
  assert.match(app, /fallbackText\(t\.tab,20000\)/, 'a visualização ampliada usa texto salvo e escapado');
  assert.ok(app.includes('tab:tabValue'), 'a publicação persiste o valor final validado');
  assert.doesNotMatch(app, /TabulaTabEditor\.render\([^)]*tab/);
});
