/* Editor de tablatura compatível com o campo legado posts.tab (texto ASCII). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TabulaTabEditor = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const STRINGS = ["e", "B", "G", "D", "A", "E"];
  const createState = () => ({ columns: [{}], current: 0 });
  const ensureColumn = state => state.columns[state.current] || (state.columns[state.current] = {});
  function setNote(state, stringIndex, fret) {
    if (!Number.isInteger(stringIndex) || stringIndex < 0 || stringIndex >= STRINGS.length) return;
    if (!Number.isInteger(fret) || fret < 0 || fret > 12) return;
    const col = ensureColumn(state);
    if (col[stringIndex] === fret) { delete col[stringIndex]; return false; }
    col[stringIndex] = fret;
    return true;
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
  function setChord(state, chord) { ensureColumn(state).ac = String(chord || "").slice(0, 12); }
  function setMode(state, mode) {
    if (mode === "chord" || mode === "picking") ensureColumn(state).mode = mode;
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

  return { STRINGS, createState, setNote, playNote, setChord, setMode, move, clear, render };
});
