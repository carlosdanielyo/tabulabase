(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TabulaUserSearch = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const MIN_QUERY_LENGTH = 2;
  const MAX_QUERY_LENGTH = 64;
  const RESULT_LIMIT = 8;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function sanitizeQuery(value) {
    return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().replace(/^@+/, '').trim().slice(0, MAX_QUERY_LENGTH);
  }
  // Escape Postgres LIKE metacharacters before wrapping the literal query in `%`.
  // Supabase's ilike() parameter builder URL-encodes the value; no raw PostgREST
  // `or()`/SQL filter expression is assembled from user input.
  function ilikePattern(query) {
    return `%${sanitizeQuery(query).replace(/[\\%_*]/g, '\\$&')}%`;
  }
  function isSearchable(query) { return [...sanitizeQuery(query)].length >= MIN_QUERY_LENGTH; }

  async function searchProfiles(client, rawQuery, limit = RESULT_LIMIT) {
    const query = sanitizeQuery(rawQuery);
    if (!isSearchable(query)) return [];
    if (!client?.from) throw new Error('Busca de perfis indisponível.');
    const pattern = ilikePattern(query);
    const run = field => client.from('profiles').select('id,username,display_name').ilike(field, pattern).limit(limit);
    const [byUsername, byDisplayName] = await Promise.all([run('username'), run('display_name')]);
    for (const result of [byUsername, byDisplayName]) if (result?.error) throw result.error;
    const unique = new Map();
    for (const row of [...(byUsername?.data || []), ...(byDisplayName?.data || [])]) {
      if (row && UUID_RE.test(String(row.id || '')) && typeof row.username === 'string') unique.set(row.id, {
        id: row.id,
        username: row.username,
        display_name: typeof row.display_name === 'string' ? row.display_name : ''
      });
    }
    return [...unique.values()].slice(0, Math.max(1, Math.min(RESULT_LIMIT, Number(limit) || RESULT_LIMIT)));
  }

  function createController({ client, onState = () => {} }) {
    let requestId = 0;
    async function search(rawQuery) {
      const id = ++requestId;
      const query = sanitizeQuery(rawQuery);
      if (!isSearchable(query)) {
        onState({ status: 'idle', query, users: [] });
        return [];
      }
      onState({ status: 'loading', query, users: [] });
      try {
        const users = await searchProfiles(client, query);
        if (id !== requestId) return [];
        onState({ status: users.length ? 'results' : 'empty', query, users });
        return users;
      } catch (error) {
        if (id !== requestId) return [];
        onState({ status: 'error', query, users: [], error });
        return [];
      }
    }
    function cancel() {
      requestId++;
      onState({ status: 'idle', query: '', users: [] });
    }
    return { search, cancel };
  }

  function renderResults(container, state, documentObject) {
    if (!container || !documentObject) return;
    container.replaceChildren();
    container.classList.toggle('hidden', !state || state.status === 'idle');
    if (!state || state.status === 'idle') return;
    if (state.status === 'loading') {
      container.setAttribute('aria-busy', 'true');
      const status = documentObject.createElement('p'); status.className = 'user-search-status'; status.textContent = 'Buscando perfis…'; container.append(status); return;
    }
    container.setAttribute('aria-busy', 'false');
    if (state.status === 'error') {
      const status = documentObject.createElement('p'); status.className = 'user-search-status'; status.textContent = 'Não foi possível buscar perfis. Tente novamente.'; container.append(status); return;
    }
    if (state.status === 'empty') {
      const status = documentObject.createElement('p'); status.className = 'user-search-status'; status.textContent = 'Nenhum perfil encontrado.'; container.append(status); return;
    }
    const heading = documentObject.createElement('p'); heading.className = 'user-search-heading'; heading.textContent = 'Perfis'; container.append(heading);
    for (const user of state.users || []) {
      if (!user || !UUID_RE.test(String(user.id || ''))) continue;
      const link = documentObject.createElement('a');
      link.className = 'user-search-result'; link.setAttribute('role', 'option');
      link.href = `profile.html?id=${encodeURIComponent(user.id)}`;
      const name = documentObject.createElement('span'); name.className = 'user-search-name';
      name.textContent = String(user.display_name || user.username || 'Pessoa');
      const username = documentObject.createElement('span'); username.className = 'user-search-username';
      username.textContent = `@${String(user.username || '')}`;
      link.append(name, username); container.append(link);
    }
  }
  return { MIN_QUERY_LENGTH, MAX_QUERY_LENGTH, RESULT_LIMIT, sanitizeQuery, ilikePattern, isSearchable, searchProfiles, createController, renderResults };
});
