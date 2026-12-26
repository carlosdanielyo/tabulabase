const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const authUtils = require('../auth-utils.js');
const editor = require('../tab-editor.js');
const tabPost = require('../tab-post.js');
const likes = require('../likes.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function startPage(storage, options = {}) {
  const nodes = new Map();
  const authTabs = ['login', 'signup'].map(authMode => ({
    dataset: { authTab: authMode }, handlers: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(name, callback) { this.handlers[name] = callback; },
    click() { return this.handlers.click?.({ target: this }); }
  }));
  function element(id) {
    if (!nodes.has(id)) {
      const classes = new Set(['hidden']);
      nodes.set(id, {
        id, value: '', textContent: '', innerHTML: '', dataset: {}, disabled: false,
        handlers: {}, classList: {
          add: name => classes.add(name), remove: name => classes.delete(name),
          toggle: (name, force) => { if (force === undefined ? !classes.has(name) : force) classes.add(name); else classes.delete(name); },
          contains: name => classes.has(name)
        },
        addEventListener(name, cb) { this.handlers[name] = cb; },
        click() { return this.handlers.click?.({ target: this }); }, reset() {}
      });
    }
    return nodes.get(id);
  }
  let callback;
  let clientOptions;
  const calls = { profiles: 0, posts: 0, getSession: 0 };
  const db = { select() { return this; }, order() { return this; }, limit: async () => ({ data: [], error: null }), eq() { return this; }, maybeSingle: async () => ({ data: { username: 'tester', avatar_path: options.avatarPath || null }, error: null }), upsert: async row => { calls.upserts = (calls.upserts || 0) + 1; return options.profileUpsert ? options.profileUpsert(row) : { error: null }; } };
  const auth = {
    onAuthStateChange(cb) { callback = cb; },
    async signInWithPassword() { storage.session = { user: { id: 'test-user', email: 'test@example.invalid' } }; callback('SIGNED_IN', storage.session); return { data: { session: storage.session }, error: null }; },
    async signUp({ email }) { storage.session = { user: { id: 'new-user', email } }; callback('SIGNED_IN', storage.session); return { data: { user: storage.session.user, session: storage.session }, error: null }; },
    async getSession() { calls.getSession += 1; return { data: { session: storage.session }, error: null }; },
    async signOut() { if (options.failSignout) return { error: new Error('offline') }; storage.session = null; callback('SIGNED_OUT', null); return { error: null }; }
  };
  const profileApi = { opened: null, syncedAvatars: [], init() {}, open(id) { this.opened = id; }, syncHeaderAvatar(profile, user) { this.syncedAvatars.push({ path: profile?.avatar_path || null, userId: user?.id || null }); }, avatarUrl() { return ''; } };
  const fakeWindow = {
    TABULA_CONFIG: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-test-key' },
    supabase: { createClient(url, key, opts) { clientOptions = opts; return { auth, from: table => { if (table === 'profiles') calls.profiles += 1; if (table === 'posts') calls.posts += 1; return db; } }; } },
    fetch: options.nativeFetch || ((...args) => globalThis.fetch(...args)),
    TabulaAuthUtils: authUtils, TabulaAuthFetch: options.omitAuthFetch ? undefined : require('../auth-fetch.js'), TabulaTabEditor: editor, TabulaTabPost: tabPost, TabulaLikes: likes, TabulaProfile: profileApi,
    setTimeout(fn, delay) { if (!delay) queueMicrotask(fn); return 1; }, open() {}
  };
  const context = { window: fakeWindow, document: { getElementById: element, querySelectorAll: selector => selector === '[data-auth-tab]' ? authTabs : [] },
    setTimeout: fakeWindow.setTimeout, clearTimeout() {}, confirm: () => true, console, Date };
  vm.runInNewContext(script, context);
  return { element, profileApi, calls, selectAuthMode: mode => authTabs.find(tab => tab.dataset.authTab === mode).click(), nativeFetch: fakeWindow.fetch, emit: (event, session = storage.session) => callback(event, session), initial: () => callback('INITIAL_SESSION', storage.session), get options() { return clientOptions; } };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('app inicia com fetch nativo se o script de mitigação não carregou', async () => {
  const sentinel = { nativeFetchWorked: true };
  const page = startPage({ session: null }, { omitAuthFetch: true, nativeFetch: async () => sentinel });
  assert.equal(typeof page.options.global.fetch, 'function');
  assert.strictEqual(await page.options.global.fetch('https://example.invalid'), sentinel);
});

test('login simulado persiste numa nova página e sair limpa sessão', async () => {
  const storage = { session: null };
  const avatarPath = 'test-user/550e8400-e29b-41d4-a716-446655440000.webp';
  const first = startPage(storage, { avatarPath });
  assert.equal(first.options.auth.persistSession, true);
  assert.equal(first.options.auth.autoRefreshToken, true);
  assert.equal(typeof first.options.global.fetch, 'function', 'the refresh-only fetch wrapper is injected');
  assert.equal(first.element('loginOpen').classList.contains('hidden'), true);
  assert.equal(first.element('authLoading').classList.contains('hidden'), false);
  first.initial();
  await tick();
  assert.equal(first.element('loginOpen').classList.contains('hidden'), false);
  assert.equal(first.calls.posts, 1, 'the initial anonymous session loads the public feed once');
  first.element('authUsername').value = 'tester'; first.element('authPassword').value = 'fake-password';
  await first.element('authForm').handlers.submit({ preventDefault() {} });
  await tick();
  assert.equal(first.element('userMenu').classList.contains('hidden'), false);
  assert.equal(first.calls.profiles, 1, 'login loads its profile only through the auth listener');
  assert.equal(first.calls.posts, 2, 'login causes one authenticated feed load, not a second manual reload');
  assert.equal(first.calls.getSession, 0, 'login no longer performs redundant getSession');
  const renderCountAfterLogin = first.profileApi.syncedAvatars.length;
  first.emit('TOKEN_REFRESHED'); first.emit('TOKEN_REFRESHED'); first.emit('SIGNED_IN');
  await tick();
  assert.equal(first.calls.profiles, 1);
  assert.equal(first.calls.posts, 2);
  assert.equal(first.profileApi.syncedAvatars.length, renderCountAfterLogin, 'same-user auth events do not re-render the header');
  assert.ok(first.profileApi.syncedAvatars.some(item => item.userId === 'test-user' && item.path === avatarPath));
  const reloaded = startPage(storage, { avatarPath });
  assert.equal(reloaded.element('loginOpen').classList.contains('hidden'), true);
  reloaded.initial(); await tick();
  assert.equal(reloaded.element('userMenu').classList.contains('hidden'), false);
  assert.ok(reloaded.profileApi.syncedAvatars.some(item => item.userId === 'test-user' && item.path === avatarPath));
  assert.equal(reloaded.element('loginOpen').classList.contains('hidden'), true);
  await reloaded.element('userMenu').click(); await tick();
  assert.equal(storage.session.user.id, 'test-user', 'abrir conta não deve desconectar');
  assert.equal(reloaded.profileApi.opened, 'test-user');
  await reloaded.element('profileSignOut').click(); await tick();
  assert.equal(storage.session, null);
  const afterLogout = startPage(storage); afterLogout.initial(); await tick();
  assert.equal(afterLogout.element('loginOpen').classList.contains('hidden'), false);
  assert.equal(afterLogout.element('userMenu').classList.contains('hidden'), true);
});

test('falha ao sair não simula logout', async () => {
  const storage = { session: { user: { id: 'test-user', email: 'test@example.invalid' } } };
  const page = startPage(storage, { failSignout: true });
  page.initial(); await tick();
  await page.element('profileSignOut').click(); await tick();
  assert.ok(storage.session);
  assert.equal(page.element('userMenu').classList.contains('hidden'), false);
  assert.match(page.element('toast').textContent, /Não foi possível sair/);
});


test('cadastro aguarda o upsert do perfil antes de buscar perfil/feed', async () => {
  let finishUpsert;
  const upsertPending = new Promise(resolve => { finishUpsert = resolve; });
  const page = startPage({ session: null }, { profileUpsert: () => upsertPending });
  page.selectAuthMode('signup');
  page.element('authUsername').value = 'new_user';
  page.element('authPassword').value = 'fake-password';
  page.element('displayName').value = 'New User';

  const submit = page.element('authForm').handlers.submit({ preventDefault() {} });
  await tick();
  assert.equal(page.calls.posts, 0, 'signup hydration stays queued until the profile upsert completes');
  assert.equal(page.calls.profiles, 1, 'only the profile write has started');

  finishUpsert({ error: null });
  await submit;
  await tick();
  assert.equal(page.calls.profiles, 2, 'profile is read once after the write');
  assert.equal(page.calls.posts, 1, 'feed hydrates once after successful signup');
  assert.equal(page.calls.getSession, 0);
  assert.equal(page.element('userMenu').classList.contains('hidden'), false);
});


test('falha no upsert do perfil mostra erro e preserva a sessão sem repetir cadastro', async () => {
  const storage = { session: null };
  const page = startPage(storage, {
    profileUpsert: async () => ({ error: new Error('profile write denied') })
  });
  page.selectAuthMode('signup');
  page.element('authUsername').value = 'new_user';
  page.element('authPassword').value = 'fake-password';
  page.element('displayName').value = 'New User';

  await page.element('authForm').handlers.submit({ preventDefault() {} });
  await tick();

  assert.equal(page.element('authError').textContent, 'profile write denied', 'the backend failure must remain visible');
  assert.equal(storage.session?.user?.id, 'new-user', 'a successful Auth signup keeps its valid session despite profile-write failure');
  assert.equal(page.element('userMenu').classList.contains('hidden'), false, 'the surviving session is reflected in the UI');
  assert.equal(page.calls.upserts, 1, 'the failed profile write is not retried automatically');
  assert.equal(page.calls.profiles, 2, 'one write and one auth hydration read only');
  assert.equal(page.calls.posts, 1, 'the auth listener hydrates the feed once');
  assert.equal(page.calls.getSession, 0, 'failure handling does not start a session-reload loop');

  page.emit('TOKEN_REFRESHED');
  page.emit('SIGNED_IN');
  await tick();
  assert.equal(page.element('authError').textContent, 'profile write denied');
  assert.equal(storage.session?.user?.id, 'new-user');
  assert.equal(page.calls.upserts, 1);
  assert.equal(page.calls.profiles, 2);
  assert.equal(page.calls.posts, 1);
  assert.equal(page.calls.getSession, 0);
});

test('rejeição no upsert do perfil também preserva sessão e não dispara novo cadastro', async () => {
  const storage = { session: null };
  const page = startPage(storage, {
    profileUpsert: async () => { throw new Error('profile transport rejected'); }
  });
  page.selectAuthMode('signup');
  page.element('authUsername').value = 'rejected_user';
  page.element('authPassword').value = 'fake-password';
  page.element('displayName').value = 'Rejected User';

  await page.element('authForm').handlers.submit({ preventDefault() {} });
  await tick();

  assert.equal(page.element('authError').textContent, 'profile transport rejected');
  assert.equal(storage.session?.user?.id, 'new-user');
  assert.equal(page.element('userMenu').classList.contains('hidden'), false);
  assert.equal(page.calls.upserts, 1);
  assert.equal(page.calls.profiles, 2);
  assert.equal(page.calls.posts, 1);
  assert.equal(page.calls.getSession, 0);

  page.emit('TOKEN_REFRESHED');
  page.emit('SIGNED_IN');
  await tick();
  assert.equal(page.element('authError').textContent, 'profile transport rejected');
  assert.equal(storage.session?.user?.id, 'new-user');
  assert.equal(page.calls.upserts, 1);
  assert.equal(page.calls.profiles, 2);
  assert.equal(page.calls.posts, 1);
  assert.equal(page.calls.getSession, 0);
});
