/* Editor de tablatura compatível com o campo legado posts.tab (texto ASCII). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TabulaTabEditor = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const STRINGS = ["e", "B", "G", "D", "A", "E"];
  // Standard tuning, MIDI note numbers from the highest string to the lowest.
  const OPEN_MIDI = [64, 59, 55, 50, 45, 40];
  const NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  const CHORD_TYPES = [
    { suffix: "", intervals: [0, 4, 7] },
    { suffix: "m", intervals: [0, 3, 7] },
    { suffix: "7", intervals: [0, 4, 7, 10] },
    { suffix: "maj7", intervals: [0, 4, 7, 11] },
    { suffix: "m7", intervals: [0, 3, 7, 10] },
    { suffix: "m7b5", intervals: [0, 3, 6, 10] },
    { suffix: "mMaj7", intervals: [0, 3, 7, 11] },
    { suffix: "dim7", intervals: [0, 3, 6, 9] }
  ];
  const createState = () => ({ columns: [{}], current: 0 });
  const ensureColumn = state => state.columns[state.current] || (state.columns[state.current] = {});

  function recognizeChord(column) {
    if (!column || column.mode === "picking") return null;
    const notes = [];
    for (let stringIndex = 0; stringIndex < STRINGS.length; stringIndex++) {
      const fret = column[stringIndex];
      if (Number.isInteger(fret) && fret >= 0 && fret <= 36) {
        notes.push({ midi: OPEN_MIDI[stringIndex] + fret, pc: (OPEN_MIDI[stringIndex] + fret) % 12 });
      }
    }
    const pitchClasses = [...new Set(notes.map(note => note.pc))].sort((a, b) => a - b);
    // Two-note/power chords and incomplete shapes do not identify a unique chord.
    if (pitchClasses.length !== 3 && pitchClasses.length !== 4) return null;

    const matches = [];
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        if (type.intervals.length !== pitchClasses.length) continue;
        const expected = type.intervals.map(interval => (root + interval) % 12).sort((a, b) => a - b);
        if (expected.every((pitch, index) => pitch === pitchClasses[index])) {
          matches.push({ root, suffix: type.suffix });
        }
      }
    }
    // Symmetric or enharmonic shapes can have multiple plausible roots. Do not guess.
    if (matches.length !== 1) return null;

    const bass = notes.reduce((lowest, note) => note.midi < lowest.midi ? note : lowest);
    const { root, suffix } = matches[0];
    return `${NOTE_NAMES[root]}${suffix}${bass.pc === root ? "" : `/${NOTE_NAMES[bass.pc]}`}`;
  }

  function updateAutomaticChord(column) {
    // Legacy visual posts had chord labels but no provenance field. Treat those
    // labels as manual; only labels explicitly tagged auto may be replaced.
    if (column.acSource === "manual" || (column.ac && column.acSource !== "auto")) return;
    const name = recognizeChord(column);
    if (name) {
      column.ac = name;
      column.acSource = "auto";
    } else if (column.acSource === "auto") {
      delete column.ac;
    }
  }

  function recognizeMissingChords(state) {
    if (!state || !Array.isArray(state.columns)) return state;
    for (const column of state.columns) {
      if (!column) continue;
      if (column.acSource === "manual") continue;
      if (column.ac && column.acSource !== "auto") {
        // A populated label without provenance predates auto-recognition.
        column.acSource = "manual";
        continue;
      }
      if (column.mode === "picking") continue;
      const name = recognizeChord(column);
      if (name) {
        column.ac = name;
        column.acSource = "auto";
      }
    }
    return state;
  }

  function setNote(state, stringIndex, fret) {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex >= STRINGS.length) return;
    if (!Number.isInteger(fret) || fret < 0 || fret > 12) return;
    const col = ensureColumn(state);
    if (col[stringIndex] === fret) delete col[stringIndex];
    else col[stringIndex] = fret;
    updateAutomaticChord(col);
    return col[stringIndex] === fret;
  }
  // O mesmo timbre e afinação do Easy Tabs. O contexto nasce no próprio toque.
  const OPEN_FREQUENCIES = [329.6, 246.9, 196, 146.8, 110, 82.4];
  let audioContext;
  function playNote(stringIndex, fret, host = globalThis) {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex >= OPEN_FREQUENCIES.length || !Number.isInteger(fret) || fret < 0 || fret > 12) return false;
    try {
      const Audio = host.AudioContext || host.webkitAudioContext;
      if (!Audio) return false;
      audioContext = audioContext || new Audio();
      if (audioContext.state === "suspended") {
        const resumed = audioContext.resume();
        if (resumed && typeof resumed.catch === "function") resumed.catch(() => {});
      }
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "triangle";
      oscillator.frequency.value = OPEN_FREQUENCIES[stringIndex] * Math.pow(2, fret / 12);
      gain.gain.setValueAtTime(0.3, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 1);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + 1);
      return true;
    } catch (_) { return false; }
  }
  function setChord(state, chord) {
    const column = ensureColumn(state);
    column.ac = String(chord || "").slice(0, 12);
    column.acSource = "manual";
  }
  function setMode(state, mode) {
    if (mode !== "chord" && mode !== "picking") return;
    const column = ensureColumn(state);
    column.mode = mode;
    if (mode === "picking" && column.acSource === "auto") delete column.ac;
    if (mode === "chord") updateAutomaticChord(column);
  }
  function move(state, delta) {
    if (delta > 0) {
      if (state.current === state.columns.length - 1) {
        state.columns.push({ mode: ensureColumn(state).mode || "chord" });
      }
      state.current = Math.min(state.columns.length - 1, state.current + 1);
    } else state.current = Math.max(0, state.current + delta);
  }
  function clear(state) { state.columns[state.current] = ensureColumn(state).mode === "picking" ? { mode: "picking" } : {}; }
  function removeMoment(state) {
    if (!state || !Array.isArray(state.columns) || state.columns.length === 0) return null;
    const currentIndex = Number.isInteger(state.current)
      ? Math.max(0, Math.min(state.current, state.columns.length - 1))
      : 0;
    const activeColumn = state.columns[currentIndex] || {};
    if (state.columns.length === 1) {
      // Keep one editable moment; preserve its mode, but clear its notes/chord.
      state.columns[0] = activeColumn.mode ? { mode: activeColumn.mode } : {};
      state.current = 0;
      return { removed: true, clearedLast: true, current: 0, remaining: 1 };
    }

    state.columns.splice(currentIndex, 1);
    const activeIndex = state.columns.indexOf(activeColumn);
    // Keep the same active moment when deleting elsewhere. If the active one
    // was deleted, select the next moment at that position, or the new last.
    state.current = activeIndex >= 0 ? activeIndex : Math.min(currentIndex, state.columns.length - 1);
    return { removed: true, clearedLast: false, current: state.current, remaining: state.columns.length };
  }
  function render(state) {
    const cols = state.columns.length ? state.columns : [{}];
    const blocks = [];
    const widthOf = col => Math.max(3, String(col.ac || "").length + 1,
      ...STRINGS.map((_, i) => String(col[i] == null ? "" : col[i]).length + 1));
    for (let index = 0; index < cols.length;) {
      const first = index;
      const picking = cols[index].mode === "picking";
      index++;
      while (index < cols.length && (cols[index].mode === "picking") === picking) index++;
      const group = cols.slice(first, index);

      if (picking) {
        // Keep the established picking layout: its columns are successive
        // moments, not fret coordinates.
        const widths = group.map(widthOf);
        const chordLine = group.some(col => col.ac)
          ? "   " + group.map((col, i) => String(col.ac || "").padEnd(widths[i])).join("").trimEnd() + "\n"
          : "";
        const lines = STRINGS.map((name, stringIndex) => name + "|" + group.map((col, i) => "-" +
          String(col[stringIndex] == null ? "" : col[stringIndex]).padEnd(widths[i] - 1, "-")).join("") + "|");
        blocks.push(`Dedilhado — momentos ${first + 1} a ${index}\n` + chordLine + lines.join("\n"));
        continue;
      }

      // Chord mode is a fretboard: each cell is the actual fret index (0 is
      // the open string). Empty frets remain visible, so positions never shift
      // or imply a note that the player did not enter.
      const moments = group.map((col, offset) => {
        const frets = STRINGS.map((_, stringIndex) => col[stringIndex]);
        const maxFret = Math.max(0, ...frets.filter(Number.isInteger));
        const labels = Array.from({ length: maxFret + 1 }, (_, fret) => String(fret).padStart(2, " ")).join(" ");
        const cellsFor = stringIndex => Array.from({ length: maxFret + 1 }, (_, fret) =>
          col[stringIndex] === fret ? String(fret).padStart(2, " ") : "--").join(" ");
        const title = `Momento ${first + offset + 1}${col.ac ? ` — ${col.ac}` : ""}`;
        const cellWidth = 3 * (maxFret + 1) - 1;
        const leadingWidth = offset === 0 ? 2 : 0;
        const width = Math.max(cellWidth + leadingWidth, title.length);
        return { title, labels, cellsFor, width, leadingWidth };
      });
      const titleLine = moments.map(moment => moments.length === 1
        ? moment.title : moment.title.padEnd(moment.width)).join(" | ");
      const fretLine = moments.map((moment, offset) => {
        const labels = (offset === 0 ? "  " : "") + moment.labels;
        return moments.length === 1 ? labels : labels.padEnd(moment.width);
      }).join(" | ");
      const lines = STRINGS.map((name, stringIndex) => name + "|" + moments.map(moment => {
        const cells = moment.cellsFor(stringIndex);
        return moments.length === 1 ? cells : cells.padEnd(moment.width - moment.leadingWidth);
      }).join(" | ") + "|");
      blocks.push(titleLine + "\n" + fretLine + "\n" + lines.join("\n"));
    }
    return blocks.join("\n\n");
  }

  return { STRINGS, createState, setNote, playNote, setChord, setMode, move, clear, removeMoment, render, recognizeChord, recognizeMissingChords };
});
