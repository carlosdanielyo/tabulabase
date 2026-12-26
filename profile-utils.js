/* Validação e normalização compartilhadas pelo perfil. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TabulaProfileUtils = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const BLOCKED_LINK_HOSTS = ["xvideos.com", "xhamster.com", "xnxx.com", "pornhub.com", "redtube.com", "youporn.com", "snapdo.com", "livejasmin.com", "youjizz.com", "tube8.com", "dmm.co.jp", "cam4.com", "hardsextube.com", "e-hentai.org", "beeg.com", "2ch.net", "kickass.to", "myfreecams.com", "imagefap.com", "chaturbate.com", "4chan.org", "drtuber.com", "adnxs.com", "webalta.ru", "abril.com.br", "lxxx.com", "largeporntube.com", "adultfriendfinder.com", "porn.com", "perfectgirls.com", "xtube.com", "nuvid.com", "nudevista.com", "video-one.com", "porntube.com", "bravotube.com", "yourlust.com", "fucked-tube.com", "spankwire.com", "adam4adam.com", "motherless.com", "pornerbros.com", "batepapo.uol.com.br", "4tube.com", "sunporno.com", "eroprofile.com", "say-move.org", "streamcloud.eu", "pornmd.com", "keezmovies.com", "h2porn.com", "contenko.com", "xhamstercams.com", "pornhublive.com", "ryushare.com", "alphaporno.com", "anysex.com", "adult-empire.com", "brazzers.com", "sambaporno.com", "claro-search.com", "tubegalore.com", "videosexarchive.com", "exhentai.org", "tnaflix.com", "redtubelive.com", "vporn.com", "fakku.net", "anitube.se", "pornoxo.com", "freeones.com", "youjizzlive.com", "petardas.com", "woozworld.com", "literotica.com", "dojki.com", "manhunt.net", "ashemaletube.com", "ultrasurf.us", "gayromeo.com", "liveinternet.ru", "roulettebotplus.com", "xn--pornshara-n5a.com"];
  function blockedLinkHost(host) {
    host = host.toLowerCase().replace(/\.+$/, '');
    return BLOCKED_LINK_HOSTS.some(domain => host === domain || host.endsWith('.' + domain));
  }
  const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
  const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
  const MAX_EXTERNAL_LINKS = 5;
  const MAX_EXTERNAL_LINK_LABEL = 100;
  const MAX_EXTERNAL_LINK_URL = 2048;

  function normalizeBio(value) {
    return String(value ?? '').replace(/\0/g, '').replace(/\r\n?/g, '\n').trim().slice(0, 500);
  }
  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function validateAvatarFile(file) {
    if (!file) return 'Escolha uma imagem.';
    if (!ALLOWED_TYPES.has(String(file.type || '').toLowerCase())) return 'Use uma imagem JPEG, PNG ou WebP.';
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_AVATAR_BYTES) return 'A imagem deve ter no máximo 2 MB.';
    return null;
  }
  function validateImageDimensions(width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return 'Não foi possível ler as dimensões da imagem.';
    if (width > 6000 || height > 6000 || width * height > 24000000) return 'A imagem tem dimensões grandes demais.';
    return null;
  }
  function validAvatarPath(path, userId) {
    if (typeof path !== 'string' || typeof userId !== 'string' || !userId) return false;
    const escapedId = userId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('^' + escapedId + '/' + UUID + '\\.webp$','i').test(path);
  }
  function validateExternalLinks(value) {
    if (!Array.isArray(value)) return { links: [], error: 'Os links precisam estar em uma lista válida.' };
    const links = [];
    for (const entry of value) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { links: [], error: 'Confira os dados de cada link.' };
      const label = String(entry.label ?? '').trim();
      const rawUrl = String(entry.url ?? '').trim();
      if (!label && !rawUrl) continue;
      if (!label) return { links: [], error: 'Dê um nome para cada link.' };
      if (label.length > MAX_EXTERNAL_LINK_LABEL) return { links: [], error: `O nome de cada link pode ter até ${MAX_EXTERNAL_LINK_LABEL} caracteres.` };
      if (!rawUrl) return { links: [], error: 'Informe o endereço de cada link.' };
      if (rawUrl.length > MAX_EXTERNAL_LINK_URL) return { links: [], error: `Cada endereço pode ter até ${MAX_EXTERNAL_LINK_URL} caracteres.` };
      if ([...rawUrl].some(char => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)) return { links: [], error: 'Os endereços não podem conter espaços ou caracteres de controle.' };
      if (!(rawUrl.toLowerCase().startsWith('http://') || rawUrl.toLowerCase().startsWith('https://'))) return { links: [], error: 'Use apenas links que comecem com http:// ou https://.' };
      let parsed;
      try { parsed = new URL(rawUrl); } catch (_) { return { links: [], error: 'Um dos endereços não é válido.' }; }
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return { links: [], error: 'Use um endereço HTTP ou HTTPS válido, sem credenciais.' };
      if (blockedLinkHost(parsed.hostname)) return { links: [], error: 'Este domínio está bloqueado.' };
      links.push({ label, url: parsed.href });
    }
    if (links.length > MAX_EXTERNAL_LINKS) return { links: [], error: `Você pode adicionar até ${MAX_EXTERNAL_LINKS} links.` };
    return { links, error: null };
  }
  function safeExternalLinks(value) {
    if (!Array.isArray(value)) return [];
    const safe = [];
    for (const entry of value) {
      if (safe.length >= MAX_EXTERNAL_LINKS) break;
      const result = validateExternalLinks([entry]);
      if (!result.error && result.links.length) safe.push(result.links[0]);
    }
    return safe;
  }
  return { MAX_AVATAR_BYTES, MAX_EXTERNAL_LINKS, MAX_EXTERNAL_LINK_LABEL, MAX_EXTERNAL_LINK_URL, normalizeBio, escapeHTML, validateAvatarFile, validateImageDimensions, validAvatarPath, validateExternalLinks, safeExternalLinks };
});
