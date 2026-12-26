(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TabulaPublicationHero = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function createController({ client, onChange = () => {} } = {}) {
    let generation = 0;
    let currentUserId = null;
    let confirmedUserId = null;
    let confirmedVisible = true;

    function publish(visible, status, userId) {
      onChange({ visible, status, userId });
    }

    async function refresh(user) {
      const request = ++generation;
      const userId = user?.id || null;
      if (userId !== currentUserId) {
        currentUserId = userId;
        confirmedUserId = null;
        confirmedVisible = true;
      }
      if (!userId) {
        publish(true, 'anonymous', null);
        return { visible: true, status: 'anonymous' };
      }

      // Keep the last confirmed same-account state to avoid a visible flash.
      // A different identity always starts visible until its own query settles.
      const visibleWhileChecking = confirmedUserId === userId ? confirmedVisible : true;
      publish(visibleWhileChecking, 'checking', userId);
      if (!client) {
        if (request === generation && currentUserId === userId) publish(visibleWhileChecking, 'error', userId);
        return { visible: visibleWhileChecking, status: 'error' };
      }

      try {
        const result = await client.from('posts').select('id').eq('user_id', userId).limit(1);
        if (request !== generation || currentUserId !== userId) return { stale: true };
        if (result?.error) throw result.error;
        const rows = Array.isArray(result?.data) ? result.data : result?.data ? [result.data] : [];
        const visible = rows.length === 0;
        confirmedUserId = userId;
        confirmedVisible = visible;
        publish(visible, visible ? 'empty' : 'has-posts', userId);
        return { visible, status: visible ? 'empty' : 'has-posts' };
      } catch (error) {
        if (request === generation && currentUserId === userId) {
          const visible = confirmedUserId === userId ? confirmedVisible : true;
          publish(visible, 'error', userId);
          return { visible, status: 'error', error };
        }
        return { stale: true, error };
      }
    }

    return { refresh };
  }

  return { createController };
});
