const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('publishing modal contains every visual editor control wired by app.js', () => {
  for (const id of [
    'tablature', 'tabMode', 'chordName', 'editorMoment', 'editorStatus', 'fretboard',
    'tabPrev', 'tabNext', 'tabClear', 'tabRemove', 'tabRebuild', 'charCount'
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


test('moment deletion is confirmed, stays local to the editor, and cannot remove a post', () => {
  assert.match(html, /id="tabRemove"[^>]*aria-describedby="editorStatus"/);
  assert.match(app, /a\("tabRemove"\)\.disabled=d/);
  assert.match(app, /window\.confirm\(prompt\)[\s\S]{0,120}i\.removeMoment\(l\)/);
  assert.match(app, /Único momento|único momento/);
  assert.match(app, /Um momento vazio foi mantido/);
  const removeStart = app.indexOf('a("tabRemove").addEventListener');
  const removeEnd = app.indexOf('),p(),s.search.addEventListener', removeStart);
  assert.ok(removeStart >= 0 && removeEnd > removeStart, 'removal handler is present');
  assert.doesNotMatch(app.slice(removeStart, removeEnd), /from\("posts"\)\.delete/);
});

test('editor changes keep moment-delete and legacy chord cache-busters', () => {
  assert.match(html, /styles\.css\?v=[^" ]*moment-delete=1/);
  assert.match(html, /tab-editor\.js\?v=[^" ]*moment-delete=1&legacy-chord-edit=1/);
  assert.match(html, /app\.js\?v=[^" ]*moment-delete=1&legacy-chord-edit=1/);
});
