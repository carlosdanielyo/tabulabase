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

  // Supabase Auth invokes its subscribers while holding an internal auth lock.
  // Keep this listener synchronous; all work that can call Supabase is deferred.
  function createAuthStateListener({ setUser, clearProfile, updateUI, isCurrentUser, loadProfile, loadPosts, defer, onError }) {
    return (_event, session) => {
      const user = session?.user || null;
      const userId = user?.id || null;
      setUser(user);
      clearProfile();
      updateUI();
      if (!user) {
        defer(() => { if (isCurrentUser(null)) Promise.resolve(loadPosts()).catch(onError); });
        return;
      }

      defer(async () => {
        if (!isCurrentUser(userId)) return;
        try {
          await loadProfile(user);
          if (!isCurrentUser(userId)) return;
          updateUI();
          await loadPosts();
        } catch (error) {
          onError(error);
        }
      });
    };
  }

  return { normalizeUsername, isValidUsername, authErrorMessage, createAuthStateListener };
});
