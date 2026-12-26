const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const utils = require('../profile-utils.js');
const tabPost = require('../tab-post.js');
const postLinks = require('../post-links.js');
const script = fs.readFileSync(path.join(__dirname, '..', 'profile.js'), 'utf8');

class FakeElement {
  constructor(id = '') {
    this.id = id; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.dataset = {}; this.disabled = false;
    this.children = []; this.handlers = {}; this.attributes = {}; this.files = [];
    const classes = new Set(['hidden']);
    this.classList = { add: x => classes.add(x), remove: x => classes.delete(x), contains: x => classes.has(x), toggle: (x, force) => { if (force === undefined ? !classes.has(x) : force) classes.add(x); else classes.delete(x); } };
  }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  append(...items) { for (const item of items) { item.parentElement = this; this.children.push(item); } }
  replaceChildren(...items) { for (const item of this.children) item.parentElement = null; this.children = []; this.append(...items); }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  remove() { if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter(item => item !== this); this.parentElement = null; } }
  querySelector(selector) { return selector === 'img' ? this.children.find(item => item.tagName === 'img') || null : null; }
  focus() {}
}
function makePage({ userId = 'viewer', uploadError = null, posts = null, missingLinksColumn = false, missingPostLinksColumn = false, externalLinks = [], confirmDiscard = false } = {}) {
  const elements = new Map();
  const getElement = id => { if (!elements.has(id)) elements.set(id, new FakeElement(id)); return elements.get(id); };
  const queryCalls = [], profileSelects = [], updates = [], removedPaths = [], uploads = [];
  const profile = { id: 'someone-else', username: 'safe_name', display_name: '<b>Not HTML</b>', bio: 'Hello <script>bad</script>', avatar_path: null, external_links: externalLinks };
  const db = {
    from(table) {
      const query = { table, filters: [], select(columns) { this.columns = columns; if (table === 'profiles' && columns) profileSelects.push(columns); return this; }, eq(column, value) { this.filters.push([column, value]); return this; }, order() { return this; }, update(changes) { this.changes = changes; return this; }, maybeSingle: async function() { if (this.changes) { updates.push(this.changes); Object.assign(profile, this.changes); return { data: { id: profile.id }, error: null }; } if (table === 'profiles' && missingLinksColumn && this.columns?.includes('external_links')) return { data: null, error: { code: '42703', message: 'column profiles.external_links does not exist' } }; return { data: profile, error: null }; },
        range: async (start, end) => {
          queryCalls.push({ table, filters: [...query.filters], start, end, columns: query.columns });
          if (table === 'posts' && missingPostLinksColumn && query.columns?.includes('external_links')) return { data: null, error: { code: '42703', message: 'column posts.external_links does not exist' } };
          if (posts) return { data: posts.slice(start, end + 1), error: null };
          const n = start === 0 ? 20 : 1;
          return { data: Array.from({ length: n }, (_, i) => ({ id: `post-${start+i}`, title: `Song ${start+i}`, artist: 'Artist', description: '', tab: 'e|--0--', created_at: '2026-01-01T00:00:00Z' })), error: null };
        }
      };
      return query;
    }, storage: { from() { return { getPublicUrl: path => ({ data: { publicUrl: `https://storage.invalid/${path}` } }), upload: async (path, blob) => { uploads.push({ path, blob }); return { error: uploadError }; }, remove: async paths => { removedPaths.push(...paths); return { error: null }; } }; } }
  };
  const document = { getElementById: getElement, querySelectorAll: () => [], addEventListener() {}, createElement: tag => { if (tag === 'canvas') return { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: cb => cb(new Blob(['webp bytes'], { type: 'image/webp' })) }; const element = new FakeElement(); element.tagName = tag; return element; } };
  class TestURL extends URL { static createObjectURL() { return 'blob:mock'; } static revokeObjectURL() {} }
  const window = { TabulaProfileUtils: utils, TabulaTabPost: tabPost, TabulaPostLinks: postLinks, confirm: () => confirmDiscard, crypto: { randomUUID: () => '550e8400-e29b-41d4-a716-446655440000' } };
  vm.runInNewContext(script, { window, document, URL: TestURL, console, Intl, Date, Blob, createImageBitmap: async () => ({ width: 100, height: 90, close() {} }) });
  window.TabulaProfile.init({ client: db, getUser: () => ({ id: userId }), toast() {} });
  return { api: window.TabulaProfile, getElement, queryCalls, profileSelects, profile, updates, removedPaths, uploads };
}

test('perfil público mostra texto sem interpretá-lo e pagina posts filtrando pelo user_id', async () => {
  const page = makePage();
  await page.api.open('someone-else');
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), true);
  assert.equal(page.getElement('profileSignOut').classList.contains('hidden'), true);
  assert.equal(page.getElement('profileName').textContent, '<b>Not HTML</b>');
  assert.equal(page.getElement('profileBio').textContent, 'Hello <script>bad</script>');
  assert.equal(page.getElement('profilePosts').children.length, 20);
  assert.deepEqual({ ...page.queryCalls[0], columns: undefined }, { table: 'posts', filters: [['user_id', 'someone-else']], start: 0, end: 19, columns: undefined });
  await page.getElement('profileLoadMore').handlers.click();
  assert.equal(page.getElement('profilePosts').children.length, 21);
  assert.deepEqual({ ...page.queryCalls[1], columns: undefined }, { table: 'posts', filters: [['user_id', 'someone-else']], start: 20, end: 39, columns: undefined });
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


test('perfil exibe links HTTP/HTTPS com texto seguro e atributos de nova guia', async () => {
  const page = makePage({ externalLinks: [
    { label: '<b>Portfólio</b>', url: 'https://example.com/portfolio' },
    { label: 'Rede social', url: 'javascript:alert(1)' },
  ] });
  await page.api.open('someone-else');
  const links = page.getElement('profileExternalLinks').children;
  assert.equal(links.length, 1);
  assert.equal(links[0].textContent, '<b>Portfólio</b> (example.com)');
  assert.equal(links[0].href, 'https://example.com/portfolio');
  assert.equal(links[0].target, '_blank');
  assert.equal(links[0].rel, 'noopener noreferrer');
  assert.equal(page.getElement('profileLinksSection').classList.contains('hidden'), false);
});

test('cabeçalho usa fallback do nome quando a conta ainda não tem foto', () => {
  const page = makePage({ userId: 'someone-else' });
  const button = page.getElement('userMenu');
  page.api.syncHeaderAvatar({ username: 'safe_name', avatar_path: null }, { id: 'someone-else', email: 'safe@example.invalid' });
  assert.equal(button.children.length, 1);
  assert.equal(button.children[0].className, 'header-avatar-fallback');
  assert.equal(button.children[0].textContent, 'S');
  assert.equal(button.attributes['aria-label'], 'Abrir perfil de safe_name');
});

test('salva links válidos e atualiza o avatar do cabeçalho imediatamente', async () => {
  const oldAvatar = 'someone-else/550e8400-e29b-41d4-a716-446655440000.webp';
  const page = makePage({ userId: 'someone-else', externalLinks: [{ label: 'Site', url: 'https://example.com' }] });
  page.profile.avatar_path = oldAvatar;
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  const row = page.getElement('profileLinkRows').children[0];
  row.children[0].value = 'Meu novo site';
  row.children[1].value = 'https://new.example/';
  await page.getElement('profileSave').handlers.click();
  assert.deepEqual(page.updates[0].external_links, [{ label: 'Meu novo site', url: 'https://new.example/' }]);
  assert.equal(page.profile.external_links[0].label, 'Meu novo site');
  assert.equal(page.getElement('profileExternalLinks').children[0].textContent, 'Meu novo site (new.example)');
  assert.equal(page.getElement('userMenu').querySelector('img').src, `https://storage.invalid/${oldAvatar}`);
});

test('schema sem external_links mantém o perfil e explica por que não salvou links', async () => {
  const page = makePage({ userId: 'someone-else', missingLinksColumn: true });
  await page.api.open('someone-else');
  assert.equal(page.profileSelects.length, 2, 'consulta com a coluna e depois repete sem ela');
  assert.equal(page.getElement('profileName').textContent, '<b>Not HTML</b>');
  assert.equal(page.getElement('profileLinksSchemaNotice').classList.contains('hidden'), false);
  page.getElement('profileEditToggle').handlers.click();
  page.getElement('profileLinkAdd').handlers.click();
  const row = page.getElement('profileLinkRows').children[0];
  row.children[0].value = 'Meu site';
  row.children[1].value = 'https://example.com';
  page.getElement('profileBioInput').value = 'Bio que posso salvar depois';
  await page.getElement('profileSave').handlers.click();
  assert.match(page.getElement('profileError').textContent, /profiles\.external_links/);
  assert.equal(page.updates.length, 0, 'não manda atualização parcial que descarte o link');
  row.children[2].handlers.click();
  await page.getElement('profileSave').handlers.click();
  assert.equal(page.updates[0].bio, 'Bio que posso salvar depois');
  assert.equal(Object.hasOwn(page.updates[0], 'external_links'), false);
});

test('validação do editor bloqueia javascript antes do update', async () => {
  const page = makePage({ userId: 'someone-else' });
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  page.getElement('profileLinkAdd').handlers.click();
  const row = page.getElement('profileLinkRows').children[0];
  row.children[0].value = 'Ruim';
  row.children[1].value = 'javascript:alert(1)';
  await page.getElement('profileSave').handlers.click();
  assert.match(page.getElement('profileError').textContent, /http:\/\//);
  assert.equal(page.updates.length, 0);
});


test('editar apenas a biografia preserva os links existentes do perfil', async () => {
  const links = [{ label: 'Site', url: 'https://example.com' }, { label: 'Canal', url: 'http://video.example' }];
  const page = makePage({ userId: 'someone-else', externalLinks: links });
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  page.getElement('profileBioInput').value = 'Nova biografia';
  await page.getElement('profileSave').handlers.click();
  assert.equal(Object.hasOwn(page.updates[0], 'external_links'), false, 'update parcial não regrava links intactos');
  assert.deepEqual(page.profile.external_links, links, 'links existentes continuam no perfil');
});


test('perfil com mais de cinco links bloqueia edição sem truncar nem atualizar dados', async () => {
  const externalLinks = Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, url: `https://example.com/${i}` }));
  const page = makePage({ userId: 'someone-else', externalLinks });
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), true);
  assert.match(page.getElement('profileError').textContent, /Edição bloqueada/);
  assert.equal(page.updates.length, 0);
  assert.equal(page.profile.external_links.length, 6);
  assert.match(page.getElement('profileLinksWarning').textContent, /sem perda/);
});

test('fechar edição de perfil com rascunho é protegido contra descarte acidental', async () => {
  const page = makePage({ userId: 'someone-else', confirmDiscard: false });
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  page.getElement('profileBioInput').value = 'Rascunho';
  page.getElement('profileEditCancel').handlers.click();
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), false);
  assert.equal(page.getElement('profileBioInput').value, 'Rascunho');
  assert.match(page.getElement('profileError').textContent, /não salvas mantidas/);
});

test('fallback de avatar não expõe email em texto, tooltip ou aria-label', () => {
  const page = makePage({ userId: 'someone-else' });
  const button = page.getElement('userMenu');
  page.api.syncHeaderAvatar({}, { id: 'someone-else', email: 'private@example.invalid' });
  assert.equal(button.title, 'Abrir perfil');
  assert.equal(button.attributes['aria-label'], 'Abrir perfil');
  assert.equal(/private/i.test(button.children[0].textContent), false);
});


test('perfil não renderiza destinos com credenciais na URL', async () => {
  const page = makePage({ externalLinks: [{ label: 'Spoof', url: 'https://trusted.example@evil.example/path' }] });
  await page.api.open('someone-else');
  assert.equal(page.getElement('profileExternalLinks').children.length, 0);
});


test('perfil permite descartar rascunho somente após confirmação e restaura valores', async () => {
  const page = makePage({ userId: 'someone-else', confirmDiscard: true });
  await page.api.open('someone-else');
  page.getElement('profileEditToggle').handlers.click();
  page.getElement('profileBioInput').value = 'Rascunho';
  page.getElement('profileEditCancel').handlers.click();
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), true);
  assert.equal(page.getElement('profileBioInput').value, page.profile.bio);
});


test('perfil mostra links das publicações e não renderiza links bloqueados persistidos', async () => {
  const page = makePage({ posts: [{ id: 'linked', title: 'Faixa', artist: 'Artista', description: '', tab: 'e|--0--', created_at: '2026-01-01T00:00:00Z', external_links: [
    { label: 'Ouvir', url: 'https://music.example/faixa' },
    { label: 'Bloqueado', url: 'https://sub.pornhub.com/' }
  ] }] });
  await page.api.open('someone-else');
  const card = page.getElement('profilePosts').children[0];
  const linkBox = card.children.find(child => child.className === 'profile-post-links');
  assert.ok(linkBox);
  assert.match(linkBox.innerHTML, /music\.example/);
  assert.doesNotMatch(linkBox.innerHTML, /pornhub/i);
  assert.match(page.queryCalls[0].columns, /external_links/);
});

test('posts do perfil recuam para schema legado sem external_links', async () => {
  const page = makePage({ missingPostLinksColumn: true, posts: [{ id: 'legacy-post', title: 'Legado', artist: 'Artista', description: '', tab: 'e|--0--', created_at: '2026-01-01T00:00:00Z' }] });
  await page.api.open('someone-else');
  assert.equal(page.getElement('profilePosts').children.length, 1);
  assert.equal(page.getElement('profilePosts').children[0].children.some(child => child.className === 'profile-post-links'), false);
  assert.match(page.queryCalls[0].columns, /external_links/);
  assert.doesNotMatch(page.queryCalls[1].columns, /external_links/);
});
