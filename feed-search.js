(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TabulaFeedSearch = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  function normalizeUsername(value) {
    return String(value ?? "")
      .trim()
      .replace(/^@+/, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("pt-BR");
  }

  function matchesPost(post, query) {
    const term = String(query ?? "").trim().toLocaleLowerCase("pt-BR");
    if (!term) return true;

    const textMatch = [post?.title, post?.artist, post?.description]
      .some(value => String(value ?? "").toLocaleLowerCase("pt-BR").includes(term));
    const usernameTerm = normalizeUsername(term);
    const rawUsername = post && Object.prototype.hasOwnProperty.call(post, "searchUsername")
      ? post.searchUsername
      : (post?.username ?? post?.profiles?.username);
    const username = normalizeUsername(rawUsername);
    const usernameMatch = Boolean(usernameTerm && username && username.includes(usernameTerm));
    return textMatch || usernameMatch;
  }

  return { normalizeUsername, matchesPost };
});
