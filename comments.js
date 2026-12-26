/* Comments UI/controller for public post_comments contract. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TabulaComments = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const PAGE_SIZE = 50;
  const MAX_BODY = 1000;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function isCommentAllowed(text, moderation) {
    if (typeof text !== 'string' || !text.trim() || [...text].length > MAX_BODY) return false;
    return typeof moderation === 'function' && moderation(text) === true;
  }

  async function fetchProfiles(client, rows) {
    const userIds = [...new Set((rows || []).map(row => row?.user_id).filter(id => typeof id === 'string' && id))];
    if (!userIds.length || !client) return new Map();
    try {
      const { data, error } = await client.from('profiles').select('id,username,avatar_path').in('id', userIds);
      if (error) throw error;
      return new Map((Array.isArray(data) ? data : []).filter(profile => profile?.id).map(profile => [profile.id, {
        username: profile.username || null, avatar_path: profile.avatar_path || null
      }]));
    } catch (error) {
      console.warn('Perfis dos comentários indisponíveis; exibindo fallback:', error);
      return new Map();
    }
  }

  async function publishComment({ client, postId, userId, parentId = null, body, moderation, isCurrent = () => true, onCommitted = () => {} }) {
    if (!client || !postId || !userId) return { ok: false, reason: 'auth' };
    if (!isCommentAllowed(body, moderation)) return { ok: false, reason: 'moderation' };
    try {
      const { data, error } = await client.from('post_comments')
        .insert({ post_id: postId, user_id: userId, parent_id: parentId, body })
        .select('id,post_id,user_id,parent_id,body,created_at').single();
      if (error) return { ok: false, reason: 'server', error };
      if (!data?.id || data.post_id !== postId || data.user_id !== userId) {
        return { ok: false, reason: 'server', error: new Error('Resposta do servidor não corresponde ao comentário enviado.') };
      }
      try { onCommitted(data); } catch (error) { console.error('Falha ao reconciliar comentário confirmado:', error); }
      const profiles = await fetchProfiles(client, [data]);
      const comment = { ...data, profiles: profiles.get(data.user_id) || null };
      if (!isCurrent()) return { ok: false, reason: 'stale', committed: true, comment };
      return { ok: true, committed: true, comment };
    } catch (error) { return { ok: false, reason: 'server', error }; }
  }

  function reconcileCommittedComment(active, comment, { postId, viewerId, currentUserId, modalVisible } = {}) {
    if (!active || !comment || !modalVisible || active.postId !== postId || active.viewerId !== viewerId || currentUserId !== viewerId) return false;
    if (!active.comments.some(item => item.id === comment.id)) active.comments.push(comment);
    active.loaded = true;
    active.comments.sort((a,b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)));
    return true;
  }

  function shouldClearCommentDraft(requestToken, currentToken, currentValue, submittedBody) {
    return requestToken === currentToken && currentValue === submittedBody;
  }
  function commentsPage(rows, pageIndex) {
    const start = Math.max(0, Number(pageIndex) || 0) * PAGE_SIZE;
    return (Array.isArray(rows) ? rows : []).slice(start, start + PAGE_SIZE);
  }

  function buildCommentTree(comments) {
    const nodes = new Map();
    for (const comment of comments || []) {
      if (!comment || typeof comment.id !== 'string') continue;
      nodes.set(comment.id, { comment, children: [] });
    }
    const roots = [];
    for (const node of nodes.values()) {
      const parent = node.comment.parent_id && nodes.get(node.comment.parent_id);
      if (parent && parent !== node) parent.children.push(node);
      else roots.push(node);
    }
    const sort = list => list.sort((a,b) => {
      const time = Date.parse(a.comment.created_at || '') - Date.parse(b.comment.created_at || '');
      return (Number.isFinite(time) ? time : 0) || String(a.comment.id).localeCompare(String(b.comment.id));
    });
    sort(roots);
    for (const node of nodes.values()) sort(node.children);
    return roots;
  }

  function createController({ client, getUser = () => null, isAuthReady = () => true,
    moderation = () => true, onLogin = () => {}, onToast = () => {}, onCountChange = () => {}, now = () => Date.now(), countRetryBaseMs = 2000 } = {}) {
    const counts = new Map();
    const countRequests = new Map();
    const failedCounts = new Map();
    let modal, list, status, form, textarea, replyNote, submitButton, loadMoreButton, previousPageButton, closeButton;
    let active = null;
    let loginButton;
    let openToken = 0;
    let submitPending = false;
    let replyTarget = null;
    let lastFocus = null;
    let keyHandler = null;

    const currentUserId = () => getUser()?.id || null;
    function countFor(postId) { return counts.get(postId) ?? null; }
    function emitCount(postId) { onCountChange(postId, countFor(postId)); }
    function setCount(postId, value) {
      if (!Number.isSafeInteger(Number(value)) || Number(value) < 0) return;
      counts.set(postId, Number(value)); emitCount(postId);
    }
    async function loadCounts(postIds) {
      if (!client || !Array.isArray(postIds)) return;
      const ids = [...new Set(postIds.filter(id => typeof id === 'string' && id))];
      for (let start = 0; start < ids.length; start += 100) {
        const batch = ids.slice(start, start + 100);
        const time = now();
        const missing = batch.filter(id => !counts.has(id) && !countRequests.has(id) && (!failedCounts.has(id) || time >= failedCounts.get(id).nextRetryAt));
        if (!missing.length) continue;
        const token = Symbol('comment-count');
        missing.forEach(id => countRequests.set(id, token));
        try {
          const { data, error } = await client.rpc('tabula_comment_counts', { requested_post_ids: missing });
          if (error) throw error;
          for (const id of missing) {
            if (countRequests.get(id) !== token) continue;
            const row = (data || []).find(item => item.post_id === id);
            if (row) { failedCounts.delete(id); setCount(id, row.comment_count); }
            else { failedCounts.delete(id); setCount(id, 0); }
          }
        } catch (error) {
          missing.forEach(id => { if (countRequests.get(id) === token) { const attempts = (failedCounts.get(id)?.attempts || 0) + 1; const delay = Math.min(60000, countRetryBaseMs * (2 ** Math.min(attempts - 1, 5))); failedCounts.set(id, { attempts, nextRetryAt: now() + delay }); } });
          console.error('Falha ao carregar contagens de comentários:', error);
        } finally {
          missing.forEach(id => { if (countRequests.get(id) === token) countRequests.delete(id); });
        }
      }
    }
    function ensureModal() {
      if (modal || typeof document === 'undefined') return;
      modal = document.createElement('div');
      modal.className = 'modal-backdrop comment-backdrop hidden';
      modal.id = 'commentsModal';
      modal.setAttribute('role', 'presentation');
      const panel = document.createElement('section');
      panel.className = 'modal comments-modal'; panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'commentsTitle');
      const header = document.createElement('header'); header.className = 'comments-header';
      const headingWrap = document.createElement('div');
      const eyebrow = document.createElement('div'); eyebrow.className = 'eyebrow'; eyebrow.textContent = 'CONVERSA DA COMUNIDADE';
      const heading = document.createElement('h2'); heading.id = 'commentsTitle'; heading.textContent = 'Comentários';
      const subtitle = document.createElement('p'); subtitle.className = 'modal-subtitle comments-subtitle'; subtitle.id = 'commentsPostTitle';
      headingWrap.append(eyebrow, heading, subtitle);
      closeButton = document.createElement('button'); closeButton.className = 'modal-close'; closeButton.type = 'button'; closeButton.setAttribute('aria-label', 'Fechar comentários'); closeButton.textContent = '×';
      header.append(headingWrap, closeButton);
      status = document.createElement('p'); status.className = 'comments-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      list = document.createElement('div'); list.className = 'comments-list'; list.setAttribute('aria-label', 'Comentários');
      loginButton = document.createElement('button'); loginButton.type = 'button'; loginButton.className = 'button button-primary comments-login hidden'; loginButton.textContent = 'Entrar para comentar'; loginButton.addEventListener('click', () => { close(); onLogin(); });
      previousPageButton = document.createElement('button'); previousPageButton.type = 'button'; previousPageButton.className = 'button button-ghost comments-previous hidden'; previousPageButton.textContent = 'Comentários anteriores';
      loadMoreButton = document.createElement('button'); loadMoreButton.type = 'button'; loadMoreButton.className = 'button button-ghost comments-more hidden'; loadMoreButton.textContent = 'Comentários mais novos';
      form = document.createElement('form'); form.className = 'comments-form';
      const label = document.createElement('label'); label.htmlFor = 'commentText'; label.textContent = 'Escreva um comentário';
      replyNote = document.createElement('p'); replyNote.className = 'comments-reply-note hidden'; replyNote.setAttribute('aria-live', 'polite');
      textarea = document.createElement('textarea'); textarea.id = 'commentText'; textarea.name = 'comment'; textarea.maxLength = MAX_BODY; textarea.rows = 3; textarea.placeholder = 'Compartilhe uma ideia…'; textarea.setAttribute('aria-describedby', 'commentHelp');
      const footer = document.createElement('div'); footer.className = 'comments-form-footer';
      const help = document.createElement('span'); help.id = 'commentHelp'; help.textContent = 'Até 1.000 caracteres. Comentários passam por moderação.';
      submitButton = document.createElement('button'); submitButton.type = 'submit'; submitButton.className = 'button button-primary'; submitButton.textContent = 'Comentar';
      footer.append(help, submitButton); form.append(label, replyNote, textarea, footer);
      panel.append(header, status, list, previousPageButton, loadMoreButton, loginButton, form); modal.append(panel); document.body.append(modal);
      closeButton.addEventListener('click', close);
      modal.addEventListener('click', event => { if (event.target === modal) close(); });
      loadMoreButton.addEventListener('click', loadNextPage);
      previousPageButton.addEventListener('click', previousPage);
      form.addEventListener('submit', submit);
      list.addEventListener('click', event => {
        const reply = event.target.closest('[data-reply-id]');
        if (reply) { setReplyTarget(reply.dataset.replyId, reply.dataset.replyName); return; }
        const profile = event.target.closest('[data-profile-id]');
        if (profile) window.TabulaProfile?.open?.(profile.dataset.profileId);
      });
      keyHandler = event => {
        if (!modal || modal.classList.contains('hidden')) return;
        if (event.key === 'Escape') { event.preventDefault(); close(); return; }
        if (event.key !== 'Tab') return;
        const focusable = [...modal.querySelectorAll('button:not(:disabled),textarea:not(:disabled),[href]')].filter(el => !el.classList.contains('hidden'));
        if (!focusable.length) return;
        if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1).focus(); }
        else if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0].focus(); }
      };
      document.addEventListener('keydown', keyHandler);
    }
    function close() {
      if (!modal || modal.classList.contains('hidden')) return;
      openToken++; active = null; replyTarget = null; textarea.value = '';
      modal.classList.add('hidden'); document.body.classList.remove('modal-open');
      if (lastFocus?.isConnected) lastFocus.focus();
    }
    function setReplyTarget(id, name) {
      const found = active?.comments.find(item => item.id === id);
      if (!found) return;
      replyTarget = found;
      replyNote.textContent = `Respondendo a @${String(name || found.profiles?.username || 'músico').replace(/^@/, '')}`;
      replyNote.classList.remove('hidden'); submitButton.textContent = 'Responder'; textarea.focus();
    }
    function clearReplyTarget() { replyTarget = null; replyNote.textContent = ''; replyNote.classList.add('hidden'); submitButton.textContent = 'Comentar'; }
    function avatarUrl(comment) {
      const profile = comment.profiles || {};
      try { return window.TabulaProfile?.avatarUrl?.(profile.avatar_path, comment.user_id) || ''; }
      catch (_) { return ''; }
    }
    function makeCommentNode(comment, depth, pageIds = new Set()) {
      const article = document.createElement('article'); article.className = 'comment-item'; article.style.setProperty('--comment-depth', String(Math.min(depth, 4)));
      const avatarButton = document.createElement('button'); avatarButton.type = 'button'; avatarButton.className = 'comment-avatar'; avatarButton.dataset.profileId = comment.user_id;
      avatarButton.setAttribute('aria-label', `Abrir perfil de @${comment.profiles?.username || 'músico'}`);
      const fallback = document.createElement('span'); fallback.className = 'comment-avatar-fallback';
      fallback.setAttribute('aria-hidden', 'true'); fallback.textContent = String(comment.profiles?.username || 'M').trim().slice(0,1).toUpperCase() || 'M'; avatarButton.append(fallback);
      const url = avatarUrl(comment);
      if (url) { const img = document.createElement('img'); img.alt = ''; img.src = url; img.onerror = () => img.remove(); avatarButton.append(img); }
      const bubble = document.createElement('div'); bubble.className = 'comment-bubble';
      const top = document.createElement('div'); top.className = 'comment-meta';
      const author = document.createElement('button'); author.type = 'button'; author.className = 'comment-author'; author.dataset.profileId = comment.user_id;
      author.textContent = '@' + String(comment.profiles?.username || 'músico').replace(/^@/, '');
      const time = document.createElement('time'); time.className = 'comment-time';
      const date = new Date(comment.created_at); time.dateTime = Number.isNaN(date.getTime()) ? '' : date.toISOString();
      time.textContent = Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('pt-BR', {day:'2-digit', month:'short', year:'numeric'}).format(date);
      top.append(author, time);
      const body = document.createElement('p'); body.className = 'comment-body'; body.textContent = String(comment.body ?? '');
      const reply = document.createElement('button'); reply.type = 'button'; reply.className = 'comment-reply'; reply.dataset.replyId = comment.id;
      reply.dataset.replyName = String(comment.profiles?.username || 'músico'); reply.textContent = 'Responder';
      bubble.append(top, body, reply);
      if (comment.parent_id && !pageIds.has(comment.parent_id)) { const context = document.createElement('span'); context.className = 'comment-parent-context'; context.textContent = 'Resposta a comentário em outra página'; bubble.append(context); }
      article.append(avatarButton, bubble); return article;
    }
    function renderComments() {
      if (!list || !active) return;
      list.replaceChildren();
      const pageComments = commentsPage(active.comments, active.pageIndex);
      const pageIds = new Set(pageComments.map(item => item.id));
      const roots = buildCommentTree(pageComments);
      updatePageControls(); updatePageStatus();
      if (!roots.length) {
        const empty = document.createElement('p'); empty.className = 'comments-empty'; empty.textContent = active.loaded ? 'Ainda não há comentários. Puxe a conversa.' : 'Carregando comentários…'; list.append(empty); return;
      }
      const stack = [];
      for (let i = roots.length - 1; i >= 0; i--) stack.push({node:roots[i], parent:list, depth:0});
      while (stack.length) {
        const item = stack.pop(); const element = makeCommentNode(item.node.comment, item.depth, pageIds); item.parent.append(element);
        const replies = document.createElement('div'); replies.className = 'comment-replies'; element.append(replies);
        for (let i = item.node.children.length - 1; i >= 0; i--) stack.push({node:item.node.children[i],parent:replies,depth:item.depth+1});
      }
    }
    function setStatus(text, show = true) { status.textContent = text; status.classList.toggle('hidden', !show); }
    function updatePageStatus() {
      if (!active?.loaded) return;
      setStatus(active.comments.length ? `Página ${active.pageIndex + 1} · ${active.comments.length} comentários carregados${active.hasMore ? ' · há mais' : ''}.` : 'Ainda não há comentários.');
    }
    function updatePageControls() {
      if (!active) return;
      const pageCountLoaded = Math.ceil(active.comments.length / PAGE_SIZE);
      previousPageButton.classList.toggle('hidden', active.pageIndex <= 0);
      loadMoreButton.classList.toggle('hidden', !(active.hasMore || active.pageIndex + 1 < pageCountLoaded));
      previousPageButton.disabled = active.loading;
      loadMoreButton.disabled = active.loading;
    }
    function previousPage() {
      if (!active || active.loading || active.pageIndex <= 0) return;
      active.pageIndex--; renderComments();
    }
    function isCurrent(token, postId, viewerId) { return token === openToken && active?.postId === postId && currentUserId() === viewerId && !modal?.classList.contains('hidden'); }
    async function fetchPage(token, postId, viewerId, offset) {
      const result = await client.from('post_comments').select('id,post_id,user_id,parent_id,body,created_at').eq('post_id', postId).order('created_at', {ascending:true}).order('id', {ascending:true}).range(offset, offset + PAGE_SIZE - 1);
      if (result.error) throw result.error;
      if (!isCurrent(token, postId, viewerId)) return false;
      const rows = Array.isArray(result.data) ? result.data : [];
      const profiles = await fetchProfiles(client, rows);
      if (!isCurrent(token, postId, viewerId)) return false;
      const hydrated = rows.map(row => ({ ...row, profiles: profiles.get(row.user_id) || null }));
      const seen = new Set(active.comments.map(item => item.id));
      for (const row of hydrated) if (row?.id && !seen.has(row.id) && row.post_id === postId) { active.comments.push(row); seen.add(row.id); }
      active.offset += rows.length; active.hasMore = rows.length === PAGE_SIZE; active.loaded = true;
      renderComments();
      return rows.length;
    }
    async function loadNextPage() {
      if (!active || active.loading) return;
      const token = openToken, postId = active.postId, viewerId = active.viewerId;
      const nextStart = (active.pageIndex + 1) * PAGE_SIZE;
      if (nextStart < active.comments.length) { active.pageIndex++; renderComments(); return; }
      if (!active.hasMore) return;
      active.loading = true; updatePageControls(); setStatus('Carregando comentários mais novos…');
      try {
        const amount = await fetchPage(token, postId, viewerId, active.offset);
        if (amount === false) return;
        if (amount > 0 && isCurrent(token, postId, viewerId)) active.pageIndex++;
        if (isCurrent(token, postId, viewerId)) { renderComments(); updatePageControls(); updatePageStatus(); }
      } catch (error) { console.error('Falha ao carregar página de comentários:', error); if (isCurrent(token, postId, viewerId)) setStatus('Não foi possível carregar mais comentários. Tente novamente.'); }
      finally { if (isCurrent(token, postId, viewerId)) { active.loading = false; updatePageControls(); } }
    }

    async function open(post) {
      if (!post?.id || !client) { onToast('Comentários indisponíveis agora.'); return; }
      ensureModal(); if (!modal) return;
      if (!active || modal.classList.contains('hidden')) lastFocus = document.activeElement; openToken++; const token = openToken;
      const viewerId = currentUserId(); active = {postId:post.id, title:String(post.title || ''), artist:String(post.artist || ''), authReady:isAuthReady(), comments:[], offset:0, pageIndex:0, hasMore:false, loaded:false, loading:false, viewerId};
      replyTarget = null; clearReplyTarget(); textarea.value = ''; list.replaceChildren(); setStatus('Carregando comentários…');
      modal.querySelector('#commentsPostTitle').textContent = [post.title, post.artist].filter(Boolean).join(' · ');
      modal.classList.remove('hidden'); document.body.classList.add('modal-open');
      void loadCounts([post.id]);
      const canComment = isAuthReady() && !!viewerId;
      textarea.disabled = !canComment; submitButton.disabled = !canComment || submitPending;
      loginButton.classList.toggle('hidden', canComment || !isAuthReady());
      if (!canComment) {
        textarea.placeholder = isAuthReady() ? 'Entre para comentar…' : 'Restaurando sessão…';
        setStatus(isAuthReady() ? 'Você pode ler sem entrar; para comentar, faça login.' : 'Aguarde enquanto restauramos sua sessão.');
      } else { textarea.placeholder = 'Compartilhe uma ideia…'; }
      renderComments(); updatePageControls(); closeButton.focus();
      try {
        await fetchPage(token, post.id, viewerId, 0);
        if (isCurrent(token, post.id, viewerId) && active.comments.length > 0) setStatus(`Página ${active.pageIndex + 1} · ${active.comments.length} comentários carregados${active.hasMore ? ' · há mais' : ''}.`);
      } catch (error) {
        if (!isCurrent(token, post.id, viewerId)) return;
        console.error('Falha ao carregar comentários:', error); active.loaded = true;
        list.replaceChildren(); const failed = document.createElement('p'); failed.className = 'comments-error'; failed.textContent = 'Não foi possível carregar os comentários.';
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'button button-ghost'; retry.textContent = 'Tentar novamente'; retry.addEventListener('click', () => { active.comments=[];active.offset=0;open(post); }); failed.append(' ', retry); list.append(failed); setStatus('Confira sua conexão e tente novamente.');
      }
    }
    async function submit(event) {
      event.preventDefault();
      if (!active || submitPending) return;
      if (!isAuthReady()) { onToast('Aguarde, restaurando sua sessão.'); return; }
      const user = getUser(); if (!user?.id) { onLogin(); return; }
      const body = textarea.value;
      if (!body.trim() || [...body].length > MAX_BODY) return;
      if (!isCommentAllowed(body, moderation)) { onToast('Pode não mano'); return; }
      const postId = active.postId, viewerId = user.id, parentId = replyTarget?.id || null, token = openToken;
      submitPending = true; submitButton.disabled = true; submitButton.textContent = 'Enviando…';
      try {
        const outcome = await publishComment({client,postId,userId:viewerId,parentId,body,moderation,isCurrent:()=>token===openToken&&!!active&&active.postId===postId&&currentUserId()===viewerId&&!modal.classList.contains('hidden'),onCommitted:()=>{void refreshCounts([postId]);}});
        if (outcome.committed && outcome.comment) {
          // The insert is durable even if the modal or account changed while the request was in flight.
          const sameViewerPost = reconcileCommittedComment(active, outcome.comment, { postId, viewerId, currentUserId: currentUserId(), modalVisible: !modal.classList.contains('hidden') });
          if (sameViewerPost) {
            const commentIndex = active.comments.findIndex(item => item.id === outcome.comment.id);
            if (commentIndex >= 0) active.pageIndex = Math.floor(commentIndex / PAGE_SIZE);
            renderComments();
            if (token === openToken) {
              if (shouldClearCommentDraft(token, openToken, textarea.value, body)) textarea.value = '';
              if (replyTarget?.id === parentId || (!parentId && !replyTarget)) clearReplyTarget();
              setStatus('Comentário publicado.');
            } else if (active.postId === postId) setStatus('Novo comentário carregado.');
          }
        }
        if (outcome.reason === 'stale') return;
        if (!outcome.ok) throw outcome.error || new Error(outcome.reason);
      } catch (error) {
        console.error('Falha ao publicar comentário:', error);
        if (token === openToken && active?.postId === postId && currentUserId() === viewerId) setStatus('Não foi possível publicar. Confira sua conexão e tente novamente.');
      } finally {
        submitPending = false;
        if (modal && !modal.classList.contains('hidden') && active) { submitButton.disabled = !isAuthReady() || !currentUserId(); submitButton.textContent = replyTarget ? 'Responder' : 'Comentar'; }
      }
    }
    function refreshCounts(postIds) { for (const id of postIds || []) { countRequests.delete(id); counts.delete(id); failedCounts.delete(id); } return loadCounts(postIds); }
    function sessionChanged() {
      if (!active || !modal || modal.classList.contains('hidden')) return;
      const nextId = currentUserId(), nextReady = isAuthReady(); if (nextId === active.viewerId && nextReady === active.authReady) return;
      const post = {id:active.postId,title:active.title,artist:active.artist}; void open(post);
    }
    function requireLogin() { close(); onLogin(); }
    return Object.freeze({ open, close, loadCounts, refreshCounts, countFor, setCount, requireLogin, sessionChanged, buildCommentTree, pageSize: PAGE_SIZE });
  }
  return Object.freeze({ PAGE_SIZE, MAX_BODY, isCommentAllowed, fetchProfiles, publishComment, reconcileCommittedComment, shouldClearCommentDraft, commentsPage, buildCommentTree, createController, escapeHTML: esc });
});
