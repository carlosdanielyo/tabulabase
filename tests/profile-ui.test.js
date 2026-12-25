const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const utils = require('../profile-utils.js');
const tabPost = require('../tab-post.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'profile.js'), 'utf8');

class FakeElement {
  constructor(id = '') {
    this.id = id; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.dataset = {}; this.disabled = false;
    this.children = []; this.handlers = {}; this.attributes = {}; this.files = [];
    const classes = new Set(['hidden']);
    this.classList = { add: x => classes.add(x), remove: x => classes.delete(x), contains: x => classes.has(x), toggle: (x, force) => { if (force === undefined ? !classes.has(x) : force) classes.add(x); else classes.delete(x); } };
  }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = [...items]; }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  remove() {}
  focus() {}
}
function makePage({ userId = 'viewer', uploadError = null, posts = null } = {}) {
  const elements = new Map();
  const getElement = id => { if (!elements.has(id)) elements.set(id, new FakeElement(id)); return elements.get(id); };
  const queryCalls = [], updates = [], removedPaths = [], uploads = [];
  const profile = { id: 'someone-else', username: 'safe_name', display_name: '<b>Not HTML</b>', bio: 'Hello <script>bad</script>', avatar_path: null };
  const db = {
    from(table) {
      const query = { table, filters: [], select() { return this; }, eq(column, value) { this.filters.push([column, value]); return this; }, order() { return this; }, update(changes) { this.changes = changes; return this; }, maybeSingle: async () => { if (this.changes) { updates.push(this.changes); Object.assign(profile, this.changes); return { data: { id: profile.id }, error: null }; } return { data: profile, error: null }; },
        range: async (start, end) => {
          queryCalls.push({ table, filters: [...query.filters], start, end });
          if (posts) return { data: posts.slice(start, end + 1), error: null };
          const n = start === 0 ? 20 : 1;
          return { data: Array.from({ length: n }, (_, i) => ({ id: `post-${start+i}`, title: `Song ${start+i}`, artist: 'Artist', description: '', tab: 'e|--0--', created_at: '2026-01-01T00:00:00Z' })), error: null };
        }
      };
      return query;
    }, storage: { from() { return { getPublicUrl: path => ({ data: { publicUrl: `https://storage.invalid/${path}` } }), upload: async (path, blob) => { uploads.push({ path, blob }); return { error: uploadError }; }, remove: async paths => { removedPaths.push(...paths); return { error: null }; } }; } }
  };
  const document = { getElementById: getElement, querySelectorAll: () => [], addEventListener() {}, createElement: tag => tag === 'canvas' ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: cb => cb(new Blob(['webp bytes'], { type: 'image/webp' })) } : new FakeElement() };
  const window = { TabulaProfileUtils: utils, TabulaTabPost: tabPost, crypto: { randomUUID: () => '550e8400-e29b-41d4-a716-446655440000' } };
  vm.runInNewContext(script, { window, document, URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }, console, Intl, Date, Blob, createImageBitmap: async () => ({ width: 100, height: 90, close() {} }) });
  window.TabulaProfile.init({ client: db, getUser: () => ({ id: userId }), toast() {} });
  return { api: window.TabulaProfile, getElement, queryCalls, profile, updates, removedPaths, uploads };
}

test('perfil público mostra texto sem interpretá-lo e pagina posts filtrando pelo user_id', async () => {
  const page = makePage();
  await page.api.open('someone-else');
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), true);
  assert.equal(page.getElement('profileSignOut').classList.contains('hidden'), true);
  assert.equal(page.getElement('profileName').textContent, '<b>Not HTML</b>');
  assert.equal(page.getElement('profileBio').textContent, 'Hello <script>bad</script>');
  assert.equal(page.getElement('profilePosts').children.length, 20);
  assert.deepEqual(page.queryCalls[0], { table: 'posts', filters: [['user_id', 'someone-else']], start: 0, end: 19 });
  await page.getElement('profileLoadMore').handlers.click();
  assert.equal(page.getElement('profilePosts').children.length, 21);
  assert.deepEqual(page.queryCalls[1], { table: 'posts', filters: [['user_id', 'someone-else']], start: 20, end: 39 });
});

test('controles de edição e saída só aparecem para o proprietário', async () => {
  const page = makePage({ userId: 'someone-else' });
  await page.api.open('someone-else');
  assert.equal(page.getElement('profileEditToggle').classList.contains('hidden'), false);
  assert.equal(page.getElement('profileOwnerActions').classList.contains('hidden'), false);
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), true, 'o formulário só aparece ao iniciar a edição');
  assert.equal(page.getElement('profileSignOut').classList.contains('hidden'), false);
});



test('perfil público renderiza tablatura visual e mantém legado como texto seguro', async () => {
  const state = require('../tab-editor.js').createState();
  require('../tab-editor.js').setNote(state, 0, 0);
  const visual = tabPost.encode(state, require('../tab-editor.js').render(state));
  const page = makePage({ posts: [
    { id: 'visual-public', title: 'Acorde público', artist: 'Artista', description: '', tab: visual, created_at: '2026-01-01T00:00:00Z' },
    { id: 'legacy-public', title: 'Legado', artist: 'Artista', description: '', tab: 'e|--0--\nB|--1--', created_at: '2026-01-01T00:00:00Z' }
  ] });
  await page.api.open('someone-else');
  const cards = page.getElement('profilePosts').children;
  const visualTab = cards[0].children.find(child => child.className === 'profile-post-tab');
  const legacyTab = cards[1].children.find(child => child.className === 'profile-post-tab');
  assert.match(visualTab.innerHTML, /post-fretboards/);
  assert.match(visualTab.innerHTML, /Momento 1/);
  assert.equal(legacyTab.textContent, 'e|--0--\nB|--1--');
  assert.doesNotMatch(legacyTab.innerHTML, /<script>/);
});

test('perfil próprio também mostra braços visuais e mantém ações de proprietário', async () => {
  const editor = require('../tab-editor.js');
  const state = editor.createState(); editor.setNote(state, 5, 12);
  const page = makePage({ userId: 'someone-else', posts: [{ id: 'own-visual', title: 'Minha tablatura', artist: 'Eu', description: '', tab: tabPost.encode(state, editor.render(state)), created_at: '2026-01-01T00:00:00Z' }] });
  await page.api.open('someone-else');
  const visualTab = page.getElement('profilePosts').children[0].children.find(child => child.className === 'profile-post-tab');
  assert.match(visualTab.innerHTML, /post-fretboards/);
  assert.match(visualTab.innerHTML, /casa 12/);
  assert.equal(page.getElement('profileOwnerActions').classList.contains('hidden'), false);
});


test('perfil usa fallback textual seguro para post visual incompatível com o orçamento', async () => {
  const raw = tabPost.encode({ columns: Array.from({ length: 500 }, () => ({ mode: 'chord', 0: 12, 5: 36 })) }, 'Texto original para leitura');
  assert.ok(tabPost.unicodeLength(raw) < tabPost.MAX_POST_CHARS);
  const page = makePage({ posts: [{ id: 'costly', title: 'Post grande', artist: 'Artista', description: '', tab: raw, created_at: '2026-01-01T00:00:00Z' }] });
  await page.api.open('someone-else');
  const tab = page.getElement('profilePosts').children[0].children.find(child => child.className === 'profile-post-tab');
  assert.equal(tab.textContent, 'Texto original para leitura');
  assert.equal(tab.innerHTML, '', 'fallback entra por textContent, não como markup');
  assert.doesNotMatch(tab.textContent, /TABULABASE_VISUAL|"columns"/);
});


test('orçamento visual do perfil é compartilhado entre páginas carregadas', async () => {
  const editor = require('../tab-editor.js');
  const state = editor.createState();
  const visual = tabPost.encode(state, editor.render(state));
  const posts = Array.from({ length: 200 }, (_, i) => ({ id: `budget-${i}`, title: `Song ${i}`, artist: 'Artist', description: '', tab: visual, created_at: '2026-01-01T00:00:00Z' }));
  const page = makePage({ posts });
  await page.api.open('someone-else');
  for (let i = 0; i < 9; i++) await page.getElement('profileLoadMore').handlers.click();
  const rendered = page.getElement('profilePosts').children.filter(card => card.children.some(child => child.className === 'profile-post-tab' && /post-fretboards/.test(child.innerHTML))).length;
  assert.equal(page.getElement('profilePosts').children.length, 200);
  assert.ok(rendered <= Math.floor(tabPost.MAX_PROFILE_CELLS / 35));
  assert.equal(rendered, Math.floor(tabPost.MAX_PROFILE_CELLS / 35), 'moments seguintes mantêm fallback em vez de exceder custo total');
});

test('falha no upload preserva avatar anterior e não grava metadados do arquivo', async () => {
  const page = makePage({ userId: 'someone-else', uploadError: new Error('upload offline') });
  page.profile.avatar_path = 'someone-else/550e8400-e29b-41d4-a716-446655440000.webp';
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  page.getElement('profileAvatarFile').files = [{ type: 'image/jpeg', size: 120, name: 'private-photo.jpg' }];
  page.getElement('profileAvatarFile').handlers.change();
  await page.getElement('profileSave').handlers.click();
  assert.equal(page.profile.avatar_path, 'someone-else/550e8400-e29b-41d4-a716-446655440000.webp');
  assert.equal(page.updates.length, 0);
  assert.match(page.uploads[0].path, /^someone-else\/[0-9a-f-]+\.webp$/);
  assert.deepEqual(page.removedPaths, [page.uploads[0].path], 'a foto nova incompleta é removida, a anterior permanece intacta');
  assert.equal(Object.hasOwn(page.updates[0] || {}, 'name'), false);
  assert.match(page.getElement('profileError').textContent, /upload offline/);
});
