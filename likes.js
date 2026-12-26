(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TabulaLikes = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function createController({ client, getUser, onChange = () => {}, onError = () => {}, onLogin = () => {} }) {
    const items = new Map();
    const readTokens = new Map();
    const revisions = new Map();
    const pending = new Map(); // viewer/post lock survives auth changes until request settles
    let generation = 0;
    let sessionKnown = false;
    let viewerId = null;

    const identityKey = (userId, postId) => `${userId || 'anon'}\u0000${postId}`;
    const tokenFor = postId => (readTokens.get(postId) || 0) + 1;
    const revisionFor = postId => revisions.get(postId) || 0;
    const blank = () => ({ count: null, liked: false, ready: false });
    const parseSummary = row => {
      if (!row || (row.liked_by_viewer !== true && row.liked_by_viewer !== false)) return null;
      if (row.like_count === null || row.like_count === undefined) return null;
      const count = Number(row.like_count);
      if (!Number.isSafeInteger(count) || count < 0) return null;
      return { count, liked: row.liked_by_viewer, ready: true };
    };
    // Tell the view which summaries changed so consumers can update only those controls.
    // Undefined means a session-wide reset; an empty list means no visible item changed.
    const render = postIds => onChange(postIds);
    const setNotReady = postId => {
      const old = items.get(postId) || blank();
      items.set(postId, { ...old, ready: false });
    };

    function syncSession() {
      const actualId = getUser()?.id || null;
      if (!sessionKnown || actualId !== viewerId) setSession(actualId);
      return viewerId;
    }

    function setSession(nextViewerId) {
      const normalized = nextViewerId || null;
      if (sessionKnown && normalized === viewerId) return false;
      sessionKnown = true;
      viewerId = normalized;
      generation += 1;
      items.clear();
      readTokens.clear();
      revisions.clear();
      render();
      return true;
    }

    function get(postId) {
      syncSession();
      const state = items.get(postId);
      return state ? { count: state.count, liked: state.liked } : { count: null, liked: false };
    }

    function isReady(postId) {
      syncSession();
      if (!sessionKnown) return false;
      if (postId === undefined) return items.size > 0 && [...items.values()].every(state => state.ready === true);
      return items.get(postId)?.ready === true;
    }

    async function load(postIds) {
      const currentViewer = syncSession();
      if (!sessionKnown || !client) return false;
      const ids = [...new Set((postIds || []).filter(Boolean))];
      if (!ids.length) { render(); return true; }
      const requestGeneration = generation;
      const versions = new Map();
      for (const id of ids) {
        const token = tokenFor(id);
        readTokens.set(id, token);
        versions.set(id, { token, revision: revisionFor(id) });
        setNotReady(id);
      }
      render(ids);
      try {
        const { data, error } = await client.rpc('get_post_like_summaries', { post_ids: ids });
        if (error) throw error;
        if (requestGeneration !== generation || currentViewer !== viewerId) return false;
        const rows = new Map((data || []).filter(row => ids.includes(row.post_id)).map(row => [row.post_id, row]));
        for (const id of ids) {
          const version = versions.get(id);
          if (readTokens.get(id) !== version.token || revisionFor(id) !== version.revision) continue;
          const parsed = parseSummary(rows.get(id));
          if (parsed) items.set(id, parsed);
          else setNotReady(id);
        }
        render(ids);
        const stillCurrent = requestGeneration === generation && currentViewer === viewerId && ids.every(id => {
          const version = versions.get(id);
          return readTokens.get(id) === version.token && revisionFor(id) === version.revision;
        });
        return stillCurrent && ids.every(id => items.get(id)?.ready === true);
      } catch (error) {
        if (requestGeneration === generation && currentViewer === viewerId) {
          for (const id of ids) {
            const version = versions.get(id);
            if (readTokens.get(id) === version.token && revisionFor(id) === version.revision) setNotReady(id);
          }
          render(ids);
          onError(error, 'load');
        }
        return false;
      }
    }

    async function refreshOne(postId, userAtStart, generationAtStart, revisionAtStart) {
      const token = tokenFor(postId);
      readTokens.set(postId, token);
      const { data, error } = await client.rpc('get_post_like_summaries', { post_ids: [postId] });
      if (error) throw error;
      if (generationAtStart !== generation || userAtStart !== viewerId || revisionAtStart !== revisionFor(postId) || readTokens.get(postId) !== token) return false;
      const parsed = parseSummary((data || []).find(entry => entry.post_id === postId));
      if (!parsed) return false;
      items.set(postId, parsed);
      return true;
    }

    async function toggle(postId) {
      const user = getUser();
      const currentViewer = syncSession();
      if (!user?.id) { onLogin(); return false; }
      if (!client || !sessionKnown || !isReady(postId)) {
        onError(new Error('As curtidas ainda não estão disponíveis para a sessão atual.'), 'unavailable');
        return false;
      }
      const lockKey = identityKey(currentViewer, postId);
      if (pending.has(lockKey)) return false;
      const previous = items.get(postId);
      const shouldLike = !previous.liked;
      const requestGeneration = generation;
      const revision = revisionFor(postId) + 1;
      revisions.set(postId, revision);
      readTokens.set(postId, tokenFor(postId)); // invalidate pre-mutation reads
      setNotReady(postId);
      const operationToken = Symbol('like mutation');
      pending.set(lockKey, operationToken);
      render([postId]);

      let mutationError = null;
      let harmlessConflict = false;
      try {
        if (shouldLike) {
          const result = await client.from('post_likes').insert({ post_id: postId, user_id: currentViewer });
          if (result?.error) throw result.error;
        } else {
          const result = await client.from('post_likes').delete()
            .eq('post_id', postId).eq('user_id', currentViewer).select('post_id');
          if (result?.error) throw result.error;
          // Empty data means another tab already removed the row. The summary read below is authoritative.
          if (Array.isArray(result?.data) && result.data.length === 0) harmlessConflict = true;
        }
      } catch (error) {
        mutationError = error;
        harmlessConflict = shouldLike && error?.code === '23505';
      }

      let reconciled = false;
      try {
        // Never let an old account's mutation start a read that invalidates the new account's tokens.
        if (requestGeneration === generation && currentViewer === viewerId) {
          reconciled = await refreshOne(postId, currentViewer, requestGeneration, revision);
        }
      } catch (refreshError) {
        if (requestGeneration === generation && currentViewer === viewerId && revisionFor(postId) === revision) setNotReady(postId);
        if (!mutationError) mutationError = refreshError;
      }
      if (mutationError && !harmlessConflict) onError(mutationError, 'toggle');
      if (pending.get(lockKey) === operationToken) pending.delete(lockKey);
      render([postId]);
      if (requestGeneration !== generation || currentViewer !== viewerId) return false;
      return reconciled && (!mutationError || harmlessConflict);
    }

    return {
      get,
      load,
      toggle,
      setSession,
      isPending(postId) { syncSession(); return pending.has(identityKey(viewerId, postId)); },
      isReady,
      isSessionKnown() { syncSession(); return sessionKnown; }
    };
  }

  return { createController };
});
