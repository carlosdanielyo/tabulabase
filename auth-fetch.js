/*
 * Supabase Auth SDK 2.121.0 treats a 429 from refresh as a permanent auth
 * error. It can consequently remove an expired local session. For the exact
 * refresh-token POST only, map 429 to retryable 503. Keep a single in-memory
 * deadline (no request, body, or token is retained) to prevent the SDK's
 * exponential retries from hammering a rate-limited endpoint. Honor a valid
 * Retry-After up to one hour; use 30s when absent/invalid/zero/past. Real 401/403
 * responses and every non-refresh request pass through unchanged, so revoked
 * sessions are still removed by Supabase. The cooldown is per client instance.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TabulaAuthFetch = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const MIN_COOLDOWN_MS = 30_000;
  const MAX_COOLDOWN_MS = 60 * 60 * 1000;

  function createAuthFetch(supabaseUrl, fetchImpl, options = {}) {
    if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
    const base = new URL(supabaseUrl);
    const tokenPath = `${base.pathname.replace(/\/+$/, '')}/auth/v1/token`;
    const now = typeof options.now === 'function' ? options.now : Date.now;
    // One numeric timestamp only; do not retain the Request, response body, or credentials.
    let cooldownUntil = 0;

    return async function authAwareFetch(input, init) {
      const request = identifyRefreshRequest(input, init, base, tokenPath);
      if (!request) return fetchImpl(input, init);

      const currentTime = now();
      if (currentTime < cooldownUntil) {
        return serviceUnavailable(cooldownUntil - currentTime);
      }

      const response = await fetchImpl(input, init);
      if (!response || response.status !== 429) return response;

      const retryAfter = response.headers?.get?.('Retry-After');
      const receivedAt = now();
      cooldownUntil = receivedAt + cooldownDuration(retryAfter, receivedAt);
      return serviceUnavailable(cooldownUntil - receivedAt);
    };
  }

  function identifyRefreshRequest(input, init, base, tokenPath) {
    try {
      const isUrl = typeof URL !== 'undefined' && input instanceof URL;
      const requestUrl = new URL(typeof input === 'string' || isUrl ? input : input.url, base);
      const isRequest = typeof Request !== 'undefined' && input instanceof Request;
      const method = String(init?.method || (isRequest ? input.method : '') || 'GET').toUpperCase();
      const grants = requestUrl.searchParams.getAll('grant_type');
      return method === 'POST' &&
        requestUrl.origin === base.origin &&
        requestUrl.pathname === tokenPath &&
        grants.length === 1 &&
        grants[0] === 'refresh_token';
    } catch (_) {
      return false;
    }
  }

  function cooldownDuration(retryAfter, currentTime) {
    if (typeof retryAfter !== 'string' || !retryAfter.trim()) return MIN_COOLDOWN_MS;
    const value = retryAfter.trim();

    // RFC delta-seconds is an integer. Zero and invalid values take the minimum.
    if (/^\d+$/.test(value)) {
      const seconds = Number(value);
      if (!Number.isSafeInteger(seconds) || seconds <= 0) return MIN_COOLDOWN_MS;
      return Math.min(seconds * 1000, MAX_COOLDOWN_MS);
    }

    // Accept the standard IMF-fixdate form only; malformed or past dates use the minimum.
    if (!/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) {
      return MIN_COOLDOWN_MS;
    }
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toUTCString() !== value) return MIN_COOLDOWN_MS;
    const remaining = timestamp - currentTime;
    return remaining > 0 ? Math.min(remaining, MAX_COOLDOWN_MS) : MIN_COOLDOWN_MS;
  }

  function serviceUnavailable(remainingMs) {
    const retrySeconds = Math.max(1, Math.ceil(remainingMs / 1000));
    // Deliberately do not copy/read the original response body or headers.
    if (typeof Response !== 'undefined') {
      return new Response('{"message":"Temporary rate limit during token refresh"}', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(retrySeconds)
        }
      });
    }
    // Fetch-capable modern browsers expose Response; this minimal fallback keeps
    // the SDK's error parser functional on nonstandard test/runtime shims.
    const body = '{"message":"Temporary rate limit during token refresh"}';
    return {
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      headers: { get(name) { return name.toLowerCase() === 'retry-after' ? String(retrySeconds) : null; } },
      async text() { return body; },
      async json() { return JSON.parse(body); }
    };
  }

  return { createAuthFetch, MIN_COOLDOWN_MS };
});
