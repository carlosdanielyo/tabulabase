/* Validação e normalização compartilhadas pelo perfil. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TabulaProfileUtils = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
  const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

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
  return { MAX_AVATAR_BYTES, normalizeBio, escapeHTML, validateAvatarFile, validateImageDimensions, validAvatarPath };
});
