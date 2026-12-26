const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const authUtils = require('../auth-utils.js');
const editor = require('../tab-editor.js');
const tabPost = require('../tab-post.js');
const likes = require('../likes.js');
const feedSearch = require('../feed-search.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const session = { user: { id: 'current-user', email: 'user@example.invalid' } };
const tick = () => new Promise(resolve => setImmediate(resolve));

function createPage(postResponse, rpcResponse = async () => ({ data: [], error: null }), options = {}) {
  const nodes = new Map();
  function element(id) {
    if (!nodes.has(id)) {
      const classes = new Set(id === 'emptyState' ? ['hidden'] : []);
      nodes.set(id, {
        id, value: '', textContent: '', innerHTML: '', dataset: {}, disabled: false,
        handlers: {}, classList: {
          add: name => classes.add(name), remove: name => classes.delete(name),
          toggle: (name, force) => { if (force === undefined ? !classes.has(name) : force) classes.add(name); else classes.delete(name); },
          contains: name => classes.has(name)
        },
        addEventListener(name, callback) { this.handlers[name] = callback; },
        click() { return this.handlers.click?.({ target: this }); },
        reset() {}
      });
    }
    return nodes.get(id);
  }
  const feedView = element('feedView'); feedView.dataset.view = 'feed';
  const mineView = element('mineView'); mineView.dataset.view = 'mine';
  const feed = element('feed');
  let feedWrites = 0;
  let feedMarkup = '';
  const likeButtons = new Map();
  Object.defineProperty(feed, 'innerHTML', {
    get() { return feedMarkup; },
    set(markup) {
      feedWrites += 1;
      feedMarkup = markup;
      likeButtons.clear();
      for (const match of String(markup).matchAll(/<button\b([^>]*data-like="([^"]+)"[^>]*)>([\s\S]*?)<\/button>/g)) {
        const [, attributes, id, contents] = match;
        const classMatch = attributes.match(/class="([^"]*)"/);
        const classes = new Set((classMatch?.[1] || '').split(/\s+/).filter(Boolean));
        const attrs = new Map([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
        const heart = { textContent: contents.match(/class="like-heart"[^>]*>([^<]*)/)?.[1] || '' };
        const count = { textContent: contents.match(/class="like-count"[^>]*>([^<]*)/)?.[1] || '' };
        const button = {
          dataset: { like: id }, disabled: /\sdisabled(?:\s|$)/.test(attributes),
          classList: {
            toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
            contains(name) { return classes.has(name); }
          },
          setAttribute(name, value) { attrs.set(name, String(value)); },
          getAttribute(name) { return attrs.get(name) ?? null; },
          querySelector(selector) { return selector === '.like-heart' ? heart : selector === '.like-count' ? count : null; },
          focus() { this.focused = true; }
        };
        Object.defineProperty(button, 'title', { get() { return attrs.get('title') || ''; }, set(value) { attrs.set('title', value); } });
        likeButtons.set(id, button);
      }
    }
  });
  feed.querySelectorAll = selector => selector === '[data-like]' ? [...likeButtons.values()] : [];
  let tabRenderCalls = 0;
  const trackedTabPost = { ...tabPost, render(...args) { tabRenderCalls += 1; return tabPost.render(...args); } };
  let authListener;
  let currentSession = session;
  let postCalls = 0;
  let profileCalls = 0;
  let rpcCalls = 0;
  const deferred = [];
  const auth = {
    onAuthStateChange(callback) { authListener = callback; },
    async getSession() { return { data: { session: currentSession }, error: null }; }
  };
  const db = {
    from(table) {
      if (table === 'post_likes') {
        return {
          insert(row) { return options.likeInsert ? options.likeInsert(row) : Promise.resolve({ data: null, error: null }); },
          delete() {
            const filters = {};
            return {
              eq(key, value) { filters[key] = value; return this; },
              select() { return options.likeDelete ? options.likeDelete(filters) : Promise.resolve({ data: [{ post_id: filters.post_id }], error: null }); }
            };
          }
        };
      }
      return {
        select() { return this; },
        order() { return this; },
        limit() { return postResponse(++postCalls); },
        eq() { return this; },
        async maybeSingle() { profileCalls += 1; return { data: { username: 'tester' }, error: null }; }
      };
    },
    rpc(postIds) { return rpcResponse(postIds.post_ids, ++rpcCalls); }
  };
  const profile = { init() {}, refreshLikes() {}, avatarUrl() { return ''; } };
  const fakeWindow = {
    TABULA_CONFIG: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-test-key' },
    supabase: { createClient() { return { auth, from: table => db.from(table), rpc: (_name, args) => db.rpc(args) }; } },
    fetch: globalThis.fetch,
    TabulaAuthUtils: authUtils, TabulaTabEditor: editor, TabulaTabPost: trackedTabPost,
    TabulaLikes: likes, TabulaProfile: profile, TabulaFeedSearch: feedSearch,
    setTimeout(fn, delay) { if (delay === 0) { if (options.deferAuth) deferred.push(fn); else queueMicrotask(fn); } return 1; }, open() {}
  };
  const context = {
    window: fakeWindow,
    document: {
      getElementById: element,
      querySelectorAll(selector) { return selector === '[data-view]' ? [feedView, mineView] : []; }
    },
    setTimeout: fakeWindow.setTimeout, clearTimeout() {}, confirm: () => true,
    console: { error() {} }, Date
  };
  vm.runInNewContext(script, context);
  return {
    element,
    likeButton(id) { return likeButtons.get(id); },
    clickLike(id) {
      const button = likeButtons.get(id);
      assert.ok(button, `expected a rendered like button for ${id}`);
      return feed.handlers.click({ target: { closest: selector => selector === '[data-like]' ? button : null } });
    },
    get renderCounts() { return { feedWrites, tabRenderCalls }; },
    initial(nextSession = session) { currentSession = nextSession; authListener('INITIAL_SESSION', nextSession); },
    changeSession(nextSession, event = 'SIGNED_IN') { currentSession = nextSession; authListener(event, nextSession); },
    runDeferred() { const tasks = deferred.splice(0); tasks.forEach(task => task()); },
    get calls() { return { posts: postCalls, profiles: profileCalls, rpc: rpcCalls }; }
  };
}

async function settle() {
  await tick();
  await tick();
  await tick();
}

function post(id, title, userId) {
  return {
    id, user_id: userId, title, artist: 'Artista', description: '',
    tab: 'e|--0--\nB|--1--', created_at: '2026-01-01T00:00:00Z',
    profiles: { username: userId }
  };
}

test('primeiro render mantém loading até a resposta do feed', async () => {
  let resolvePosts;
  const page = createPage(() => new Promise(resolve => { resolvePosts = resolve; }));
  page.initial();
  await settle();

  assert.equal(page.element('postCount').textContent, 'Carregando...');
  assert.equal(page.element('emptyState').classList.contains('hidden'), true);
  assert.match(page.element('feed').innerHTML, /Preparando o palco/);
  assert.doesNotMatch(page.element('feed').innerHTML, /Nenhuma tablatura/);

  resolvePosts({
    data: [post('one', 'Primeiro som', session.user.id), post('two', 'Segundo som', 'someone-else')],
    error: null
  });
  await settle();
  assert.equal(page.element('postCount').textContent, '2 tablaturas');
  assert.equal(page.element('emptyState').classList.contains('hidden'), true);
  assert.match(page.element('feed').innerHTML, /Primeiro som/);
  assert.match(page.element('feed').innerHTML, /Segundo som/);
});

test('feed vazio só aparece depois de resposta bem-sucedida sem posts', async () => {
  const page = createPage(async () => ({ data: [], error: null }));
  page.initial();
  await settle();

  assert.equal(page.element('postCount').textContent, '0 tablaturas');
  assert.equal(page.element('emptyState').classList.contains('hidden'), false);
  assert.equal(page.element('feed').classList.contains('hidden'), true);
});

test('erro de rede mostra falha, não feed vazio', async () => {
  const page = createPage(() => Promise.reject(new Error('Failed to fetch')));
  page.initial();
  await settle();

  assert.equal(page.element('postCount').textContent, 'Erro ao carregar');
  assert.equal(page.element('emptyState').classList.contains('hidden'), true);
  assert.equal(page.element('feed').classList.contains('hidden'), false);
  assert.match(page.element('feed').innerHTML, /Não foi possível carregar o feed/);
  assert.doesNotMatch(page.element('feed').innerHTML, /Nenhuma tablatura/);

  page.element('searchInput').value = 'guitar';
  page.element('searchInput').handlers.input();
  assert.equal(page.element('postCount').textContent, 'Erro ao carregar');
  assert.match(page.element('feed').innerHTML, /Não foi possível carregar o feed/);

  let retry;
  const retryPage = createPage(call => call === 1
    ? Promise.reject(new Error('offline'))
    : new Promise(resolve => { retry = resolve; }));
  retryPage.initial();
  await settle();
  assert.equal(retryPage.element('postCount').textContent, 'Erro ao carregar');
  retryPage.changeSession(session, 'USER_UPDATED');
  await settle();
  assert.equal(retryPage.element('postCount').textContent, 'Carregando...');
  assert.doesNotMatch(retryPage.element('feed').innerHTML, /Nenhuma tablatura/);
  retry({ data: null, error: new Error('still offline') });
  await settle();
  assert.equal(retryPage.element('postCount').textContent, 'Erro ao carregar');
});

test('mudança de identidade invalida feed antigo antes do listener adiado', async () => {
  let rejectOld;
  let resolveNext;
  const nextSession = { user: { id: 'next-user', email: 'next@example.invalid' } };
  const page = createPage(call => call === 1
    ? new Promise((resolve, reject) => { rejectOld = reject; })
    : new Promise(resolve => { resolveNext = resolve; }),
  undefined, { deferAuth: true });

  page.initial();
  page.runDeferred();
  await settle();
  assert.equal(page.calls.posts, 1);
  assert.equal(page.element('postCount').textContent, 'Carregando...');

  page.changeSession(nextSession);
  assert.equal(page.element('postCount').textContent, 'Carregando...');
  assert.match(page.element('feed').innerHTML, /Preparando o palco/);
  assert.equal(page.element('emptyState').classList.contains('hidden'), true);
  assert.deepEqual(page.calls, { posts: 1, profiles: 1, rpc: 0 },
    'the synchronous auth callback invalidates and renders only; it does not query Supabase');

  rejectOld(new Error('old account request failed'));
  await settle();
  assert.equal(page.element('postCount').textContent, 'Carregando...');
  assert.doesNotMatch(page.element('feed').innerHTML, /Não foi possível carregar|Nenhuma tablatura/);
  assert.deepEqual(page.calls, { posts: 1, profiles: 1, rpc: 0 },
    'old request completion cannot expose error/empty state before the deferred listener task');

  page.runDeferred();
  await settle();
  assert.equal(page.calls.posts, 2, 'deferred profile load proceeds to a fresh feed request');
  assert.equal(page.calls.profiles, 2);
  assert.equal(page.element('postCount').textContent, 'Carregando...');

  resolveNext({ data: [post('next', 'Conta nova', nextSession.user.id)], error: null });
  await settle();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Conta nova/);
});

test('sucesso da requisição mais nova não é substituído por erro antigo', async () => {
  let rejectOld;
  let resolveNew;
  const page = createPage(call => call === 1
    ? new Promise((resolve, reject) => { rejectOld = reject; })
    : new Promise(resolve => { resolveNew = resolve; }));
  page.initial();
  await settle();
  page.changeSession(session, 'USER_UPDATED');
  await settle();

  resolveNew({ data: [post('newest', 'Resultado atual', session.user.id)], error: null });
  await settle();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Resultado atual/);

  rejectOld(new Error('erro atrasado')); await settle();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Resultado atual/);
  assert.doesNotMatch(page.element('feed').innerHTML, /Não foi possível carregar o feed/);
});

test('resposta vazia antiga não encerra loading enquanto requisição nova está pendente', async () => {
  let resolveOld;
  let resolveNew;
  const page = createPage(call => call === 1
    ? new Promise(resolve => { resolveOld = resolve; })
    : new Promise(resolve => { resolveNew = resolve; }));
  page.initial();
  await settle();
  page.changeSession(session, 'USER_UPDATED');
  await settle();

  resolveOld({ data: [], error: null });
  await settle();
  assert.equal(page.element('postCount').textContent, 'Carregando...');
  assert.equal(page.element('emptyState').classList.contains('hidden'), true);
  assert.doesNotMatch(page.element('feed').innerHTML, /Nenhuma tablatura/);

  resolveNew({ data: [post('newest', 'Resultado atual', session.user.id)], error: null });
  await settle();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Resultado atual/);
});

test('requisição antiga não altera loading ao concluir k.load depois de nova iniciar', async () => {
  let resolveOldPosts;
  let resolveNewPosts;
  let resolveOldLikes;
  const page = createPage(call => call === 1
    ? new Promise(resolve => { resolveOldPosts = resolve; })
    : new Promise(resolve => { resolveNewPosts = resolve; }),
  (ids, call) => call === 1
    ? new Promise(resolve => { resolveOldLikes = resolve; })
    : Promise.resolve({ data: [], error: null }));
  page.initial();
  await settle();
  resolveOldPosts({ data: [post('old', 'Resultado antigo', session.user.id)], error: null });
  await settle();

  page.changeSession(session, 'USER_UPDATED');
  await settle();
  resolveOldLikes({ data: [], error: null });
  await settle();
  assert.equal(page.element('postCount').textContent, 'Carregando...');
  assert.equal(page.element('emptyState').classList.contains('hidden'), true);
  assert.doesNotMatch(page.element('feed').innerHTML, /Resultado antigo/);

  resolveNewPosts({ data: [post('newest', 'Resultado atual', session.user.id)], error: null });
  await settle();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Resultado atual/);
});

test('pesquisa e visualização Minhas continuam funcionando após carregar', async () => {
  const page = createPage(async () => ({
    data: [post('own', 'Guitar song', session.user.id), post('other', 'Piano song', 'someone-else')],
    error: null
  }));
  page.initial();
  await settle();

  const search = page.element('searchInput');
  search.value = 'guitar';
  search.handlers.input();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Guitar song/);
  assert.doesNotMatch(page.element('feed').innerHTML, /Piano song/);

  search.value = '';
  search.handlers.input();
  page.element('mineView').click();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Guitar song/);
  assert.doesNotMatch(page.element('feed').innerHTML, /Piano song/);
});


test('busca do feed aceita @, ignora caixa e acentos no username e tolera perfil sem username', async () => {
  const page = createPage(async () => ({
    data: [
      { ...post('carlos', 'Acorde solar', 'carlos-id'), profiles: { username: 'Carlos', avatar_path: null } },
      { ...post('legacy', 'Ritmo antigo', 'legacy-id'), profiles: { username: null, avatar_path: null } },
      { ...post('other', 'Música do coração', 'other-id'), profiles: { username: 'OutraPessoa', avatar_path: null } }
    ],
    error: null
  }));
  page.initial();
  await settle();

  const search = page.element('searchInput');
  search.value = ' @CÁRLOS ';
  search.handlers.input();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Acorde solar/);
  assert.doesNotMatch(page.element('feed').innerHTML, /Ritmo antigo|Música do coração/);

  search.value = '@músico';
  search.handlers.input();
  assert.equal(page.element('postCount').textContent, '0 tablaturas');
  assert.equal(page.element('emptyState').classList.contains('hidden'), false);

  search.value = 'Ritmo antigo';
  search.handlers.input();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Ritmo antigo/);

  search.value = 'Música';
  search.handlers.input();
  assert.equal(page.element('postCount').textContent, '1 tablatura');
  assert.match(page.element('feed').innerHTML, /Música do coração/);
});

test('curtir atualiza só o botão alvo sem reconstruir cards ou tablaturas', async () => {
  const summaries = new Map([
    ['one', { count: 2, liked: false }],
    ['two', { count: 7, liked: false }]
  ]);
  let insertCalls = 0;
  let finishInsert;
  const page = createPage(
    async () => ({ data: [post('one', 'Primeira', 'someone-else'), post('two', 'Segunda', 'another-user')], error: null }),
    async ids => ({ data: ids.map(id => ({ post_id: id, like_count: summaries.get(id).count, liked_by_viewer: summaries.get(id).liked })), error: null }),
    {
      likeInsert(row) {
        insertCalls += 1;
        assert.deepEqual({ post_id: row.post_id, user_id: row.user_id }, { post_id: 'one', user_id: session.user.id });
        return new Promise(resolve => {
          finishInsert = () => {
            summaries.set('one', { count: 3, liked: true });
            resolve({ data: null, error: null });
          };
        });
      }
    }
  );
  page.initial();
  await settle();

  const first = page.likeButton('one');
  const untouched = page.likeButton('two');
  assert.ok(first && untouched);
  const before = page.renderCounts;
  const originalFirstCount = first.querySelector('.like-count').textContent;
  const originalUntouchedLabel = untouched.getAttribute('aria-label');
  const request = page.clickLike('one');

  assert.equal(page.likeButton('one'), first, 'the clicked DOM node remains mounted while pending');
  assert.equal(first.disabled, true);
  assert.equal(first.getAttribute('aria-pressed'), 'false');
  assert.equal(first.querySelector('.like-heart').textContent, '♡');
  assert.equal(first.querySelector('.like-count').textContent, originalFirstCount);
  assert.equal(untouched.disabled, false);
  assert.equal(untouched.getAttribute('aria-label'), originalUntouchedLabel);
  assert.deepEqual(page.renderCounts, before, 'pending state must not write feed HTML or render tab moments');

  await page.clickLike('one');
  assert.equal(insertCalls, 1, 'repeated clicks during pending are ignored');
  assert.deepEqual(page.renderCounts, before);

  finishInsert();
  await request;
  await settle();
  assert.equal(page.likeButton('one'), first, 'successful reconciliation keeps the original card control');
  assert.equal(first.disabled, false);
  assert.equal(first.classList.contains('liked'), true);
  assert.equal(first.getAttribute('aria-pressed'), 'true');
  assert.equal(first.getAttribute('aria-label'), 'Descurtir publicação. 3 curtidas');
  assert.equal(first.querySelector('.like-heart').textContent, '♥');
  assert.equal(first.querySelector('.like-count').textContent, '3');
  assert.equal(untouched.classList.contains('liked'), false);
  assert.equal(untouched.querySelector('.like-count').textContent, '7');
  assert.deepEqual(page.renderCounts, before, 'success updates one control without rebuilding cards or moments');
});

test('curtida com erro volta ao resumo autoritativo e libera o botão sem refazer o feed', async () => {
  const summaries = new Map([
    ['one', { count: 4, liked: false }],
    ['two', { count: 9, liked: false }]
  ]);
  const page = createPage(
    async () => ({ data: [post('one', 'Primeira', 'someone-else'), post('two', 'Segunda', 'another-user')], error: null }),
    async ids => ({ data: ids.map(id => ({ post_id: id, like_count: summaries.get(id).count, liked_by_viewer: summaries.get(id).liked })), error: null }),
    { likeInsert: async () => ({ data: null, error: { code: '42501', message: 'permission denied' } }) }
  );
  page.initial();
  await settle();
  const target = page.likeButton('one');
  const other = page.likeButton('two');
  const before = page.renderCounts;

  await page.clickLike('one');
  await settle();

  assert.equal(page.likeButton('one'), target);
  assert.equal(target.disabled, false);
  assert.equal(target.classList.contains('liked'), false);
  assert.equal(target.getAttribute('aria-pressed'), 'false');
  assert.equal(target.getAttribute('aria-label'), 'Curtir publicação. 4 curtidas');
  assert.equal(target.querySelector('.like-heart').textContent, '♡');
  assert.equal(target.querySelector('.like-count').textContent, '4');
  assert.equal(other.getAttribute('aria-label'), 'Curtir publicação. 9 curtidas');
  assert.equal(page.element('toast').textContent, 'Não foi possível atualizar a curtida. Tente novamente.');
  assert.deepEqual(page.renderCounts, before, 'failure and rollback must not rebuild the feed or moments');
});

test('remover curtida reconcilia o novo estado e a contagem sem recriar card', async () => {
  const summaries = new Map([['one', { count: 5, liked: true }]]);
  let finishDelete;
  const page = createPage(
    async () => ({ data: [post('one', 'Primeira', 'someone-else')], error: null }),
    async ids => ({ data: ids.map(id => ({ post_id: id, like_count: summaries.get(id).count, liked_by_viewer: summaries.get(id).liked })), error: null }),
    {
      likeDelete(filters) {
        assert.deepEqual(filters, { post_id: 'one', user_id: session.user.id });
        return new Promise(resolve => {
          finishDelete = () => {
            summaries.set('one', { count: 4, liked: false });
            resolve({ data: [{ post_id: 'one' }], error: null });
          };
        });
      }
    }
  );
  page.initial();
  await settle();
  const target = page.likeButton('one');
  const before = page.renderCounts;
  const request = page.clickLike('one');
  assert.equal(target.disabled, true);
  assert.equal(target.classList.contains('liked'), true, 'pending visual keeps the previous state');
  assert.equal(target.querySelector('.like-count').textContent, '5');
  assert.deepEqual(page.renderCounts, before);

  finishDelete();
  await request;
  await settle();
  assert.equal(page.likeButton('one'), target);
  assert.equal(target.disabled, false);
  assert.equal(target.classList.contains('liked'), false);
  assert.equal(target.getAttribute('aria-pressed'), 'false');
  assert.equal(target.querySelector('.like-heart').textContent, '♡');
  assert.equal(target.querySelector('.like-count').textContent, '4');
  assert.deepEqual(page.renderCounts, before);
});


test('usuário deslogado continua vendo o fluxo de login ao tentar curtir', async () => {
  const page = createPage(
    async () => ({ data: [post('one', 'Primeira', 'someone-else')], error: null }),
    async ids => ({ data: ids.map(id => ({ post_id: id, like_count: 0, liked_by_viewer: false })), error: null })
  );
  page.initial(null);
  await settle();

  const button = page.likeButton('one');
  assert.equal(button.disabled, false, 'resumo continua disponível antes de pedir autenticação');
  await page.clickLike('one');
  assert.equal(page.element('authModal').classList.contains('hidden'), false);
  assert.equal(page.element('toast').textContent, 'Entre para curtir esta publicação.');
  assert.equal(page.likeButton('one'), button);
});
