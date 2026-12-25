const test = require('node:test');
const assert = require('node:assert/strict');
const editor = require('../tab-editor.js');

test('starts with six-string ASCII tablature compatible with posts.tab', () => {
  const state = editor.createState();
  assert.equal(editor.render(state), 'e|---|\nB|---|\nG|---|\nD|---|\nA|---|\nE|---|');
});

test('stores one fret per string in a moment and serializes notes', () => {
  const state = editor.createState();
  editor.setNote(state, 0, 0);
  editor.setNote(state, 5, 3);
  const result = editor.render(state);
  assert.match(result, /^e\|-0-\|/m);
  assert.match(result, /^E\|-3-\|/m);
  assert.equal(state.columns[0][0], 0);
});

test('writes chord names over the matching moment and aligns columns', () => {
  const state = editor.createState();
  editor.setChord(state, 'Am7');
  editor.setNote(state, 1, 1);
  editor.move(state, 1);
  editor.setChord(state, 'C/G');
  editor.setNote(state, 0, 3);
  const lines = editor.render(state).split('\n');
  assert.equal(lines[0], '   Am7 C/G');
  assert.equal(lines[1], 'e|-----3--|');
  assert.equal(lines[2], 'B|-1------|');
});

test('navigation does not go below the start and creates a new moment forward', () => {
  const state = editor.createState();
  editor.move(state, -1);
  assert.equal(state.current, 0);
  editor.move(state, 1);
  assert.equal(state.current, 1);
  assert.equal(state.columns.length, 2);
});

test('clear removes the active chord and frets only', () => {
  const state = editor.createState();
  editor.setChord(state, 'G');
  editor.setNote(state, 2, 2);
  editor.clear(state);
  assert.deepEqual(state.columns[0], {});
});

test('rejects out-of-range fret data and caps chord labels', () => {
  const state = editor.createState();
  editor.setNote(state, 8, 2);
  editor.setNote(state, 0, 14);
  editor.setChord(state, '123456789012345');
  assert.deepEqual(state.columns[0], { ac: '123456789012' });
});

test('keeps each chord and fret when moving backward and forward', () => {
  const state = editor.createState();
  editor.setChord(state, 'Am7');
  editor.setNote(state, 1, 3);
  editor.move(state, 1);
  editor.setChord(state, 'G');
  editor.setNote(state, 0, 2);
  const serialized = editor.render(state);

  editor.move(state, -1);
  assert.equal(state.columns[state.current].ac, 'Am7');
  assert.equal(state.columns[state.current][1], 3);
  assert.equal(editor.render(state), serialized);
  editor.move(state, 1);
  assert.equal(state.columns[state.current].ac, 'G');
  assert.equal(state.columns[state.current][0], 2);
  assert.equal(editor.render(state), serialized);
});
