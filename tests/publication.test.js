const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const authUtils = require('../auth-utils.js');
const editor = require('../tab-editor.js');
const tabPost = require('../tab-post.js');
const postLinks = require('../post-links.js');
const feedSearch = require('../feed-search.js');
const publicationHero = require('../publication-hero.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const SESSION = { user: { id: 'publisher-1', email: 'publisher@example.invalid' } };

function createPage({ refreshFailure = null, seedPosts = [], missingLinksColumn = false, updateFailure = null, deferUpdate = false, deferHeroCheck = false } = {}) {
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
          for (const field of ['songTitle', 'artist', 'description', 'tablature', ...Array.from({ length: 5 }, (_, i) => `externalLinkLabel${i + 1}`), ...Array.from({ length: 5 }, (_, i) => `externalLinkUrl${i + 1}`)]) element(field).value = '';
        }
      });
    }
    return nodes.get(id);
  }

  let releaseUpdate;
  const updateGate = deferUpdate ? new Promise(resolve => { releaseUpdate = resolve; }) : null;
  let releaseHeroCheck;
  const heroCheckGate = deferHeroCheck ? new Promise(resolve => { releaseHeroCheck = resolve; }) : null;
  let heroQueryCalls = 0;
  let authListener;
  let signOutCalls = 0;
  let storedSession = { user: { id: SESSION.user.id, email: SESSION.user.email } };
  const insertedPosts = [...seedPosts];
  const feedQueries = [];
  const updateQueries = [];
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
        selectedColumns: '', filters: {}, updateRow: null,
        select(columns = '') { this.selectedColumns = columns; return this; },
        order() { return this; },
        eq(key, value) { this.filters[key] = value; return this; },
        update(row) { this.updateRow = row; return this; },
        delete() { this.deleteRow = true; return this; },
        then(resolve, reject) {
          if (!this.deleteRow) return Promise.resolve({ data: null, error: null }).then(resolve, reject);
          const index = insertedPosts.findIndex(post => post.id === this.filters.id);
          if (index >= 0) insertedPosts.splice(index, 1);
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
        maybeSingle: async function() {
          if (this.updateRow) {
            if (updateGate) await updateGate;
            updateQueries.push({ row: this.updateRow, filters: { ...this.filters } });
            if (updateFailure) return { data: null, error: new Error(updateFailure) };
            const found = insertedPosts.find(post => post.id === this.filters.id && post.user_id === this.filters.user_id);
            if (!found) return { data: null, error: null };
            Object.assign(found, this.updateRow);
            return { data: { id: found.id }, error: null };
          }
          return { data: { username: 'publisher', display_name: 'Publisher' }, error: null };
        },
        insert: async row => {
          if (missingLinksColumn && Object.hasOwn(row, 'external_links')) return { error: Object.assign(new Error('column external_links does not exist'), { code: '42703' }) };
          insertedPosts.push({ id: `post-${insertedPosts.length + 1}`, ...row });
          return { error: null };
        },
        limit: async function() {
          if (table === 'posts' && this.selectedColumns === 'id') {
            heroQueryCalls += 1;
            if (heroCheckGate) await heroCheckGate;
            return { data: insertedPosts.filter(post => post.user_id === SESSION.user.id).slice(0, 1).map(post => ({ id: post.id })), error: null };
          }
          feedQueries.push(table);
          if (table === 'posts' && missingLinksColumn && this.selectedColumns.includes('external_links')) {
            return { data: null, error: Object.assign(new Error('column external_links does not exist'), { code: '42703' }) };
          }
          if (table === 'posts' && insertedPosts.length && refreshFailure) {
            if (refreshFailure === 'throw') throw new Error('feed refresh network failure');
            return { data: null, error: new Error('feed refresh query failure') };
          }
          return {
            data: table === 'posts' ? insertedPosts.map(post => ({
              ...post,
              created_at: '2026-12-25T12:00:00Z',
              profiles: { username: post.username || 'publisher', avatar_path: post.profileAvatar || null }
            })) : [],
            error: null
          };
        }
      };
      return query;
    }
  };
  const profileApi = { init() {}, avatarUrl(path) { return path ? `https://storage.invalid/${path}` : ''; } };
  const fakeWindow = {
    TABULA_CONFIG: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-test-key' },
    supabase: { createClient: () => ({ auth, from: table => db.from(table) }) },
    fetch: (...args) => globalThis.fetch(...args),
    TabulaAuthUtils: authUtils,
    TabulaAuthFetch: require('../auth-fetch.js'),
    TabulaTabEditor: editor,
    TabulaTabPost: tabPost,
    TabulaPostLinks: postLinks,
    TabulaFeedSearch: feedSearch,
    TabulaPublicationHero: publicationHero,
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
    updateQueries,
    get signOutCalls() { return signOutCalls; },
    releaseUpdate() { releaseUpdate?.(); },
    releaseHeroCheck() { releaseHeroCheck?.(); },
    get heroQueryCalls() { return heroQueryCalls; },
    async deletePost(postId) {
      await new Promise(resolve => setImmediate(resolve));
      const event = { target: { closest(selector) { return selector === '[data-delete]' ? { dataset: { delete: postId } } : null; } } };
      await element('feed').handlers.click(event);
    },
    async edit(postId, change = () => {}) {
      await new Promise(resolve => setImmediate(resolve));
      const event = { target: { closest(selector) { return selector === '[data-edit]' ? { dataset: { edit: postId } } : null; } } };
      await element('feed').handlers.click(event);
      if (element('postModalTitle').textContent === 'Editar publicação') {
        change();
        await element('postForm').handlers.submit({ preventDefault() {} });
      }
    },
    async publishWithLinks(links) {
      await new Promise(resolve => setImmediate(resolve));
      element('songTitle').value = 'Música com links';
      element('artist').value = 'Artista';
      element('tablature').value = 'e|--0--';
      element('publishTop').click();
      links.forEach((link, index) => {
        element(`externalLinkLabel${index + 1}`).value = link.label;
        element(`externalLinkUrl${index + 1}`).value = link.url;
      });
      await element('postForm').handlers.submit({ preventDefault() {} });
    },
    async publish() {
      await new Promise(resolve => setImmediate(resolve));
      element('songTitle').value = 'Música de teste';
      element('artist').value = 'Artista de teste';
      element('description').value = '';
      element('tablature').value = 'e|--0--';
      element('publishTop').click();
      await element('postForm').handlers.submit({ preventDefault() {} });
    },
    async publishText(text) {
      await new Promise(resolve => setImmediate(resolve));
      element('publishTop').click();
      const tab = element('tablature'); tab.value = text; tab.handlers.input({ target: tab });
      await element('postForm').handlers.submit({ preventDefault() {} });
    },
    async publishOversizedVisual() {
      await new Promise(resolve => setImmediate(resolve));
      element('publishTop').click();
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
      element('publishTop').click();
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

  assert.equal(page.insertedPosts.length, 1, page.element('postError').textContent);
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


test('avatar do autor no feed mantém recorte, fallback e identidade com nomes longos', async () => {
  const longUsername = 'autor_' + 'nome_muito_longo'.repeat(8);
  const page = createPage({ seedPosts: [
    { id: 'avatar-image', user_id: 'artist-1', username: longUsername, profileAvatar: 'artist-1/550e8400-e29b-41d4-a716-446655440001.webp', title: 'Foto quadrada', artist: 'Artista', tab: 'e|--0--' },
    { id: 'avatar-fallback', user_id: 'artist-2', username: 'Sem foto', profileAvatar: null, title: 'Fallback', artist: 'Artista', tab: 'e|--0--' }
  ] });
  await new Promise(resolve => setImmediate(resolve));
  const feed = page.element('feed').innerHTML;
  assert.match(feed, /class="post-avatar-fallback" aria-hidden="true">A<\/span>/, 'a inicial fica pronta por baixo da imagem');
  assert.match(feed, /class="post-avatar"[^>]*>[\s\S]*?<img src="https:\/\/storage\.invalid\/artist-1\/550e8400-e29b-41d4-a716-446655440001\.webp" alt="" onerror="this\.remove\(\)">/);
  assert.match(feed, /class="post-identity"/);
  assert.ok(feed.includes(`@${longUsername}`), 'nome longo segue presente para quebra sem pressionar o avatar');
  assert.match(feed, /data-profile-id="artist-2"[^>]*><span class="post-avatar-fallback" aria-hidden="true">S<\/span><\/button>/, 'post sem foto conserva apenas o fallback textual');

  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.post-avatar\{[^}]*flex:0 0 42px[^}]*width:42px[^}]*height:42px[^}]*aspect-ratio:1\/1[^}]*overflow:hidden[^}]*border-radius:50%/);
  assert.match(css, /\.post-avatar img\{[^}]*width:100%[^}]*height:100%[^}]*object-fit:cover[^}]*object-position:50% 50%/);
  assert.match(css, /\.post-identity\{[^}]*min-width:0/);
  assert.match(css, /\.post-top \.post-author\{[^}]*overflow-wrap:anywhere/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /styles\.css\?v=post-avatar-fit-1/);
  assert.match(html, /app\.js\?v=post-avatar-fit-1/, 'bundle cache-busting acompanha a alteração do app.js');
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

test('publica até cinco links e mostra âncoras escapadas com isolamento da nova aba', async () => {
  const page = createPage();
  const links = [
    { label: 'Ouvir & curtir', url: 'https://music.example/song?a=1&b=2' },
    { label: 'Vídeo', url: 'https://video.example/watch' }
  ];
  await page.publishWithLinks(links);
  assert.equal(page.insertedPosts.length, 1);
  assert.deepEqual(page.insertedPosts[0].external_links, links);
  const html = page.element('feed').innerHTML;
  assert.match(html, /Ouvir &amp; curtir/);
  assert.match(html, /href="https:\/\/music\.example\/song\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer"/);
});

test('erro de coluna external_links preserva formulário e não descarta nem publica links', async () => {
  const page = createPage({ missingLinksColumn: true });
  await page.publishWithLinks([{ label: 'Ouvir', url: 'https://music.example/song' }]);
  assert.equal(page.insertedPosts.length, 0);
  assert.match(page.element('postError').textContent, /banco ainda não oferece suporte a links externos/);
  assert.equal(page.element('songTitle').value, 'Música com links');
  assert.equal(page.element('externalLinkLabel1').value, 'Ouvir');
  assert.equal(page.element('externalLinkUrl1').value, 'https://music.example/song');
  assert.equal(page.element('tablature').value, 'e|--0--');
  assert.equal(page.element('postModal').classList.contains('hidden'), false);
});

test('publicação sem links continua compatível com banco legado sem a coluna opcional', async () => {
  const page = createPage({ missingLinksColumn: true });
  await page.publish();
  assert.equal(page.insertedPosts.length, 1);
  assert.equal(Object.hasOwn(page.insertedPosts[0], 'external_links'), false);
  assert.match(page.element('feed').innerHTML, /Música de teste/);
  assert.equal(page.element('postError').textContent, '');
});

test('edição de post legado conserva tablatura, autor e data, e filtra update pelo dono', async () => {
  const legacy = {
    id: 'legacy-1', user_id: SESSION.user.id, title: 'Antigo', artist: 'Artista',
    description: 'descrição', tab: 'e|--0--\nB|--1--', created_at: '2020-01-01T00:00:00Z'
  };
  const page = createPage({ seedPosts: [legacy], missingLinksColumn: true });
  await new Promise(resolve => setImmediate(resolve));
  await page.edit('legacy-1', () => {
    page.element('songTitle').value = 'Título revisado';
    page.element('artist').value = 'Artista revisado';
    page.element('description').value = 'Nova descrição';
    const textarea = page.element('tablature');
    textarea.value = 'e|--5--\\nB|--3--';
    textarea.handlers.input({ target: textarea });
  });
  const saved = page.insertedPosts.find(post => post.id === 'legacy-1');
  assert.equal(saved.title, 'Título revisado');
  assert.equal(saved.artist, 'Artista revisado');
  assert.equal(saved.description, 'Nova descrição');
  assert.equal(saved.tab, 'e|--5--\\nB|--3--', 'modo legado grava o novo texto livre');
  assert.equal(saved.user_id, SESSION.user.id);
  assert.equal(saved.created_at, legacy.created_at);
  assert.deepEqual(page.updateQueries[0].filters, { id: 'legacy-1', user_id: SESSION.user.id });
  assert.equal(Object.hasOwn(page.updateQueries[0].row, 'user_id'), false, 'o cliente não pode trocar o dono');
  assert.equal(page.element('toast').textContent, 'Publicação atualizada com sucesso!');
});

test('edição de post visual mantém dados estruturados do editor e atualiza links existentes', async () => {
  const state = editor.createState(); editor.setNote(state, 0, 3); editor.setChord(state, 'Am');
  const encoded = tabPost.encode(state, 'e|--3--');
  const originalLinks = [{ label: 'Ouvir', url: 'https://music.example/old' }];
  const page = createPage({ seedPosts: [{
    id: 'visual-1', user_id: SESSION.user.id, title: 'Original', artist: 'Artista', description: '',
    tab: encoded, external_links: originalLinks, created_at: '2020-01-01T00:00:00Z'
  }] });
  await new Promise(resolve => setImmediate(resolve));
  await page.edit('visual-1', () => {
    page.element('songTitle').value = 'Visual alterado';
    page.element('externalLinkLabel1').value = 'Versão nova';
    page.element('externalLinkUrl1').value = 'https://music.example/new';
  });
  const saved = page.insertedPosts.find(post => post.id === 'visual-1');
  assert.equal(saved.title, 'Visual alterado');
  assert.equal(tabPost.decode(saved.tab).columns[0][0], 3);
  assert.equal(tabPost.decode(saved.tab).columns[0].ac, 'Am');
  assert.deepEqual(saved.external_links, [{ label: 'Versão nova', url: 'https://music.example/new' }]);
  assert.equal(saved.user_id, SESSION.user.id);
});

test('não exibe nem permite editar publicação alheia no cliente', async () => {
  const page = createPage({ seedPosts: [{
    id: 'other-1', user_id: 'someone-else', title: 'De outra pessoa', artist: 'Artista', description: '', tab: 'e|--0--'
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(page.element('feed').innerHTML, /data-edit="other-1"/);
  const before = page.insertedPosts.length;
  await page.edit('other-1');
  assert.equal(page.updateQueries.length, 0);
  assert.equal(page.insertedPosts.length, before);
  assert.match(page.element('toast').textContent, /só pode editar suas próprias publicações/);
});

test('falha RLS no update não limpa dados nem indica sucesso', async () => {
  const page = createPage({
    seedPosts: [{ id: 'owned-1', user_id: SESSION.user.id, title: 'Original', artist: 'Artista', description: '', tab: 'e|--0--' }],
    updateFailure: 'new row violates row-level security policy'
  });
  await new Promise(resolve => setImmediate(resolve));
  await page.edit('owned-1', () => { page.element('songTitle').value = 'Alterado'; });
  assert.equal(page.insertedPosts[0].title, 'Original');
  assert.equal(page.element('songTitle').value, 'Alterado');
  assert.equal(page.element('postModal').classList.contains('hidden'), false);
  assert.match(page.element('postError').textContent, /row-level security/);
  assert.deepEqual(page.updateQueries[0].filters, { id: 'owned-1', user_id: SESSION.user.id });
});

test('URL inválida impede insert e mantém música e links no formulário', async () => {
  const page = createPage();
  await page.publishWithLinks([{ label: 'Link perigoso', url: 'javascript:alert(1)' }]);
  assert.equal(page.insertedPosts.length, 0);
  assert.match(page.element('postError').textContent, /http:\/\/ ou https:\/\/|HTTP\(S\)/);
  assert.equal(page.element('songTitle').value, 'Música com links');
  assert.equal(page.element('externalLinkUrl1').value, 'javascript:alert(1)');
});


test('integra busca por autor com links renderizados no post e respeita as colunas opcionais', async () => {
  const page = createPage({ seedPosts: [{
    id: 'cross-1', user_id: 'another-user', title: 'Lua', artist: 'Banda', description: '',
    tab: 'e|--0--', external_links: [{ label: 'Ouvir', url: 'https://audio.example/track' }]
  }] });
  await new Promise(resolve => setImmediate(resolve));
  const search = page.element('searchInput');
  search.value = '@PUBLISH';
  search.handlers.input({ target: search });
  assert.match(page.element('feed').innerHTML, /Lua/);
  assert.match(page.element('feed').innerHTML, /href="https:\/\/audio\.example\/track"/);
  search.value = 'ninguém';
  search.handlers.input({ target: search });
  assert.doesNotMatch(page.element('feed').innerHTML, /cross-1|href="https:\/\/audio\.example/);
});

test('edição sem tocar nos links de publicação preserva todos os links', async () => {
  const originalLinks = [{ label: 'Áudio', url: 'https://audio.example/a' }, { label: 'Vídeo', url: 'http://video.example/b' }];
  const page = createPage({ seedPosts: [{ id: 'keep-links', user_id: SESSION.user.id, title: 'Original', artist: 'Artista', description: '', tab: 'e|--0--', external_links: originalLinks }] });
  await new Promise(resolve => setImmediate(resolve));
  await page.edit('keep-links', () => { page.element('songTitle').value = 'Título atualizado'; });
  assert.deepEqual(page.insertedPosts.find(post => post.id === 'keep-links').external_links, originalLinks);
});


test('salvamento pendente bloqueia abrir outra edição e mantém o rascunho atual', async () => {
  const page = createPage({ deferUpdate: true, seedPosts: [
    { id: 'owned-1', user_id: SESSION.user.id, title: 'Primeira', artist: 'A', description: '', tab: 'e|--0--', external_links: [] },
    { id: 'owned-2', user_id: SESSION.user.id, title: 'Segunda', artist: 'B', description: '', tab: 'e|--1--', external_links: [] }
  ] });
  await new Promise(resolve => setImmediate(resolve));
  await page.element('feed').handlers.click({ target: { closest: selector => selector === '[data-edit]' ? { dataset: { edit: 'owned-1' } } : null } });
  page.element('songTitle').value = 'Primeira editada';
  const pending = page.element('postForm').handlers.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  page.element('publishTop').click();
  let repeatedPrevented = false;
  await page.element('postForm').handlers.submit({ preventDefault() { repeatedPrevented = true; } });
  assert.equal(repeatedPrevented, true, 'submit duplicado continua prevenindo navegação nativa');
  await page.element('feed').handlers.click({ target: { closest: selector => selector === '[data-edit]' ? { dataset: { edit: 'owned-2' } } : null } });
  assert.equal(page.element('songTitle').value, 'Primeira editada');
  assert.equal(page.element('postModal').classList.contains('hidden'), false);
  assert.equal(page.element('postClose').disabled, true, 'fechamento está bloqueado até concluir');
  assert.equal(page.updateQueries.length, 0, 'update fica pendente até liberar a promessa');
  page.releaseUpdate();
  await pending;
  assert.equal(page.element('postClose').disabled, false);
  assert.equal(page.updateQueries.length, 1);
});


test('edição de post com links não representáveis é bloqueada sem perda de dados', async () => {
  const existingLinks = Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, url: `https://example.com/${i}` }));
  const page = createPage({ seedPosts: [{ id: 'too-many', user_id: SESSION.user.id, title: 'Original', artist: 'Artista', description: '', tab: 'e|--0--', external_links: existingLinks }] });
  await new Promise(resolve => setImmediate(resolve));
  await page.element('feed').handlers.click({ target: { closest: selector => selector === '[data-edit]' ? { dataset: { edit: 'too-many' } } : null } });
  assert.equal(page.element('postModal').classList.contains('hidden'), true);
  assert.equal(page.element('songTitle').value, '');
  assert.match(page.element('toast').textContent, /Edição bloqueada.*mais de 5 links/);
  assert.equal(page.updateQueries.length, 0);
  assert.equal(page.insertedPosts[0].external_links.length, 6);
});


test('publicar conclui sem aguardar consulta de visibilidade suspensa', async () => {
  const page = createPage({ deferHeroCheck: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(page.heroQueryCalls >= 1, 'a hidratação iniciou a consulta inicial');
  let timer;
  try {
    await Promise.race([
      page.publish(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('publicação aguardou a consulta do hero')), 150) })
    ]);
    assert.equal(page.insertedPosts.length, 1, 'a gravação terminou com sucesso');
    assert.equal(page.element('toast').textContent, 'Tablatura publicada com sucesso!');
    assert.ok(page.heroQueryCalls >= 2, 'a visibilidade foi reconsultada após publicar');
  } finally {
    clearTimeout(timer);
    page.releaseHeroCheck();
  }
});

test('excluir conclui sem aguardar consulta de visibilidade suspensa', async () => {
  const page = createPage({
    deferHeroCheck: true,
    seedPosts: [{ id: 'owned-post', user_id: SESSION.user.id, title: 'Minha', artist: 'A', description: '', tab: 'e|--0--' }]
  });
  await new Promise(resolve => setImmediate(resolve));
  let timer;
  try {
    await Promise.race([
      page.deletePost('owned-post'),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('exclusão aguardou a consulta do hero')), 150) })
    ]);
    assert.equal(page.insertedPosts.length, 0, 'a exclusão foi concluída');
    assert.equal(page.element('toast').textContent, 'Publicação excluída.');
    assert.ok(page.heroQueryCalls >= 2, 'a visibilidade foi reconsultada após excluir');
  } finally {
    clearTimeout(timer);
    page.releaseHeroCheck();
  }
});


test('editing a legacy visual post backfills missing chords across moments and survives a save/reload cycle', async () => {
  const legacyColumns = [
    { mode: 'chord', ac: '', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 }, // e0 B1 G0 D2 A3 = C
    { mode: 'picking', ac: 'Am (dedilhado)', 0: 5, 2: 7 },
    { mode: 'chord', ac: 'C antigo', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 }
  ];
  const legacy = {
    id: 'legacy-visual-missing-chords', user_id: SESSION.user.id,
    title: 'Post visual antigo', artist: 'Artista', description: 'Dados antigos preservados',
    tab: tabPost.MARKER + JSON.stringify({ version: 1, columns: legacyColumns, text: 'texto de apoio antigo' })
  };
  const page = createPage({ seedPosts: [legacy] });
  const changeNote = (string, fret) => page.element('fretboard').handlers.click({
    target: { closest: () => ({ dataset: { string: String(string), fret: String(fret) } }) }
  });

  await page.edit(legacy.id, () => {
    assert.equal(page.element('chordName').value, 'C', 'C is inferred as soon as edit opens, without note changes');
    assert.equal(page.element('tabMode').value, 'chord');
    page.element('tabNext').click();
    assert.equal(page.element('tabMode').value, 'picking');
    assert.equal(page.element('chordName').value, 'Am (dedilhado)');
    page.element('tabNext').click();
    assert.equal(page.element('chordName').value, 'C antigo');
    changeNote(4, 3);
    assert.equal(page.element('chordName').value, 'C antigo', 'legacy label is not replaced by note edits');
  });

  const stored = page.insertedPosts.find(post => post.id === legacy.id);
  const saved = tabPost.decode(stored.tab);
  assert.equal(stored.title, legacy.title);
  assert.equal(stored.description, legacy.description);
  assert.equal(saved.columns[0].ac, 'C');
  assert.equal(saved.columns[0].acSource, 'auto');
  assert.deepEqual(saved.columns[0], { ...legacyColumns[0], ac: 'C', acSource: 'auto' });
  assert.deepEqual(saved.columns[1], { ...legacyColumns[1], acSource: 'manual' }, 'dedilhado data and old text label are retained');
  assert.equal(saved.columns[2].ac, 'C antigo');
  assert.equal(saved.columns[2].acSource, 'manual');
  assert.equal(saved.columns[2][4], undefined, 'the intentional note edit was saved');

  await page.edit(legacy.id, () => {
    assert.equal(page.element('chordName').value, 'C');
    page.element('tabNext').click();
    assert.equal(page.element('chordName').value, 'Am (dedilhado)');
    page.element('tabNext').click();
    assert.equal(page.element('chordName').value, 'C antigo');
  });
  const reloaded = tabPost.decode(page.insertedPosts.find(post => post.id === legacy.id).tab);
  assert.equal(reloaded.columns[0].acSource, 'auto');
  assert.equal(reloaded.columns[1].mode, 'picking');
  assert.equal(reloaded.columns[1][0], 5);
  assert.equal(reloaded.columns[2].acSource, 'manual');
});

test('legacy manual chord name without provenance is never auto-overwritten on note changes', async () => {
  const columns = [{ mode: 'chord', ac: 'C escrito pelo usuário', 0: 0, 1: 1, 2: 0, 3: 2, 4: 3 }];
  const post = {
    id: 'legacy-manual-label', user_id: SESSION.user.id, title: 'Acorde manual', artist: 'Artista', description: '',
    tab: tabPost.MARKER + JSON.stringify({ version: 1, columns, text: '' })
  };
  const page = createPage({ seedPosts: [post] });
  await page.edit(post.id, () => {
    assert.equal(page.element('chordName').value, 'C escrito pelo usuário');
    page.element('fretboard').handlers.click({ target: { closest: () => ({ dataset: { string: '4', fret: '3' } }) } });
    assert.equal(page.element('chordName').value, 'C escrito pelo usuário');
  });
  const saved = tabPost.decode(page.insertedPosts[0].tab);
  assert.equal(saved.columns[0].ac, 'C escrito pelo usuário');
  assert.equal(saved.columns[0].acSource, 'manual');
});

test('malformed visual payload and old free-text posts stay verbatim in the text editor', async () => {
  for (const [id, tab] of [
    ['malformed-visual', tabPost.MARKER + JSON.stringify({ version: 99, columns: [], text: '' })],
    ['old-free-text', 'e|--0--\nB|--1--\nG|--0--\n# an old note; preserve exactly']
  ]) {
    const post = { id, user_id: SESSION.user.id, title: id, artist: 'Artista', description: '', tab };
    const page = createPage({ seedPosts: [post] });
    await page.edit(id, () => {
      assert.equal(page.element('tablature').value, tab);
      assert.equal(page.element('tabMode').disabled, true, 'unparsed data stays in plain-text mode');
    });
    assert.equal(page.insertedPosts[0].tab, tab, 'saving without edits must not coerce or destroy the original text');
  }
});
