const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const utils = require('../profile-utils.js');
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
}
function makePage({ userId = 'viewer', uploadError = null } = {}) {
  const elements = new Map();
  const getElement = id => { if (!elements.has(id)) elements.set(id, new FakeElement(id)); return elements.get(id); };
  const queryCalls = [], updates = [], removedPaths = [], uploads = [];
  const profile = { id: 'someone-else', username: 'safe_name', display_name: '<b>Not HTML</b>', bio: 'Hello <script>bad</script>', avatar_path: null };
  const db = {
    from(table) {
      const query = { table, filters: [], select() { return this; }, eq(column, value) { this.filters.push([column, value]); return this; }, order() { return this; }, update(changes) { this.changes = changes; return this; }, maybeSingle: async () => { if (this.changes) { updates.push(this.changes); Object.assign(profile, this.changes); return { data: { id: profile.id }, error: null }; } return { data: profile, error: null }; },
        range: async (start, end) => {
          queryCalls.push({ table, filters: [...query.filters], start, end });
          const n = start === 0 ? 20 : 1;
          return { data: Array.from({ length: n }, (_, i) => ({ id: `post-${start+i}`, title: `Song ${start+i}`, artist: 'Artist', description: '', tab: 'e|--0--', created_at: '2026-01-01T00:00:00Z' })), error: null };
        }
      };
      return query;
    }, storage: { from() { return { getPublicUrl: path => ({ data: { publicUrl: `https://storage.invalid/${path}` } }), upload: async (path, blob) => { uploads.push({ path, blob }); return { error: uploadError }; }, remove: async paths => { removedPaths.push(...paths); return { error: null }; } }; } }
  };
  const document = { getElementById: getElement, querySelectorAll: () => [], addEventListener() {}, createElement: tag => tag === 'canvas' ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: cb => cb(new Blob(['webp bytes'], { type: 'image/webp' })) } : new FakeElement() };
  const window = { TabulaProfileUtils: utils, crypto: { randomUUID: () => '550e8400-e29b-41d4-a716-446655440000' } };
  vm.runInNewContext(script, { window, document, URL, console, Intl, Date, Blob, createImageBitmap: async () => ({ width: 100, height: 90, close() {} }) });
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
  assert.equal(page.getElement('profileEdit').classList.contains('hidden'), false);
  assert.equal(page.getElement('profileSignOut').classList.contains('hidden'), false);
});


test('falha no upload preserva avatar anterior e não grava metadados do arquivo', async () => {
  const page = makePage({ userId: 'someone-else', uploadError: new Error('upload offline') });
  page.profile.avatar_path = 'someone-else/550e8400-e29b-41d4-a716-446655440000.webp';
  await page.api.open('someone-else');
  page.getElement('profileAvatarFile').files = [{ type: 'image/jpeg', size: 120, name: 'private-photo.jpg' }];
  await page.getElement('profileSave').handlers.click();
  assert.equal(page.profile.avatar_path, 'someone-else/550e8400-e29b-41d4-a716-446655440000.webp');
  assert.equal(page.updates.length, 0);
  assert.equal(page.uploads[0].path, 'someone-else/550e8400-e29b-41d4-a716-446655440000.webp');
  assert.equal(Object.hasOwn(page.updates[0] || {}, 'name'), false);
  assert.match(page.getElement('profileError').textContent, /upload offline/);
});
