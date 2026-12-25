const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const authUtils = require('../auth-utils.js');
const editor = require('../tab-editor.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const SESSION = { user: { id: 'publisher-1', email: 'publisher@example.invalid' } };

function createPage({ refreshFailure = null } = {}) {
  const nodes = new Map();
  function element(id) {
    if (!nodes.has(id)) {
      const classes = new Set(['hidden']);
      nodes.set(id, {
        id, value: '', textContent: '', innerHTML: '', dataset: {}, disabled: false, title: '',
        handlers: {}, classList: {
          add: name => classes.add(name),
          remove: name => classes.delete(name),
          toggle: (name, force) => {
            if (force === undefined ? !classes.has(name) : force) classes.add(name);
            else classes.delete(name);
          },
          contains: name => classes.has(name)
        },
        addEventListener(name, callback) { this.handlers[name] = callback; },
        click() { return this.handlers.click?.({ target: this }); },
        reset() {
          for (const field of ['songTitle', 'artist', 'description', 'tablature']) element(field).value = '';
        }
      });
    }
    return nodes.get(id);
  }

  let authListener;
  let signOutCalls = 0;
  let storedSession = { user: { id: SESSION.user.id, email: SESSION.user.email } };
  const insertedPosts = [];
  const feedQueries = [];
  const auth = {
    onAuthStateChange(callback) { authListener = callback; },
    async getSession() { return { data: { session: storedSession }, error: null }; },
    async signOut() {
      signOutCalls += 1;
      storedSession = null;
      return { error: null };
    }
  };
  const db = {
    from(table) {
      const query = {
        select() { return this; },
        order() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: { username: 'publisher', display_name: 'Publisher' }, error: null }),
        insert: async row => {
          insertedPosts.push({ id: `post-${insertedPosts.length + 1}`, ...row });
          return { error: null };
        },
        limit: async () => {
          feedQueries.push(table);
          if (table === 'posts' && insertedPosts.length && refreshFailure) {
            if (refreshFailure === 'throw') throw new Error('feed refresh network failure');
            return { data: null, error: new Error('feed refresh query failure') };
          }
          return {
            data: table === 'posts' ? insertedPosts.map(post => ({
              ...post,
              created_at: '2026-12-25T12:00:00Z',
              profiles: { username: 'publisher', avatar_path: null }
            })) : [],
            error: null
          };
        }
      };
      return query;
    }
  };
  const profileApi = { init() {}, avatarUrl() { return ''; } };
  const fakeWindow = {
    TABULA_CONFIG: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-test-key' },
    supabase: { createClient: () => ({ auth, from: table => db.from(table) }) },
    fetch: (...args) => globalThis.fetch(...args),
    TabulaAuthUtils: authUtils,
    TabulaAuthFetch: require('../auth-fetch.js'),
    TabulaTabEditor: editor,
    TabulaProfile: profileApi,
    setTimeout(callback, delay) {
      if (!delay) queueMicrotask(callback);
      return 1;
    },
    open() {}
  };
  const context = {
    window: fakeWindow,
    document: { getElementById: element, querySelectorAll: () => [] },
    setTimeout: fakeWindow.setTimeout,
    clearTimeout() {},
    confirm: () => true,
    console: { error() {} },
    Date,
    Intl
  };
  vm.runInNewContext(script, context);
  authListener('INITIAL_SESSION', storedSession);

  return {
    element,
    get session() { return storedSession; },
    insertedPosts,
    feedQueries,
    get signOutCalls() { return signOutCalls; },
    async publish() {
      await new Promise(resolve => setImmediate(resolve));
      element('songTitle').value = 'Música de teste';
      element('artist').value = 'Artista de teste';
      element('description').value = '';
      element('tablature').value = 'e|--0--';
      element('publishHero').click();
      await element('postForm').handlers.submit({ preventDefault() {} });
    }
  };
}

test('publicar com sessão ativa não chama signOut e mantém a conta', async () => {
  const page = createPage();
  await page.publish();

  assert.equal(page.insertedPosts.length, 1);
  assert.equal(page.insertedPosts[0].user_id, SESSION.user.id);
  assert.equal(page.signOutCalls, 0);
  assert.equal(page.session.user.id, SESSION.user.id, 'a sessão autenticada permanece armazenada');
  assert.equal(page.element('userMenu').classList.contains('hidden'), false, 'o estado logado continua visível');
  assert.equal(page.element('postModal').classList.contains('hidden'), true);
  assert.equal(page.element('toast').textContent, 'Tablatura publicada com sucesso!');
});

test('erro de resposta ao atualizar o feed não desfaz nem mascara a publicação', async () => {
  const page = createPage({ refreshFailure: 'return-error' });
  await page.publish();

  assert.equal(page.insertedPosts.length, 1, 'o insert foi concluído uma única vez');
  assert.equal(page.signOutCalls, 0);
  assert.equal(page.element('postModal').classList.contains('hidden'), true);
  assert.equal(page.element('postError').textContent, '', 'erro de refresh não volta ao formulário como falha do insert');
  assert.match(page.element('toast').textContent, /Publicação salva/);
  assert.match(page.element('toast').textContent, /não publique novamente/);
});

test('exceção de rede no refresh também preserva sucesso do insert', async () => {
  const page = createPage({ refreshFailure: 'throw' });
  await page.publish();

  assert.equal(page.insertedPosts.length, 1);
  assert.equal(page.signOutCalls, 0);
  assert.equal(page.element('postModal').classList.contains('hidden'), true);
  assert.equal(page.element('postError').textContent, '');
  assert.match(page.element('toast').textContent, /Publicação salva/);
  assert.match(page.element('toast').textContent, /não publique novamente/);
});
