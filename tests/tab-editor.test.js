const test = require('node:test');
const assert = require('node:assert/strict');
const editor = require('../tab-editor.js');

test('starts with six-string ASCII tablature compatible with posts.tab', () => {
  const state = editor.createState();
  assert.equal(editor.render(state), 'Momento 1\n   0\ne|--|\nB|--|\nG|--|\nD|--|\nA|--|\nE|--|');
});

test('stores one fret per string in a moment and serializes notes', () => {
  const state = editor.createState();
  editor.setNote(state, 0, 0);
  editor.setNote(state, 5, 3);
  const result = editor.render(state);
  assert.match(result, /^e\| 0 -- -- --\|/m);
  assert.match(result, /^E\|-- -- --  3\|/m);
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
  assert.equal(moments.length, 1, 'adjacent chord moments share one side-by-side block');
  assert.equal(moments[0], 'Momento 1 — Am7 | Momento 2 — C/G\n   0  1         |  0  1  2  3    \ne|-- --         | -- -- --  3    |\nB|--  1         | -- -- -- --    |\nG|-- --         | -- -- -- --    |\nD|-- --         | -- -- -- --    |\nA|-- --         | -- -- -- --    |\nE|-- --         | -- -- -- --    |');
});

test('accordes alinhados refletem as casas simultâneas 2 e 3 sem deslocar cordas vazias', () => {
  const state = editor.createState();
  editor.setNote(state, 0, 3); // e
  editor.setNote(state, 1, 3); // B
  editor.setNote(state, 4, 2); // A
  editor.setNote(state, 5, 3); // E
  assert.equal(editor.render(state), 'Momento 1 — G\n   0  1  2  3\ne|-- -- --  3|\nB|-- -- --  3|\nG|-- -- -- --|\nD|-- -- -- --|\nA|-- --  2 --|\nE|-- -- --  3|');
});

test('cordas soltas ficam na casa 0 e casas 10+ mantêm coordenadas e simultaneidade', () => {
  const state = editor.createState();
  editor.setNote(state, 0, 0);
  editor.setNote(state, 1, 10);
  editor.setNote(state, 2, 12);
  assert.equal(editor.render(state), 'Momento 1\n   0  1  2  3  4  5  6  7  8  9 10 11 12\ne| 0 -- -- -- -- -- -- -- -- -- -- -- --|\nB|-- -- -- -- -- -- -- -- -- -- 10 -- --|\nG|-- -- -- -- -- -- -- -- -- -- -- -- 12|\nD|-- -- -- -- -- -- -- -- -- -- -- -- --|\nA|-- -- -- -- -- -- -- -- -- -- -- -- --|\nE|-- -- -- -- -- -- -- -- -- -- -- -- --|');
});

test('dois acordes aparecem lado a lado com separador vertical nas seis cordas', () => {
  const state = editor.createState();
  editor.setChord(state, 'E');
  editor.setNote(state, 0, 0);
  editor.setNote(state, 5, 0);
  editor.move(state, 1);
  editor.setChord(state, 'Am');
  editor.setNote(state, 0, 3);
  editor.setNote(state, 4, 2);
  const lines = editor.render(state).split('\n');
  assert.equal(lines[0], 'Momento 1 — E | Momento 2 — Am');
  assert.ok(lines.slice(2).every(line => line.includes(' | ')), 'cada corda deve mostrar o divisor do momento');
  assert.equal(lines[2], 'e| 0          | -- -- --  3   |');
  assert.equal(lines[6], 'A|--          | -- --  2 --   |');
  assert.equal(lines[7], 'E| 0          | -- -- -- --   |');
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
  assert.deepEqual(state.columns[0], { ac: '123456789012', acSource: 'manual' });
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
  assert.match(blocks[0], /^Momento 1 — Am\n/);
  assert.match(blocks[1], /^Dedilhado — momentos 2 a 3\n/);
  assert.match(blocks[1], /e\|-3----\|/);
  assert.match(blocks[1], /B\|----5-\|/);
  assert.match(blocks[2], /^Momento 4 — G\n/);
});

test('trocar tipo preserva notas e acorde; limpar mantém tipo de dedilhado', () => {
  const state = editor.createState();
  editor.setNote(state, 2, 7); editor.setChord(state, 'D');
  editor.setMode(state, 'picking');
  assert.equal(state.columns[0][2], 7);
  assert.equal(state.columns[0].ac, 'D');
  editor.setMode(state, 'chord');
  assert.match(editor.render(state), /G\|-- -- -- -- -- -- --  7\|/);
  editor.setMode(state, 'picking'); editor.clear(state);
  assert.deepEqual(state.columns[0], {mode: 'picking'});
});


test('recognizes major/minor triads from the six-string standard-tuned fretboard, including flats and inversions', () => {
  const major = editor.createState();
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2], [4, 3]]) editor.setNote(major, string, fret);
  assert.equal(major.columns[0].ac, 'C');
  assert.equal(major.columns[0].acSource, 'auto');

  const minor = editor.createState();
  for (const [string, fret] of [[0, 0], [1, 1], [2, 2], [3, 2], [4, 0]]) editor.setNote(minor, string, fret);
  assert.equal(minor.columns[0].ac, 'Am');

  const flat = editor.createState();
  for (const [string, fret] of [[0, 1], [1, 3], [2, 3], [3, 3], [4, 1]]) editor.setNote(flat, string, fret);
  assert.equal(flat.columns[0].ac, 'Bb');

  const inversion = editor.createState();
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2]]) editor.setNote(inversion, string, fret);
  assert.equal(inversion.columns[0].ac, 'C/E');
});

test('recognizes common seventh qualities without confusing their roots', () => {
  const dominant = editor.createState();
  for (const [string, fret] of [[0, 1], [1, 0], [2, 0], [3, 0], [4, 2], [5, 3]]) editor.setNote(dominant, string, fret);
  assert.equal(dominant.columns[0].ac, 'G7');

  const minorSeventh = editor.createState();
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2], [4, 0]]) editor.setNote(minorSeventh, string, fret);
  // The open A-minor seventh shape is A-C-E-G.
  assert.equal(minorSeventh.columns[0].ac, 'Am7');

  const majorSeventh = editor.createState();
  for (const [string, fret] of [[0, 0], [1, 0], [2, 0], [3, 2], [4, 3]]) editor.setNote(majorSeventh, string, fret);
  assert.equal(majorSeventh.columns[0].ac, 'Cmaj7');

  assert.equal(editor.recognizeChord({ 0: 0, 1: 3, 2: 0 }), null, 'a shape outside the supported triad/seventh families is left unnamed');
});

test('manual labels, including intentionally blank labels, survive note edits; inferred labels track edits and reloads', () => {
  const manual = editor.createState();
  editor.setChord(manual, 'F#');
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2], [4, 3]]) editor.setNote(manual, string, fret);
  assert.equal(manual.columns[0].ac, 'F#');
  assert.equal(manual.columns[0].acSource, 'manual');

  const blankManual = editor.createState();
  editor.setChord(blankManual, '');
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2], [4, 3]]) editor.setNote(blankManual, string, fret);
  assert.equal(blankManual.columns[0].ac, '');

  const automatic = editor.createState();
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2], [4, 3]]) editor.setNote(automatic, string, fret);
  assert.equal(automatic.columns[0].ac, 'C');
  const codec = require('../tab-post.js');
  const restored = codec.decode(codec.encode(automatic, editor.render(automatic)));
  assert.equal(restored.columns[0].acSource, 'auto');
  editor.setNote({ columns: restored.columns, current: 0 }, 1, 3);
  assert.equal(restored.columns[0].ac, undefined, 'an inferred label is cleared when edited notes no longer match a supported chord');
});

test('does not guess power chords, ambiguous diminished roots, or sequential picking notes', () => {
  const power = editor.createState();
  editor.setNote(power, 5, 5);
  editor.setNote(power, 4, 7);
  assert.equal(power.columns[0].ac, undefined);

  // C-Eb-Gb-A is symmetric and yields four equally plausible diminished-seventh roots.
  assert.equal(editor.recognizeChord({ 5: 8, 4: 6, 3: 4, 2: 2 }), null);

  const picking = editor.createState();
  editor.setMode(picking, 'picking');
  for (const [string, fret] of [[0, 0], [1, 1], [2, 0], [3, 2], [4, 3]]) editor.setNote(picking, string, fret);
  assert.equal(picking.columns[0].ac, undefined);
  editor.setMode(picking, 'chord');
  assert.equal(picking.columns[0].ac, 'C', 'switching back to chord mode recomputes the simultaneous notes');
});

test('removeMoment preserves remaining order and data when deleting the selected moment', () => {
  const state = editor.createState();
  editor.setChord(state, 'Am'); editor.setNote(state, 0, 2);
  editor.move(state, 1); editor.setMode(state, 'picking'); editor.setChord(state, 'DELETE'); editor.setNote(state, 1, 5);
  editor.move(state, 1); editor.setMode(state, 'chord'); editor.setChord(state, 'G'); editor.setNote(state, 5, 3);
  editor.move(state, 1); editor.setChord(state, 'C'); editor.setNote(state, 2, 7);
  state.current = 1;

  const result = editor.removeMoment(state);
  assert.equal(result.clearedLast, false);
  assert.equal(state.columns.length, 3);
  assert.deepEqual(state.columns.map(column => column.ac), ['Am', 'G', 'C']);
  assert.equal(state.columns[0][0], 2);
  assert.equal(state.columns[1][5], 3);
  assert.equal(state.columns[2][2], 7);
  assert.equal(state.columns[1].mode, 'chord', 'the following moment keeps its mode');
  assert.equal(state.current, 1, "the playhead stays at the removed moment position");
  assert.equal(state.columns[state.current].ac, 'G', 'the next moment at that position is selected');
});

test('removeMoment from the active slot selects the next moment, or prior last', () => {
  const state = editor.createState();
  editor.setChord(state, 'Am');
  editor.move(state, 1); editor.setChord(state, 'DELETE');
  editor.move(state, 1); editor.setChord(state, 'G');
  state.current = 1;
  editor.removeMoment(state);
  assert.deepEqual(state.columns.map(column => column.ac), ['Am', 'G']);
  assert.equal(state.current, 1);
  assert.equal(state.columns[state.current].ac, 'G');

  editor.removeMoment(state);
  assert.equal(state.columns.length, 1);
  assert.equal(state.current, 0);
  assert.equal(state.columns[0].ac, 'Am');
});

test('removing the only moment clears notes but retains its mode and an editable slot', () => {
  const state = editor.createState();
  editor.setMode(state, 'picking');
  editor.setChord(state, 'Am7');
  editor.setNote(state, 0, 3);
  const result = editor.removeMoment(state);
  assert.deepEqual(result, { removed: true, clearedLast: true, current: 0, remaining: 1 });
  assert.deepEqual(state, { columns: [{ mode: 'picking' }], current: 0 });
});

test('removeMoment rejects an empty or malformed editor state without throwing', () => {
  assert.equal(editor.removeMoment(null), null);
  assert.equal(editor.removeMoment({ columns: [], current: 0 }), null);
});


test('legacy chord labels without provenance are kept manual when notes change', () => {
  const state = { columns: [{ mode: 'chord', ac: 'C', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 }], current: 0 };
  editor.recognizeMissingChords(state);
  assert.equal(state.columns[0].ac, 'C');
  assert.equal(state.columns[0].acSource, 'manual');
  editor.setNote(state, 4, 3);
  assert.equal(state.columns[0].ac, 'C', 'legacy title does not disappear when its notes change');

  const unhydrated = { columns: [{ mode: 'chord', ac: 'C', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 }], current: 0 };
  editor.setNote(unhydrated, 4, 3);
  assert.equal(unhydrated.columns[0].ac, 'C', 'note editing is safe even before migration is applied');
});

test('recognizeMissingChords migrates empty labels on every chord moment without changing notes or picking data', () => {
  const state = { columns: [
    { mode: 'chord', ac: '', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 },
    { mode: 'picking', ac: 'fingerstyle', 0: 5, 2: 7 },
    { mode: 'chord', ac: '', 5: 3, 4: 2, 3: 0, 2: 0, 1: 0 }
  ], current: 1 };
  const before = JSON.parse(JSON.stringify(state.columns));
  editor.recognizeMissingChords(state);
  assert.equal(state.columns[0].ac, 'C');
  assert.equal(state.columns[0].acSource, 'auto');
  assert.deepEqual(Object.fromEntries(Object.entries(state.columns[0]).filter(([key]) => /^\\d$/.test(key))), Object.fromEntries(Object.entries(before[0]).filter(([key]) => /^\\d$/.test(key))));
  assert.equal(state.columns[1].mode, before[1].mode, 'fingerstyle mode stays unchanged');
  assert.equal(state.columns[1].ac, before[1].ac, 'fingerstyle label stays unchanged');
  assert.equal(state.columns[1].acSource, 'manual', 'legacy fingerstyle label is only tagged, not replaced');
  assert.equal(state.columns[1][0], before[1][0]);
  assert.equal(state.columns[1][2], before[1][2]);
  assert.equal(state.columns[2].ac, 'G');
  assert.equal(state.columns[2].acSource, 'auto');
  assert.equal(state.current, 1);
});

test('explicit manual labels and already automatic labels keep their provenance', () => {
  const state = { columns: [
    { mode: 'chord', ac: 'My chord', acSource: 'manual', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 },
    { mode: 'chord', ac: 'C', acSource: 'auto', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 }
  ], current: 0 };
  editor.recognizeMissingChords(state);
  editor.setNote(state, 4, 3);
  assert.equal(state.columns[0].ac, 'My chord');
  assert.equal(state.columns[0].acSource, 'manual');
  state.current = 1;
  editor.setNote(state, 4, 3);
  assert.equal(state.columns[1].ac, 'C/E');
  assert.equal(state.columns[1].acSource, 'auto');
});
