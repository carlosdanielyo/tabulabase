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
  const db = { select() { return this; }, order() { return this; }, limit: async () => ({ data: [], error: null }), eq() { return this; }, maybeSingle: async () => ({ data: { username: 'tester', avatar_path: options.avatarPath || null }, error: null }) };
  const auth = {
    onAuthStateChange(cb) { callback = cb; },
    async signInWithPassword() { storage.session = { user: { id: 'test-user', email: 'test@example.invalid' } }; callback('SIGNED_IN', storage.session); return { data: { session: storage.session }, error: null }; },
    async getSession() { return { data: { session: storage.session }, error: null }; },
    async signOut() { if (options.failSignout) return { error: new Error('offline') }; storage.session = null; callback('SIGNED_OUT', null); return { error: null }; }
  };
  const profileApi = { opened: null, syncedAvatars: [], init() {}, open(id) { this.opened = id; }, syncHeaderAvatar(profile, user) { this.syncedAvatars.push({ path: profile?.avatar_path || null, userId: user?.id || null }); }, avatarUrl() { return ''; } };
  const fakeWindow = {
    TABULA_CONFIG: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-test-key' },
    supabase: { createClient(url, key, opts) { clientOptions = opts; return { auth, from: () => db }; } },
    fetch: options.nativeFetch || ((...args) => globalThis.fetch(...args)),
    TabulaAuthUtils: authUtils, TabulaAuthFetch: options.omitAuthFetch ? undefined : require('../auth-fetch.js'), TabulaTabEditor: editor, TabulaTabPost: tabPost, TabulaLikes: likes, TabulaProfile: profileApi,
    setTimeout(fn, delay) { if (!delay) queueMicrotask(fn); return 1; }, open() {}
  };
  const context = { window: fakeWindow, document: { getElementById: element, querySelectorAll: () => [] },
    setTimeout: fakeWindow.setTimeout, clearTimeout() {}, confirm: () => true, console, Date };
  vm.runInNewContext(script, context);
  return { element, profileApi, nativeFetch: fakeWindow.fetch, initial: () => callback('INITIAL_SESSION', storage.session), get options() { return clientOptions; } };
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
  assert.equal(first.element('loginOpen').classList.contains('hidden'), false);
  first.element('authUsername').value = 'tester'; first.element('authPassword').value = 'fake-password';
  await first.element('authForm').handlers.submit({ preventDefault() {} });
  await tick();
  assert.equal(first.element('userMenu').classList.contains('hidden'), false);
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
