const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const authUtils = require('../auth-utils.js');
const editor = require('../tab-editor.js');
const tabPost = require('../tab-post.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const SESSION = { user: { id: 'publisher-1', email: 'publisher@example.invalid' } };

function createPage({ refreshFailure = null, seedPosts = [] } = {}) {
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
  const insertedPosts = [...seedPosts];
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
    TabulaTabPost: tabPost,
    TabulaLikes: { createController: () => ({
      get: () => ({ liked: false, count: 0 }), isPending: () => false, isReady: () => true,
      load: async () => {}, setSession() {}
    }) },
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
    },
    async publishText(text) {
      await new Promise(resolve => setImmediate(resolve));
      element('publishHero').click();
      const tab = element('tablature'); tab.value = text; tab.handlers.input({ target: tab });
      await element('postForm').handlers.submit({ preventDefault() {} });
    },
    async publishOversizedVisual() {
      await new Promise(resolve => setImmediate(resolve));
      element('publishHero').click();
      const fretboard = element('fretboard');
      fretboard.handlers.click({ target: { closest: () => ({ dataset: { string: '0', fret: '12' } }) } });
      for (let i = 1; i < 170; i++) element('tabNext').click();
      await element('postForm').handlers.submit({ preventDefault() {} });
    },
    async publishVisualMixed() {
      await new Promise(resolve => setImmediate(resolve));
      element('songTitle').value = 'Acordes no braço';
      element('artist').value = 'Artista';
      element('description').value = '';
      element('publishHero').click();
      const chord = element('chordName');
      chord.value = '<img onerror';
      chord.handlers.input({ target: chord });
      const note = (string, fret) => element('fretboard').handlers.click({ target: { closest: () => ({ dataset: { string: String(string), fret: String(fret) } }) } });
      note(0, 0); note(5, 3);
      element('tabNext').click();
      element('tabMode').value = 'picking';
      element('tabMode').handlers.change({ target: element('tabMode') });
      chord.value = 'Am7'; chord.handlers.input({ target: chord });
      note(1, 10); note(4, 2);
      element('tabNext').click();
      element('tabMode').value = 'chord';
      element('tabMode').handlers.change({ target: element('tabMode') });
      note(2, 12);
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


test('publica notas como dados completos e o feed as mostra em braços visuais ordenados', async () => {
  const page = createPage();
  await page.publishVisualMixed();
  assert.equal(page.insertedPosts.length, 1);
  const saved = page.insertedPosts[0].tab;
  assert.ok(saved.startsWith(tabPost.MARKER), 'posts.tab contém o envelope versionado sem migração de schema');
  const decoded = tabPost.decode(saved);
  assert.equal(decoded.columns.length, 3);
  assert.equal(decoded.columns[0][0], 0, 'corda solta persiste');
  assert.equal(decoded.columns[1][1], 10, 'casas de dois dígitos persistem');
  assert.equal(decoded.columns[1].mode, 'picking');
  assert.equal(decoded.columns[2].mode, 'chord');
  assert.equal(decoded.columns[1].ac, 'Am7');
  const feed = page.element('feed').innerHTML;
  assert.match(feed, /post-fretboards/);
  assert.match(feed, /Acorde · Momento 1/);
  assert.match(feed, /Dedilhado · Momento 2/);
  assert.match(feed, /Acorde · Momento 3/);
  assert.ok(feed.indexOf('Momento 1') < feed.indexOf('Momento 2') && feed.indexOf('Momento 2') < feed.indexOf('Momento 3'));
  assert.match(feed, /&lt;img onerror/);
  assert.doesNotMatch(feed, /<script>|<img/);
});


test('feed limita HTML acumulado e mostra prévia legível nos posts excedentes', async () => {
  const state = editor.createState();
  const raw = tabPost.encode(state, 'x'.repeat(19000));
  assert.ok(raw && tabPost.unicodeLength(raw) < tabPost.MAX_POST_CHARS);
  const seedPosts = Array.from({ length: 100 }, (_, i) => ({
    id: `large-${i}`, user_id: `user-${i}`, title: `Post ${i}`, artist: 'Artist', description: '', tab: raw
  }));
  const page = createPage({ seedPosts });
  await new Promise(resolve => setImmediate(resolve));
  const feed = page.element('feed').innerHTML;
  const visualCount = (feed.match(/post-fretboards/g) || []).length;
  assert.ok(visualCount > 0 && visualCount < 100, 'orçamento global converte o restante para prévia textual');
  assert.match(feed, /class="tab-preview">x{850}/);
  assert.ok(feed.length < 1250000, `HTML do feed limitado: ${feed.length}`);
});

test('aceita posts.tab com 20.000 caracteres Unicode e rejeita 20.001 antes do insert', async () => {
  const atLimit = createPage();
  const exact = '🙂'.repeat(20000);
  await atLimit.publishText(exact);
  assert.equal(atLimit.insertedPosts.length, 1);
  assert.equal(tabPost.unicodeLength(atLimit.insertedPosts[0].tab), 20000);
  assert.equal(atLimit.insertedPosts[0].tab, exact);

  const tooLong = createPage();
  const over = '🙂'.repeat(20001);
  await tooLong.publishText(over);
  assert.equal(tooLong.insertedPosts.length, 0, 'nenhum insert chega ao banco');
  assert.match(tooLong.element('postError').textContent, /limite é 20\.000/);
  assert.equal(tooLong.element('tablature').value, over, 'o formulário retém integralmente o conteúdo');
});

test('serialização visual que excede 20.000 é interrompida antes do insert sem limpar o editor', async () => {
  const page = createPage();
  await page.publishOversizedVisual();
  assert.equal(page.insertedPosts.length, 0);
  assert.match(page.element('postError').textContent, /limite é 20\.000/);
  assert.match(page.element('tablature').value, /e\|/);
  assert.equal(page.element('postModal').classList.contains('hidden'), false);
  assert.equal(page.element('postSubmit').disabled, false);
});
