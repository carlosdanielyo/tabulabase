/* Validação e renderização segura dos links externos das publicações. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TabulaPostLinks = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {

  const BLOCKED_LINK_HOSTS = ["xvideos.com", "xhamster.com", "xnxx.com", "pornhub.com", "redtube.com", "youporn.com", "snapdo.com", "livejasmin.com", "youjizz.com", "tube8.com", "dmm.co.jp", "cam4.com", "hardsextube.com", "e-hentai.org", "beeg.com", "2ch.net", "kickass.to", "myfreecams.com", "imagefap.com", "chaturbate.com", "4chan.org", "drtuber.com", "adnxs.com", "webalta.ru", "abril.com.br", "lxxx.com", "largeporntube.com", "adultfriendfinder.com", "porn.com", "perfectgirls.com", "xtube.com", "nuvid.com", "nudevista.com", "video-one.com", "porntube.com", "bravotube.com", "yourlust.com", "fucked-tube.com", "spankwire.com", "adam4adam.com", "motherless.com", "pornerbros.com", "batepapo.uol.com.br", "4tube.com", "sunporno.com", "eroprofile.com", "say-move.org", "streamcloud.eu", "pornmd.com", "keezmovies.com", "h2porn.com", "contenko.com", "xhamstercams.com", "pornhublive.com", "ryushare.com", "alphaporno.com", "anysex.com", "adult-empire.com", "brazzers.com", "sambaporno.com", "claro-search.com", "tubegalore.com", "videosexarchive.com", "exhentai.org", "tnaflix.com", "redtubelive.com", "vporn.com", "fakku.net", "anitube.se", "pornoxo.com", "freeones.com", "youjizzlive.com", "petardas.com", "woozworld.com", "literotica.com", "dojki.com", "manhunt.net", "ashemaletube.com", "ultrasurf.us", "gayromeo.com", "liveinternet.ru", "roulettebotplus.com", "xn--pornshara-n5a.com"];
  function blockedLinkHost(host) {
    host = host.toLowerCase().replace(/\.+$/, '');
    return BLOCKED_LINK_HOSTS.some(domain => host === domain || host.endsWith('.' + domain));
  }
  const MAX_LINKS = 5;
  const MAX_LABEL_CHARS = 100;
  const MAX_URL_CHARS = 2048;
  const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  function validate(links) {
    if (!Array.isArray(links) || links.length > MAX_LINKS) {
      throw new Error("Adicione no máximo 5 links externos.");
    }
    return links.map((item, index) => {
      const label = String(item?.label ?? "").trim();
      const url = String(item?.url ?? "").trim();
      if (!label || !url) throw new Error(`Preencha o nome e a URL do link ${index + 1}, ou deixe ambos vazios.`);
      if (label.length > MAX_LABEL_CHARS) throw new Error(`O nome do link ${index + 1} deve ter até 100 caracteres.`);
      if (url.length > MAX_URL_CHARS) throw new Error(`A URL do link ${index + 1} deve ter até 2.048 caracteres.`);
      let parsed;
      try { parsed = new URL(url); } catch (_) { throw new Error(`Informe uma URL válida para o link ${index + 1}.`); }
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname || parsed.username || parsed.password) {
        throw new Error(`O link ${index + 1} deve ser HTTP(S), ter um host e não conter credenciais.`);
      }
      if (blockedLinkHost(parsed.hostname)) throw new Error(`O domínio do link ${index + 1} está bloqueado.`);
      return { label, url: parsed.href };
    });
  }

  function fromRows(rows) {
    const links = [];
    for (const row of rows) {
      const label = String(row.label ?? "").trim();
      const url = String(row.url ?? "").trim();
      if (!label && !url) continue;
      links.push({ label, url });
    }
    return validate(links);
  }

  function render(links) {
    if (!Array.isArray(links) || !links.length) return "";
    // Stored data may predate validation or have been written outside this UI.
    // Filter per entry so one unsafe legacy URL cannot hide safe sibling links.
    const safe = [];
    for (const entry of links.slice(0, MAX_LINKS)) {
      try { safe.push(...validate([entry])); } catch (_) { /* never render an invalid destination */ }
    }
    if (!safe.length) return "";
    return `<ul class="post-external-links" aria-label="Links externos">${safe.map(link =>
      `<li><a href="${escapeHTML(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(link.label)} <span class="external-link-host">(${escapeHTML(new URL(link.url).host)})</span></a></li>`
    ).join("")}</ul>`;
  }

  function isMissingColumn(error) {
    const text = `${error?.code || ""} ${error?.message || ""} ${error?.details || ""}`.toLowerCase();
    if (!text.includes("external_links")) return false;
    return error?.code === "42703" || error?.code === "PGRST204" || text.includes("column") || text.includes("schema cache") || text.includes("does not exist") || text.includes("could not find");
  }

  return { MAX_LINKS, MAX_LABEL_CHARS, MAX_URL_CHARS, validate, fromRows, render, isMissingColumn };
});
