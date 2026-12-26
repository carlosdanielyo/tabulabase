(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TabulaPublicProfilePage = api;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') api.boot(window, document);
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const PAGE_SIZE = 20;

  function createController({ client, document: doc, profileUtils, tabPost, postLinks, storageUrl, supabaseUrl }) {
    let requestId = 0;
    let targetId = '';
    let page = 0;
    let hasMore = false;
    let postsLoadingFor = 0;
    const byId = id => doc.getElementById(id);
    const status = (text, visible = true) => {
      const el = byId('profilePageStatus');
      el.textContent = text;
      el.classList.toggle('hidden', !visible);
    };
    function avatarFallback(label) {
      const img = byId('profilePageAvatar');
      img.removeAttribute('src'); img.classList.add('hidden');
      const fallback = byId('profilePageAvatarFallback');
      fallback.textContent = String(label || 'M').trim().slice(0, 1).toUpperCase() || 'M';
      fallback.classList.remove('hidden');
    }
    function safeAvatar(profile) {
      if (!profileUtils?.validAvatarPath || !profileUtils.validAvatarPath(profile?.avatar_path, profile?.id)) return '';
      try {
        const generated = storageUrl(profile.avatar_path);
        const parsed = new URL(generated);
        const base = new URL(supabaseUrl || generated);
        if (!['https:', 'http:'].includes(parsed.protocol) || parsed.origin !== base.origin) return '';
        return parsed.href;
      } catch (_) { return ''; }
    }
    function renderProfile(profile) {
      const card = byId('profilePageCard');
      byId('profilePageName').textContent = String(profile.display_name || profile.username || 'Perfil');
      byId('profilePageUsername').textContent = profile.username ? `@${profile.username}` : '';
      byId('profilePageBio').textContent = String(profileUtils?.normalizeBio ? profileUtils.normalizeBio(profile.bio || '') : (profile.bio || ''));
      const avatar = safeAvatar(profile);
      if (avatar) {
        const img = byId('profilePageAvatar');
        img.onerror = () => avatarFallback(profile.display_name || profile.username);
        img.src = avatar; img.classList.remove('hidden');
        byId('profilePageAvatarFallback').classList.add('hidden');
      } else avatarFallback(profile.display_name || profile.username);
      const links = byId('profilePageLinks'); links.replaceChildren();
      const safeLinks = profileUtils?.safeExternalLinks ? profileUtils.safeExternalLinks(profile.external_links) : [];
      for (const entry of safeLinks) {
        const anchor = doc.createElement('a');
        anchor.className = 'profile-external-link'; anchor.textContent = entry.label;
        anchor.href = entry.url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
        links.append(anchor);
      }
      byId('profilePageLinksSection').classList.toggle('hidden', safeLinks.length === 0);
      card.classList.remove('hidden');
      status('', false);
      doc.title = `${String(profile.display_name || profile.username || 'Perfil')} — Tabula`;
    }
    function renderPost(post) {
      const article = doc.createElement('article'); article.className = 'profile-post';
      const title = doc.createElement('h4'); title.textContent = String(post.title || 'Sem título'); article.append(title);
      const artist = doc.createElement('p'); artist.className = 'profile-post-artist'; artist.textContent = String(post.artist || ''); article.append(artist);
      if (post.description) { const description = doc.createElement('p'); description.className = 'profile-post-description'; description.textContent = String(post.description); article.append(description); }
      const renderedTab = tabPost?.render?.(String(post.tab || ''), { budget: { remaining: tabPost.MAX_PROFILE_CELLS || 6000 }, htmlBudget: { remaining: tabPost.MAX_PROFILE_HTML_CHARS || 600000 } });
      if (renderedTab) {
        const tab = doc.createElement('div'); tab.className = 'profile-post-tab'; tab.innerHTML = renderedTab; article.append(tab);
      } else {
        const tab = doc.createElement('pre'); tab.className = 'profile-post-tab';
        tab.textContent = tabPost?.fallbackText ? tabPost.fallbackText(String(post.tab || ''), 850) : String(post.tab || '').slice(0, 850);
        article.append(tab);
      }
      if (postLinks?.render) {
        const markup = postLinks.render(post.external_links);
        if (markup) { const links = doc.createElement('div'); links.className = 'profile-post-links'; links.innerHTML = markup; article.append(links); }
      }
      const date = new Date(post.created_at);
      if (!Number.isNaN(date.getTime())) { const stamp = doc.createElement('small'); stamp.textContent = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(date); article.append(stamp); }
      return article;
    }
    async function queryPosts(id, start) {
      let result = await client.from('posts').select('id,user_id,title,artist,description,tab,external_links,created_at').eq('user_id', id).order('created_at', { ascending: false }).range(start, start + PAGE_SIZE - 1);
      if (result?.error && postLinks?.isMissingColumn?.(result.error)) {
        result = await client.from('posts').select('id,user_id,title,artist,description,tab,created_at').eq('user_id', id).order('created_at', { ascending: false }).range(start, start + PAGE_SIZE - 1);
      }
      return result || { data: [], error: null };
    }
    async function loadPosts(sequence, append = false) {
      if (postsLoadingFor === sequence) return;
      postsLoadingFor = sequence;
      const posts = byId('profilePagePosts');
      const loadMore = byId('profilePageLoadMore');
      if (!append) { page = 0; hasMore = false; posts.replaceChildren(); }
      loadMore.classList.add('hidden');
      byId('profilePagePostsStatus').textContent = append ? 'Carregando mais publicações…' : 'Carregando publicações…';
      try {
        const result = await queryPosts(targetId, page * PAGE_SIZE);
        if (sequence !== requestId) return;
        if (result.error) {
          byId('profilePagePostsStatus').textContent = 'Não foi possível carregar as publicações. Tente novamente.';
          loadMore.classList.toggle('hidden', !(append && hasMore));
          return;
        }
        const rows = Array.isArray(result.data) ? result.data : [];
        for (const post of rows) posts.append(renderPost(post));
        hasMore = rows.length === PAGE_SIZE;
        if (rows.length) page++;
        byId('profilePagePostsStatus').textContent = rows.length || append ? '' : 'Ainda não há publicações por aqui.';
        loadMore.classList.toggle('hidden', !hasMore);
      } catch (_) {
        if (sequence === requestId) {
          byId('profilePagePostsStatus').textContent = 'Não foi possível carregar as publicações. Tente novamente.';
          loadMore.classList.toggle('hidden', !(append && hasMore));
        }
      } finally {
        if (postsLoadingFor === sequence) postsLoadingFor = 0;
      }
    }
    async function load(id) {
      const sequence = ++requestId;
      targetId = String(id || ''); page = 0; hasMore = false;
      byId('profilePageCard').classList.add('hidden');
      byId('profilePagePosts').replaceChildren();
      byId('profilePageLinks').replaceChildren();
      byId('profilePageLinksSection').classList.add('hidden');
      byId('profilePageLoadMore').classList.add('hidden');
      byId('profilePagePostsStatus').textContent = '';
      avatarFallback('M');
      if (!UUID_RE.test(targetId)) { status('Este endereço de perfil não é válido.'); return; }
      if (!client?.from) { status('Não foi possível conectar ao serviço de perfis.'); return; }
      status('Carregando perfil…');
      try {
        let result = await client.from('profiles').select('id,username,display_name,bio,avatar_path,external_links').eq('id', targetId).maybeSingle();
        if (result?.error && postLinks?.isMissingColumn?.(result.error)) {
          result = await client.from('profiles').select('id,username,display_name,bio,avatar_path').eq('id', targetId).maybeSingle();
        }
        if (sequence !== requestId) return;
        if (result?.error || !result?.data) { status(result?.error ? 'Não foi possível carregar este perfil. Tente novamente.' : 'Perfil não encontrado ou indisponível.'); return; }
        const profile = result.data;
        renderProfile(profile);
        await loadPosts(sequence, false);
      } catch (_) {
        if (sequence === requestId) status('Não foi possível carregar este perfil. Tente novamente.');
      }
    }
    async function loadMore() { if (hasMore && targetId) await loadPosts(requestId, true); }
    return { load, loadMore, get state() { return { requestId, targetId, page, hasMore }; } };
  }

  function boot(win, doc) {
    const config = win.TABULA_CONFIG || {};
    const clientFactory = win.supabase;
    const profileUtils = win.TabulaProfileUtils;
    const tabPost = win.TabulaTabPost;
    const postLinks = win.TabulaPostLinks;
    const status = doc.getElementById('profilePageStatus');
    if (!status) return null;
    const id = new URLSearchParams(win.location.search).get('id') || '';
    if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY || !clientFactory || !profileUtils) {
      status.textContent = 'Não foi possível conectar ao serviço de perfis.';
      return null;
    }
    let client;
    try { client = clientFactory.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY); }
    catch (_) { status.textContent = 'Não foi possível conectar ao serviço de perfis.'; return null; }
    const controller = createController({
      client, document: doc, profileUtils, tabPost, postLinks,
      storageUrl: path => client.storage.from('tabulabase-avatars').getPublicUrl(path).data?.publicUrl || '',
      supabaseUrl: config.SUPABASE_URL
    });
    doc.getElementById('profilePageLoadMore')?.addEventListener('click', () => controller.loadMore());
    controller.load(id);
    return controller;
  }
  return { UUID_RE, PAGE_SIZE, createController, boot };
});
