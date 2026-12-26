/* Helpers compartilhados pelo fluxo de autenticação do Tabulabase. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TabulaAuthUtils = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;

  function normalizeUsername(value) {
    return String(value || "").trim().toLowerCase();
  }

  function isValidUsername(value) {
    return USERNAME_PATTERN.test(normalizeUsername(value));
  }

  function authErrorMessage(error, mode) {
    const message = String(error?.message || "");
    const code = String(error?.code || "");
    if (/invalid api key|api key.{0,20}invalid/i.test(message)) {
      return "A configuração do Supabase foi recusada. Atualize a URL e a chave anon/public em config.js.";
    }
    if (/failed to fetch|network|timed? ?out|abort/i.test(message)) {
      return "Não foi possível conectar ao Supabase. Confira sua conexão e tente novamente.";
    }
    if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) {
      return "Usuário ou senha incorretos.";
    }
    if (mode === "signup" && message) return message;
    return "Não foi possível autenticar agora. Tente novamente em instantes.";
  }

  // Supabase Auth invokes subscribers while holding an internal auth lock.
  // This callback stays synchronous; anything that may query Supabase is deferred.
  function createAuthStateListener({ setUser, clearProfile, updateUI, isCurrentUser, loadProfile, loadPosts, defer, onError }) {
    let currentUserId = null;
    let generation = 0;
    let initialSessionSeen = false;
    let hydrationScheduled = false;

    function scheduleHydration(user, userId, requestGeneration) {
      defer(async () => {
        if (generation !== requestGeneration || !isCurrentUser(userId)) return;
        try {
          if (user) {
            await loadProfile(user);
            if (generation !== requestGeneration || !isCurrentUser(userId)) return;
            updateUI();
          }
          await loadPosts();
        } catch (error) {
          // A stale account's failure must not affect the current account.
          if (generation === requestGeneration && isCurrentUser(userId)) onError(error);
        }
      });
    }

    return (event, session) => {
      const user = session?.user || null;
      const userId = user?.id || null;
      const identityChanged = userId !== currentUserId;
      const firstInitialSession = event === 'INITIAL_SESSION' && !initialSessionSeen;
      if (event === 'INITIAL_SESSION') initialSessionSeen = true;

      // Refresh rotates tokens, not the app's user/profile/feed. Supabase keeps
      // the session itself; doing nothing here avoids needless DOM and DB work.
      if (!identityChanged && (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN')) return;

      // Initial session must populate a public feed even when there is no user.
      // A sign-in that arrived first already scheduled the needed hydration.
      const shouldHydrate = identityChanged || (firstInitialSession && !hydrationScheduled);
      if (!shouldHydrate && !(event === 'USER_UPDATED' && userId)) return;

      if (identityChanged || shouldHydrate) {
        currentUserId = userId;
        generation += 1;
        hydrationScheduled = true;
      } else {
        // USER_UPDATED for the same identity refreshes profile/feed while keeping
        // all Supabase work outside the synchronous auth callback.
        generation += 1;
      }

      const requestGeneration = generation;
      setUser(user);
      clearProfile();
      updateUI();
      scheduleHydration(user, userId, requestGeneration);
    };
  }

  return { normalizeUsername, isValidUsername, authErrorMessage, createAuthStateListener };
});
