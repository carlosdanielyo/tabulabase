/* Shared Tabulabase comment moderation. A conservative phrase filter, not a guarantee. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TabulaCommentModeration = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_LENGTH = 1000;
  // Keep these terms in sync with public.tabula_comment_body_allowed() in the SQL migration.
  const BLOCKED = [
    /(?:^| )(?:puta|puto|arrombado|arrombada|babaca|imbecil|idiota|retardado|retardada|viado|veado)(?: |$)/,
    /(?:^| )(?:caralho|porra|merda|foda|fodase|foder|fodendo|fodido|fodida|fudendo|fudido|fudida)(?: |$)/,
    /(?:^| )(?:sexo|transar|transa|transando|transou|penis|vagina|vulva|buceta|clitoris|boquete|masturbar|masturbacao|gozar|gozando|gozada|tesao|nude|nudes|punheta|siririca|ejacular|ejaculacao)(?: |$)/,
    /(?:^| )(?:filho da puta|filha da puta|vai tomar no cu|tomar no cu|vai se foder|vai foder|foda se|puta que pariu|vai pra puta que pariu|vai para puta que pariu|quero te comer|me chupa|me mama|senta na minha cara|manda nude|manda nudes|manda foto pelada|manda foto pelado|manda foto da buceta|manda foto do pau|me mostra a buceta)(?: |$)/
  ];

  function normalize(text) {
    // Match the explicit PostgreSQL 17 codepoint ranges in
    // public.tabula_comment_normalize(); formats/symbols are boundaries, not deleted.
    const decomposed = text.normalize('NFKD').toLocaleLowerCase('pt-BR');
    let result = '';
    for (const character of decomposed) {
      const cp = character.codePointAt(0);
      if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff) ||
          (cp >= 0x1dc0 && cp <= 0x1dff) || (cp >= 0x20d0 && cp <= 0x20ff) ||
          (cp >= 0xfe20 && cp <= 0xfe2f)) continue;
      const separator = cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x00ad ||
        cp === 0x061c || cp === 0x180e || (cp >= 0x0600 && cp <= 0x0605) ||
        cp === 0x06dd || cp === 0x070f || (cp >= 0x200b && cp <= 0x200f) ||
        (cp >= 0x2028 && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2064) ||
        (cp >= 0x2066 && cp <= 0x206f) || cp === 0xfeff || (cp >= 0xfff9 && cp <= 0xfffb) ||
        cp === 0x110bd || cp === 0x110cd || (cp >= 0x13430 && cp <= 0x1343f) ||
        (cp >= 0x1bca0 && cp <= 0x1bca3) || (cp >= 0x1d173 && cp <= 0x1d17a) ||
        cp === 0xe0001 || (cp >= 0xe0020 && cp <= 0xe007f) || (cp >= 0x2000 && cp <= 0x200a) ||
        cp === 0x202f || cp === 0x205f || cp === 0x3000 ||
        (cp >= 0x00a2 && cp <= 0x00a9) || (cp >= 0x00ac && cp <= 0x00ae) ||
        cp === 0x00b0 || cp === 0x00b1 || cp === 0x00b4 || (cp >= 0x00b6 && cp <= 0x00b8) ||
        cp === 0x00d7 || cp === 0x00f7 || (cp >= 0x20a0 && cp <= 0x20cf) ||
        (cp >= 0x2100 && cp <= 0x214f) || (cp >= 0x2190 && cp <= 0x2bff) ||
        (cp >= 0x2e00 && cp <= 0x2e7f) || (cp >= 0x3001 && cp <= 0x303f) ||
        (cp >= 0x3100 && cp <= 0x33ff) || (cp >= 0xfe10 && cp <= 0xfe1f) ||
        (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff01 && cp <= 0xff0f) ||
        (cp >= 0xff1a && cp <= 0xff20) || (cp >= 0xff3b && cp <= 0xff40) ||
        (cp >= 0xff5b && cp <= 0xff65) || (cp >= 0x1f000 && cp <= 0x1ffff) ||
        /[\p{P}\p{Z}\p{C}]/u.test(character);
      result += separator ? ' ' : character;
    }
    return result.trim().replace(/\s+/g, ' ');
  }

  function check(text) {
    if (typeof text !== 'string' || text.trim().length === 0 || [...text].length > MAX_LENGTH) return false;
    const normalized = normalize(text);
    return !!normalized && !BLOCKED.some((pattern) => pattern.test(normalized));
  }

  return Object.freeze({ check });
});
