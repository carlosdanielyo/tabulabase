/* Perfil público, edição do próprio perfil e publicações paginadas. */
(() => {
  'use strict';
  const U = window.TabulaProfileUtils;
  const TabPost = window.TabulaTabPost;
  const PAGE_SIZE = 20;
  const MAX_BIO = 500;
  let client = null, getUser = () => null, toast = () => {}, likes = null, initialized = false;
  let targetId = null, profile = null, page = 0, hasMore = false, busy = false, editing = false, requestId = 0, previewUrl = null, returnFocus = null, profileRenderBudget = null, profileHtmlBudget = null, linksColumnAvailable = null, editLinksBaseline = [];
  const likeButtons = new Map();
  const $ = id => document.getElementById(id);
  const modal = () => $('profileModal');
  const isOwner = () => !!getUser()?.id && getUser().id === targetId;
  const safeAvatarUrl = (path, uid) => {
    if (!client || !U.validAvatarPath(path, uid)) return '';
    try { return client.storage.from('tabulabase-avatars').getPublicUrl(path).data?.publicUrl || ''; }
    catch (_) { return ''; }
  };
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text || ''; };
  function clearPreview() { if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null; }
  function setBusy(value, message = '') {
    busy = value;
    ['profileClose', 'profileSave', 'profileEditCancel', 'profileEditToggle', 'profileSignOut', 'profileAvatarFile', 'profileBioInput', 'profileLoadMore', 'profileLinkAdd'].forEach(id => { if ($(id)) $(id).disabled = value; });
    document.querySelectorAll('[data-profile-close], .profile-link-row input, .profile-link-remove').forEach(el => { el.disabled = value; });
    $('profileProgressWrap').classList.toggle('hidden', !value);
    $('profileProgressText').textContent = message;
    $('profileProgressBar').setAttribute('aria-valuetext', message || '');
  }
  function renderAvatar(path, uid) {
    const image = $('profileAvatar');
    const url = safeAvatarUrl(path, uid);
    image.onerror = () => { image.removeAttribute('src'); image.classList.add('hidden'); $('profileAvatarFallback').classList.remove('hidden'); };
    if (url) { image.src = url; image.classList.remove('hidden'); $('profileAvatarFallback').classList.add('hidden'); }
    else { image.removeAttribute('src'); image.classList.add('hidden'); $('profileAvatarFallback').classList.remove('hidden'); }
    $('profileAvatarFallback').textContent = String(profile?.display_name || profile?.username || 'M').trim().slice(0, 1).toUpperCase();
  }
  function setHeaderFallback(button, label) {
    button.replaceChildren();
    const fallback = document.createElement('span'); fallback.className = 'header-avatar-fallback'; fallback.setAttribute('aria-hidden', 'true');
    fallback.textContent = String(label || 'U').trim().slice(0, 1).toUpperCase() || 'U';
    button.append(fallback);
  }
  function syncHeaderAvatar(data, user) {
    const button = $('userMenu');
    if (!button) return;
    if (!user?.id) { button.replaceChildren(); return; }
    const label = data?.display_name || data?.username || '';
    button.setAttribute('aria-label', label ? `Abrir perfil de ${label}` : 'Abrir perfil');
    button.title = label ? `Abrir perfil de ${label}` : 'Abrir perfil';
    const url = safeAvatarUrl(data?.avatar_path, user.id);
    if (!url) { setHeaderFallback(button, label); return; }
    const image = document.createElement('img');
    image.className = 'header-avatar-image'; image.alt = ''; image.setAttribute('aria-hidden', 'true');
    image.onerror = () => { if (button.querySelector?.('img') === image) setHeaderFallback(button, label); };
    image.src = url; button.replaceChildren(image);
  }
  function renderExternalLinks() {
    const container = $('profileExternalLinks');
    container.replaceChildren();
    const links = U.safeExternalLinks(profile?.external_links);
    const allLinks = profile?.external_links == null ? [] : profile.external_links;
    const representability = U.validateExternalLinks(allLinks);
    const warning = $('profileLinksWarning');
    warning.classList.toggle('hidden', !representability.error);
    warning.textContent = representability.error ? 'Alguns links deste perfil não podem ser exibidos ou editados sem perda. A edição está bloqueada até os dados serem corrigidos.' : '';
    links.forEach(link => {
      const anchor = document.createElement('a');
      anchor.className = 'profile-external-link'; anchor.href = link.url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
      const destination = new URL(link.url).host;
      anchor.textContent = `${link.label} (${destination})`; anchor.title = `Abrir ${link.label} em ${destination} em nova guia`;
      container.append(anchor);
    });
    container.classList.toggle('hidden', !links.length);
    $('profileLinksSection').classList.toggle('hidden', !links.length);
  }
  function refreshLinkAddButton() {
    $('profileLinkAdd').classList.toggle('hidden', $('profileLinkRows').children.length >= U.MAX_EXTERNAL_LINKS);
  }
  function addExternalLinkRow(value = {}) {
    const rows = $('profileLinkRows');
    if (rows.children.length >= U.MAX_EXTERNAL_LINKS) return;
    const row = document.createElement('div'); row.className = 'profile-link-row';
    const label = document.createElement('input'); label.type = 'text'; label.maxLength = U.MAX_EXTERNAL_LINK_LABEL; label.placeholder = 'Ex.: Meu portfólio'; label.value = value.label || ''; label.setAttribute('aria-label', 'Nome do link');
    const url = document.createElement('input'); url.type = 'url'; url.maxLength = U.MAX_EXTERNAL_LINK_URL; url.placeholder = 'https://...'; url.value = value.url || ''; url.setAttribute('aria-label', 'Endereço do link');
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'profile-link-remove'; remove.textContent = 'Remover'; remove.setAttribute('aria-label', 'Remover este link');
    remove.addEventListener('click', () => { row.remove(); refreshLinkAddButton(); });
    row.append(label, url, remove); rows.append(row); refreshLinkAddButton();
  }
  function renderExternalLinkEditor(links) {
    $('profileLinkRows').replaceChildren();
    (links || []).slice(0, U.MAX_EXTERNAL_LINKS).forEach(link => addExternalLinkRow(link));
    refreshLinkAddButton();
  }
  function readExternalLinkEditor() {
    return [...$('profileLinkRows').children].map(row => ({ label: row.children[0].value, url: row.children[1].value }));
  }
  function isMissingExternalLinksColumn(error) {
    const message = [error?.message, error?.details, error?.hint].filter(Boolean).join(' ');
    return /external_links/i.test(message) && (error?.code === '42703' || error?.code === 'PGRST204' || /does not exist|schema cache|could not find/i.test(message));
  }
  function renderProfile() {
    if (!profile) return;
    const own = isOwner();
    setText('profileName', profile.display_name || profile.username || 'Músico');
    setText('profileUsername', profile.username ? '@' + profile.username : '');
    setText('profileBio', profile.bio || 'Este perfil ainda não tem uma biografia.');
    $('profileOwnerActions').classList.toggle('hidden', !own);
    $('profileEditToggle').classList.toggle('hidden', !own);
    $('profileSignOut').classList.toggle('hidden', !own);
    $('profileEdit').classList.toggle('hidden', !own || !editing);
    $('profileEditToggle').setAttribute('aria-expanded', String(own && editing));
    $('profileBioInput').value = profile.bio || '';
    $('profileBioInput').maxLength = MAX_BIO;
    setText('profileBioCount', `${(profile.bio || '').length} / ${MAX_BIO}`);
    $('profileLinksSchemaNotice').classList.toggle('hidden', linksColumnAvailable !== false);
    renderAvatar(profile.avatar_path, targetId);
    renderExternalLinks();
    if (!editing) renderExternalLinkEditor(U.safeExternalLinks(profile.external_links));
  }
  function makePostCard(post, renderBudget) {
    const article = document.createElement('article'); article.className = 'profile-post';
    const heading = document.createElement('h4'); heading.textContent = post.title || 'Sem título'; article.append(heading);
    const artist = document.createElement('p'); artist.className = 'profile-post-artist'; artist.textContent = post.artist || ''; article.append(artist);
    if (post.description) { const desc = document.createElement('p'); desc.className = 'profile-post-description'; desc.textContent = post.description; article.append(desc); }
    const tabMarkup = TabPost?.render?.(post.tab, { budget: renderBudget, htmlBudget: profileHtmlBudget });
    if (tabMarkup) {
      const tab = document.createElement('div'); tab.className = 'profile-post-tab'; tab.innerHTML = tabMarkup; article.append(tab);
    } else {
      const tab = document.createElement('pre'); tab.className = 'profile-post-tab';
      tab.textContent = TabPost?.fallbackText ? TabPost.fallbackText(String(post.tab || ''), 850) : String(post.tab || '').slice(0, 850);
      article.append(tab);
    }
    const linksMarkup = window.TabulaPostLinks?.render?.(post.external_links);
    if (linksMarkup) { const links = document.createElement('div'); links.className = 'profile-post-links'; links.innerHTML = linksMarkup; article.append(links); }
    const date = new Date(post.created_at);
    if (!Number.isNaN(date.getTime())) { const stamp = document.createElement('small'); stamp.textContent = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(date); article.append(stamp); }
    const actions = document.createElement('div'); actions.className = 'profile-post-actions';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'like-button profile-like-button'; button.dataset.profileLike = post.id;
    button.addEventListener('click', () => { if (likes) likes.toggle(post.id); });
    actions.append(button); article.append(actions); likeButtons.set(post.id, button);
    return article;
  }
  async function loadPosts(id, sequence, append = false) {
    if (!client || !id) return;
    if (!append) { page = 0; hasMore = false; likeButtons.clear(); $('profilePosts').replaceChildren(); setText('profilePostsStatus', 'Carregando publicações…'); }
    $('profileLoadMore').classList.add('hidden');
    const start = page * PAGE_SIZE;
    let { data, error } = await client.from('posts').select('id,user_id,title,artist,description,tab,external_links,created_at').eq('user_id', id).order('created_at', { ascending: false }).range(start, start + PAGE_SIZE - 1);
    if (error && isMissingExternalLinksColumn(error)) {
      ({ data, error } = await client.from('posts').select('id,user_id,title,artist,description,tab,created_at').eq('user_id', id).order('created_at', { ascending: false }).range(start, start + PAGE_SIZE - 1));
    }
    if (sequence !== requestId) return;
    if (error) { setText('profilePostsStatus', 'Não foi possível carregar as publicações. Tente novamente.'); return; }
    const posts = data || [];
    if (!profileRenderBudget) profileRenderBudget = { remaining: TabPost?.MAX_PROFILE_CELLS || 6000 };
    posts.forEach(post => $('profilePosts').append(makePostCard(post, profileRenderBudget)));
    if (likes) await likes.load(posts.map(post => post.id));
    hasMore = posts.length === PAGE_SIZE;
    if (posts.length) setText('profilePostsStatus', '');
    else if (!append) setText('profilePostsStatus', 'Ainda não há publicações por aqui.');
    $('profileLoadMore').classList.toggle('hidden', !hasMore);
    if (posts.length) page += 1;
  }
  function refreshLikes() {
    for (const [postId, button] of likeButtons) {
      const state = likes?.get(postId) || { count: null, liked: false };
      const pending = likes?.isPending(postId) || false;
      const ready = likes?.isReady(postId) || false;
      button.classList.toggle('liked', state.liked);
      button.disabled = !ready || pending;
      button.setAttribute('aria-pressed', String(state.liked));
      button.setAttribute('aria-label', `${state.liked ? 'Descurtir' : 'Curtir'} publicação. ${state.count === null ? 'Contagem indisponível' : `${state.count} ${state.count === 1 ? 'curtida' : 'curtidas'}`}`);
      button.title = ready ? '' : 'Curtidas indisponíveis; confira a migração do Supabase.';
      button.textContent = `${state.liked ? '♥' : '♡'} ${state.count === null ? '—' : state.count}`;
    }
  }
  async function open(id) {
    if (busy || !id || !client) return;
    if (editing && hasUnsavedChanges()) { setText('profileError', 'Salve ou descarte as alterações do perfil antes de abrir outro.'); return; }
    if (modal().classList.contains('hidden')) returnFocus = document.activeElement || null;
    clearPreview(); editing = false; targetId = id; profile = null; linksColumnAvailable = null; editLinksBaseline = []; profileRenderBudget = { remaining: TabPost?.MAX_PROFILE_CELLS || 6000 }; profileHtmlBudget = { remaining: TabPost?.MAX_PROFILE_HTML_CHARS || 600000 }; likeButtons.clear(); const sequence = ++requestId;
    $('profileName').textContent = 'Carregando perfil…'; $('profileUsername').textContent = ''; $('profileBio').textContent = '';
    $('profileAvatar').removeAttribute('src'); $('profileAvatar').classList.add('hidden'); $('profileAvatarFallback').classList.remove('hidden'); $('profileAvatarFallback').textContent = 'M';
    $('profilePosts').replaceChildren(); setText('profilePostsStatus', 'Carregando publicações…');
    $('profileEdit').classList.add('hidden'); $('profileOwnerActions').classList.add('hidden'); $('profileEditToggle').classList.add('hidden'); $('profileEditToggle').setAttribute('aria-expanded', 'false'); $('profileSignOut').classList.add('hidden');
    modal().classList.remove('hidden');
    $('profileClose').focus();
    try {
      let { data, error } = await client.from('profiles').select('id,username,display_name,bio,avatar_path,external_links').eq('id', id).maybeSingle();
      if (error && isMissingExternalLinksColumn(error)) {
        linksColumnAvailable = false;
        ({ data, error } = await client.from('profiles').select('id,username,display_name,bio,avatar_path').eq('id', id).maybeSingle());
      } else if (!error) linksColumnAvailable = true;
      if (sequence !== requestId) return;
      if (error || !data) { setText('profileName', 'Perfil indisponível'); setText('profileBio', 'Não foi possível carregar este perfil.'); setText('profilePostsStatus', ''); return; }
      profile = { ...data, bio: U.normalizeBio(data.bio || ''), external_links: data.external_links == null ? [] : data.external_links };
      renderProfile(); await loadPosts(id, sequence, false);
    } catch (_) {
      if (sequence === requestId) { setText('profileName', 'Perfil indisponível'); setText('profileBio', 'Não foi possível carregar este perfil.'); setText('profilePostsStatus', ''); }
    }
  }
  async function encodeAvatar(file) {
    const invalid = U.validateAvatarFile(file); if (invalid) throw new Error(invalid);
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch (_) { throw new Error('O arquivo selecionado não é uma imagem válida.'); }
    try {
      const invalidSize = U.validateImageDimensions(bitmap.width, bitmap.height); if (invalidSize) throw new Error(invalidSize);
      const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d'); if (!context) throw new Error('Não foi possível preparar a imagem.');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84));
      if (!blob || blob.size > U.MAX_AVATAR_BYTES) throw new Error('A imagem convertida ultrapassa 2 MB.');
      return blob;
    } finally { bitmap.close?.(); }
  }
  function randomUuid() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    const bytes = new Uint8Array(16); window.crypto.getRandomValues(bytes); bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }
  function existingLinksRepresentable() {
    const existing = profile?.external_links == null ? [] : profile.external_links;
    return U.validateExternalLinks(existing);
  }
  function hasUnsavedChanges() {
    if (!editing || !profile) return false;
    if (U.normalizeBio($('profileBioInput').value) !== (profile.bio || '')) return true;
    if ($('profileAvatarFile').files?.[0]) return true;
    const links = U.validateExternalLinks(readExternalLinkEditor());
    return !!links.error || JSON.stringify(links.links) !== JSON.stringify(editLinksBaseline);
  }
  function confirmDiscardChanges() {
    if (!hasUnsavedChanges()) return true;
    const accepted = typeof window.confirm === 'function' && window.confirm('Há alterações não salvas no perfil. Descartar e fechar?');
    if (!accepted) setText('profileError', 'Alterações não salvas mantidas. Salve ou descarte para continuar.');
    return !!accepted;
  }
  function closeProfile() {
    if (busy || !confirmDiscardChanges()) return;
    closeEditor({ restore: true, focus: false });
    modal().classList.add('hidden');
    if (returnFocus?.focus) returnFocus.focus();
    returnFocus = null;
  }
  function closeEditor({ restore = true, focus = true, confirmed = false } = {}) {
    if (!confirmed && !confirmDiscardChanges()) return false;
    editing = false;
    $('profileEdit').classList.add('hidden');
    $('profileEditToggle').setAttribute('aria-expanded', 'false');
    $('profileAvatarFile').value = '';
    clearPreview();
    if (restore && profile) {
      $('profileBioInput').value = profile.bio || '';
      setText('profileBioCount', `${(profile.bio || '').length} / ${MAX_BIO}`);
      renderExternalLinkEditor(U.safeExternalLinks(profile.external_links));
      renderAvatar(profile.avatar_path, targetId);
    }
    setText('profileError', '');
    if (focus && isOwner()) $('profileEditToggle').focus();
    return true;
  }
  function startEditing() {
    if (busy || !isOwner() || !profile) return;
    const existing = existingLinksRepresentable();
    if (existing.error) { setText('profileError', 'Edição bloqueada: este perfil tem links inválidos ou mais de 5 links. Eles não cabem no editor atual; nenhum será descartado.'); return; }
    editing = true;
    $('profileEdit').classList.remove('hidden');
    $('profileEditToggle').setAttribute('aria-expanded', 'true');
    $('profileBioInput').value = profile.bio || '';
    $('profileAvatarFile').value = '';
    editLinksBaseline = U.safeExternalLinks(profile.external_links);
    renderExternalLinkEditor(editLinksBaseline);
    $('profileLinksSchemaNotice').classList.toggle('hidden', linksColumnAvailable !== false);
    setText('profileBioCount', `${(profile.bio || '').length} / ${MAX_BIO}`);
    setText('profileError', '');
    $('profileBioInput').focus();
  }
  async function save() {
    if (busy || !editing || !isOwner() || !profile) return;
    const current = getUser(); if (!current?.id || current.id !== targetId) return;
    const bio = U.normalizeBio($('profileBioInput').value), file = $('profileAvatarFile').files?.[0] || null;
    const linkResult = U.validateExternalLinks(readExternalLinkEditor());
    if (linkResult.error) { setText('profileError', linkResult.error); return; }
    const links = linkResult.links;
    const linksChanged = JSON.stringify(links) !== JSON.stringify(editLinksBaseline);
    if (linksChanged && linksColumnAvailable === false) {
      setText('profileError', 'Não foi possível salvar os links: o banco ainda não tem a coluna profiles.external_links. A biografia e a foto continuam podendo ser salvas.');
      return;
    }
    if (bio.length > MAX_BIO) { setText('profileError', 'A biografia pode ter até 500 caracteres.'); return; }
    setText('profileError', ''); setBusy(true, file ? 'Preparando imagem…' : 'Salvando perfil…');
    let uploadedPath = null, profileSaved = false;
    try {
      let avatarPath = profile.avatar_path || null;
      if (file) {
        const blob = await encodeAvatar(file);
        if (getUser()?.id !== targetId) throw new Error('A sessão mudou. Entre novamente e tente salvar.');
        setBusy(true, 'Enviando foto…');
        uploadedPath = `${targetId}/${randomUuid()}.webp`;
        const { error: uploadError } = await client.storage.from('tabulabase-avatars').upload(uploadedPath, blob, { cacheControl: '3600', contentType: 'image/webp', upsert: false });
        if (uploadError) throw uploadError;
        avatarPath = uploadedPath;
      }
      if (getUser()?.id !== targetId) throw new Error('A sessão mudou. Entre novamente e tente salvar.');
      setBusy(true, 'Salvando perfil…');
      const changes = { bio }; if (uploadedPath) changes.avatar_path = uploadedPath; if (linksChanged) changes.external_links = links;
      const { data: saved, error } = await client.from('profiles').update(changes).eq('id', targetId).select('id').maybeSingle();
      if (error) throw error;
      if (!saved) throw new Error('O perfil não foi atualizado. A foto anterior foi mantida.');
      profileSaved = true;
      const previousPath = profile.avatar_path;
      profile = { ...profile, bio, avatar_path: avatarPath, ...(linksChanged ? { external_links: links } : {}) };
      $('profileAvatarFile').value = ''; clearPreview(); renderProfile(); syncHeaderAvatar(profile, getUser());
      if (uploadedPath && previousPath && U.validAvatarPath(previousPath, targetId)) {
        try { await client.storage.from('tabulabase-avatars').remove([previousPath]); } catch (_) { /* orphan cleanup is best effort */ }
      }
      setText('profileError', ''); if (toast) toast('Perfil atualizado.');
      closeEditor({ restore: false, focus: true, confirmed: true });
    } catch (error) {
      if (uploadedPath && !profileSaved) { try { await client.storage.from('tabulabase-avatars').remove([uploadedPath]); } catch (_) { /* preserve old profile even if cleanup fails */ } }
      setText('profileError', error?.message || 'Não foi possível salvar o perfil. A foto anterior foi mantida.');
    } finally { setBusy(false); }
  }
  function init(options) {
    if (initialized) return;
    initialized = true; client = options?.client || null; getUser = options?.getUser || (() => null); toast = options?.toast || (() => {}); likes = options?.likes || null;
    $('profileClose').addEventListener('click', closeProfile);
    document.querySelectorAll('[data-profile-close]').forEach(el => el.addEventListener('click', closeProfile));
    modal().addEventListener('click', event => { if (event.target === modal()) closeProfile(); });
    document.addEventListener('keydown', event => {
      if (modal().classList.contains('hidden')) return;
      if (event.key === 'Escape') { if (busy) { event.preventDefault(); return; } closeProfile(); return; }
      if (event.key === 'Tab') {
        const dialog = modal().querySelector?.('[role="dialog"]');
        const candidates = dialog?.querySelectorAll?.('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])');
        const focusable = candidates ? [...candidates].filter(el => !el.closest('.hidden')) : [];
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1], active = document.activeElement;
        if (event.shiftKey && (active === first || !focusable.includes(active))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (active === last || !focusable.includes(active))) { event.preventDefault(); first.focus(); }
      }
    });
    $('profileEditToggle').addEventListener('click', startEditing);
    $('profileLinkAdd').addEventListener('click', () => addExternalLinkRow());
    $('profileEditCancel').addEventListener('click', () => { if (!busy) closeEditor(); });
    $('profileSave').addEventListener('click', save);
    $('profileBioInput').addEventListener('input', event => setText('profileBioCount', `${event.target.value.length} / ${MAX_BIO}`));
    $('profileAvatarFile').addEventListener('change', () => {
      clearPreview(); const file = $('profileAvatarFile').files?.[0]; if (!file) return;
      const error = U.validateAvatarFile(file); if (error) { setText('profileError', error); $('profileAvatarFile').value = ''; return; }
      setText('profileError', ''); previewUrl = URL.createObjectURL(file); $('profileAvatar').src = previewUrl; $('profileAvatar').classList.remove('hidden'); $('profileAvatarFallback').classList.add('hidden');
    });
    $('profileLoadMore').addEventListener('click', async () => { if (!busy && targetId) await loadPosts(targetId, requestId, true); });
    $('feed').addEventListener('click', event => { const button = event.target.closest('[data-profile-id]'); if (button) open(button.dataset.profileId); });
  }
  window.TabulaProfile = { init, open, avatarUrl: safeAvatarUrl, refreshLikes, syncHeaderAvatar };
})();
