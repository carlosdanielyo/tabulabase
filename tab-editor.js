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
    ensureColumn(state)[stringIndex] = fret;
  }
  function setChord(state, chord) { ensureColumn(state).ac = String(chord || "").slice(0, 12); }
  function move(state, delta) {
    if (delta > 0) {
      if (state.current === state.columns.length - 1) state.columns.push({});
      state.current = Math.min(state.columns.length - 1, state.current + 1);
    } else state.current = Math.max(0, state.current + delta);
  }
  function clear(state) { state.columns[state.current] = {}; }
  function render(state) {
    const cols = state.columns.length ? state.columns : [{}];
    const widths = cols.map(col => Math.max(3, String(col.ac || "").length + 1,
      ...STRINGS.map((_, i) => String(col[i] == null ? "" : col[i]).length + 1)));
    const hasChords = cols.some(col => col.ac);
    const chordLine = hasChords
      ? "   " + cols.map((col, i) => String(col.ac || "").padEnd(widths[i])).join("").trimEnd() + "\n"
      : "";
    const lines = STRINGS.map((name, stringIndex) => name + "|" + cols.map((col, i) =>
      "-" + String(col[stringIndex] == null ? "" : col[stringIndex]).padEnd(widths[i] - 1, "-")
    ).join("") + "|");
    return chordLine + lines.join("\n");
  }
  return { STRINGS, createState, setNote, setChord, move, clear, render };
});
