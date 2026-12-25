const test = require('node:test');
const assert = require('node:assert/strict');
const editor = require('../tab-editor.js');

test('starts with six-string ASCII tablature compatible with posts.tab', () => {
  const state = editor.createState();
  assert.equal(editor.render(state), 'Momento 1\ne|---|\nB|---|\nG|---|\nD|---|\nA|---|\nE|---|');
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
  const moments = editor.render(state).split('\n\n');
  assert.equal(moments.length, 2);
  assert.equal(moments[0], 'Momento 1\n   Am7\ne|----|\nB|-1--|\nG|----|\nD|----|\nA|----|\nE|----|');
  assert.equal(moments[1], 'Momento 2\n   C/G\ne|-3--|\nB|----|\nG|----|\nD|----|\nA|----|\nE|----|');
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


test('selecting a note again removes it like Easy Tabs', () => {
  const state = editor.createState();
  assert.equal(editor.setNote(state, 0, 3), true);
  assert.equal(editor.setNote(state, 0, 3), false);
  assert.equal(state.columns[0][0], undefined);
  assert.equal(editor.setNote(state, 0, 5), true);
  assert.equal(editor.setNote(state, 0, 6), true);
  assert.equal(state.columns[0][0], 6);
});

test('note sound matches Easy Tabs frequencies and envelope', () => {
  const calls = [];
  const osc = { frequency: {}, connect: () => {}, start: () => calls.push('start'), stop: t => calls.push(['stop', t]) };
  const gain = { gain: { setValueAtTime: (...x) => calls.push(['gain', ...x]), exponentialRampToValueAtTime: (...x) => calls.push(['ramp', ...x]) }, connect: () => {} };
  class FakeAudio { constructor() { this.currentTime = 4; this.destination = {}; this.state = 'running'; } createOscillator() { return osc; } createGain() { return gain; } }
  assert.equal(editor.playNote(0, 12, { AudioContext: FakeAudio }), true);
  assert.equal(osc.type, 'triangle');
  assert.equal(osc.frequency.value, 659.2);
  assert.deepEqual(calls, [['gain', 0.3, 4], ['ramp', 0.001, 5], 'start', ['stop', 5]]);
});


test('dedilhados consecutivos compartilham seis linhas e preservam a ordem', () => {
  const state = editor.createState();
  editor.setMode(state, 'picking');
  editor.setNote(state, 0, 3);
  editor.move(state, 1);
  assert.equal(state.columns[1].mode, 'picking');
  editor.setNote(state, 5, 12);
  const text = editor.render(state);
  assert.equal(text, 'Dedilhado — momentos 1 a 2\ne|-3----|\nB|------|\nG|------|\nD|------|\nA|------|\nE|----12|');
});

test('mistura acordes e grupos de dedilhados sem mudar a ordem', () => {
  const state = editor.createState();
  editor.setChord(state, 'Am'); editor.setNote(state, 1, 1);
  editor.move(state, 1); editor.setMode(state, 'picking'); editor.setNote(state, 0, 3);
  editor.move(state, 1); editor.setNote(state, 1, 5);
  editor.move(state, 1); editor.setMode(state, 'chord'); editor.setChord(state, 'G');
  const blocks = editor.render(state).split('\n\n');
  assert.equal(blocks.length, 3);
  assert.match(blocks[0], /^Momento 1\n   Am\n/);
  assert.match(blocks[1], /^Dedilhado — momentos 2 a 3\n/);
  assert.match(blocks[1], /e\|-3----\|/);
  assert.match(blocks[1], /B\|----5-\|/);
  assert.match(blocks[2], /^Momento 4\n   G\n/);
});

test('trocar tipo preserva notas e acorde; limpar mantém tipo de dedilhado', () => {
  const state = editor.createState();
  editor.setNote(state, 2, 7); editor.setChord(state, 'D');
  editor.setMode(state, 'picking');
  assert.equal(state.columns[0][2], 7);
  assert.equal(state.columns[0].ac, 'D');
  editor.setMode(state, 'chord');
  assert.match(editor.render(state), /G\|-7-\|/);
  editor.setMode(state, 'picking'); editor.clear(state);
  assert.deepEqual(state.columns[0], {mode: 'picking'});
});
