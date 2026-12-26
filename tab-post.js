/* Versioned posts.tab codec and bounded visual renderer. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TabulaTabPost = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MARKER = "TABULABASE_VISUAL/1\n";
  const STRINGS = ["e", "B", "G", "D", "A", "E"];
  const MAX_COLUMNS = 500;
  const MAX_POST_CHARS = 20000;
  const MAX_INPUT_CODE_UNITS = MAX_POST_CHARS * 2;
  const MAX_TEXT = MAX_POST_CHARS;
  const MAX_RENDER_CELLS = 1200;
  const MAX_FEED_CELLS = 12000;
  const MAX_PROFILE_CELLS = 6000;
  const MAX_FEED_HTML_CHARS = 1000000;
  const MAX_PROFILE_HTML_CHARS = 600000;
  const MAX_RENDER_HTML_CHARS = 100000;
  const escapeHTML = value => String(value).replace(/[&<>\"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);
  function unicodeLength(value) {
    let count = 0;
    for (const _ of String(value)) count++;
    return count;
  }

  function cleanColumn(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const mode = value.mode === "picking" ? "picking" : value.mode === "chord" || value.mode == null ? "chord" : null;
    if (!mode) return null;
    const column = { mode };
    if (value.ac != null) {
      if (typeof value.ac !== "string" || value.ac.length > 32) return null;
      column.ac = value.ac;
    }
    if (value.acSource != null) {
      if (value.acSource !== "manual" && value.acSource !== "auto") return null;
      column.acSource = value.acSource;
    }
    for (let index = 0; index < STRINGS.length; index++) {
      if (value[index] == null) continue;
      if (!Number.isInteger(value[index]) || value[index] < 0 || value[index] > 36) return null;
      column[index] = value[index];
    }
    return column;
  }

  function encode(state, fallbackText) {
    if (!state || !Array.isArray(state.columns) || state.columns.length < 1 || state.columns.length > MAX_COLUMNS) return null;
    const columns = state.columns.map(cleanColumn);
    if (columns.some(column => !column)) return null;
    const text = String(fallbackText == null ? "" : fallbackText);
    if (unicodeLength(text) > MAX_TEXT) return null;
    return MARKER + JSON.stringify({ version: 1, columns, text });
  }

  function decode(raw) {
    if (typeof raw !== "string" || raw.length > MAX_INPUT_CODE_UNITS || unicodeLength(raw) > MAX_POST_CHARS || !raw.startsWith(MARKER)) return null;
    try {
      const data = JSON.parse(raw.slice(MARKER.length));
      if (!data || data.version !== 1 || !Array.isArray(data.columns) || data.columns.length < 1 || data.columns.length > MAX_COLUMNS || typeof data.text !== "string" || unicodeLength(data.text) > MAX_TEXT) return null;
      const columns = data.columns.map(cleanColumn);
      if (columns.some(column => !column)) return null;
      return { version: 1, columns, text: data.text };
    } catch (_) { return null; }
  }

  function fallbackText(raw, maxChars = 850) {
    if (typeof raw !== "string") return "";
    const limit = Math.max(0, Math.min(20000, Number.isInteger(maxChars) ? maxChars : 850));
    if (!raw.startsWith(MARKER)) return raw.slice(0, limit);
    const data = decode(raw);
    if (data) return data.text.slice(0, limit);
    // Do not leak an invalid/unknown JSON envelope into the text UI.
    if (raw.length > MAX_INPUT_CODE_UNITS || unicodeLength(raw) > MAX_POST_CHARS) return "Tablatura visual muito grande para exibir com segurança.";
    try {
      const parsed = JSON.parse(raw.slice(MARKER.length));
      if (parsed && typeof parsed.text === "string" && unicodeLength(parsed.text) <= MAX_TEXT) return parsed.text.slice(0, limit);
    } catch (_) {}
    return "Tablatura visual inválida ou incompatível; o conteúdo não pode ser reconstruído com segurança.";
  }

  function render(raw, options = {}) {
    const data = decode(raw);
    if (!data) return null;
    let cost = 0;
    const maxFretByColumn = data.columns.map(column => Math.max(4, ...STRINGS.map((_, stringIndex) => Number.isInteger(column[stringIndex]) ? column[stringIndex] : 0)));
    for (const maxFret of maxFretByColumn) cost += (maxFret + 1) * 7; // six string cells plus fret labels
    const perPostLimit = Number.isSafeInteger(options.maxCells) ? Math.max(0, options.maxCells) : MAX_RENDER_CELLS;
    if (cost > MAX_RENDER_CELLS || cost > perPostLimit) return null;
    const budget = options.budget;
    if (budget && (!Number.isSafeInteger(budget.remaining) || cost > budget.remaining)) return null;

    const moments = data.columns.map((column, index) => {
      const mode = column.mode === "picking" ? "Dedilhado" : "Acorde";
      const chord = column.ac ? ` <span class="post-chord-name">${escapeHTML(column.ac)}</span>` : "";
      const maxFret = maxFretByColumn[index];
      const fretNumbers = Array.from({ length: maxFret + 1 }, (_, fret) => `<span class="post-fret-number">${fret === 0 ? "solta" : fret}</span>`).join("");
      const strings = STRINGS.map((name, stringIndex) => {
        const note = column[stringIndex];
        const cells = Array.from({ length: maxFret + 1 }, (_, fret) => {
          const selected = note === fret;
          const accessible = fret === 0 ? `Casa 0, corda ${name}, ${selected ? "nota solta" : "sem nota"}` : `Corda ${name}, casa ${fret}${selected ? ", nota marcada" : ""}`;
          return `<span class="post-fret-cell${selected ? " selected" : ""}" aria-label="${escapeHTML(accessible)}">${selected ? `<i aria-hidden="true">${fret === 0 ? "○" : fret}</i>` : ""}</span>`;
        }).join("");
        return `<div class="post-string-row"><b class="post-string-name">${name}</b>${cells}</div>`;
      }).join("");
      return `<section class="post-moment" aria-label="Momento ${index + 1}, ${mode}${column.ac ? ` ${escapeHTML(column.ac)}` : ""}"><h4>${mode} · Momento ${index + 1}${chord}</h4><div class="post-board-scroll"><div class="post-board" role="img" aria-label="Braço de violão, momento ${index + 1}"><div class="post-fret-numbers"><span class="post-string-name"></span>${fretNumbers}</div>${strings}</div></div></section>`;
    }).join("");
    const html = `<div class="post-fretboards" aria-label="${data.columns.length} ${data.columns.length === 1 ? "momento" : "momentos"}">${moments}</div><details class="post-tab-text"><summary>Ver tablatura em texto</summary><pre>${escapeHTML(data.text)}</pre></details>`;
    if (html.length > MAX_RENDER_HTML_CHARS) return null;
    const htmlBudget = options.htmlBudget;
    if (htmlBudget && (!Number.isSafeInteger(htmlBudget.remaining) || html.length > htmlBudget.remaining)) return null;
    if (budget) budget.remaining -= cost;
    if (htmlBudget) htmlBudget.remaining -= html.length;
    return html;
  }

  return { MARKER, MAX_COLUMNS, MAX_POST_CHARS, MAX_INPUT_CODE_UNITS, MAX_RENDER_CELLS, MAX_FEED_CELLS, MAX_PROFILE_CELLS, MAX_FEED_HTML_CHARS, MAX_PROFILE_HTML_CHARS, MAX_RENDER_HTML_CHARS, encode, decode, render, fallbackText, unicodeLength };
});
