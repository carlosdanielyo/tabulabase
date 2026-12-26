const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const search = require('../user-search.js');

const id1 = '550e8400-e29b-41d4-a716-446655440000';
const id2 = '550e8400-e29b-41d4-a716-446655440001';

function fakeClient(resolveQuery) {
  const calls = [];
  return {
    calls,
    from(table) {
      const q = { table, columns: null, field: null, pattern: null, max: null };
      const builder = {
        select(columns) { q.columns = columns; return this; },
        ilike(field, pattern) { q.field = field; q.pattern = pattern; return this; },
        limit(value) { q.max = value; return this; },
        then(resolve, reject) { calls.push(q); return Promise.resolve(resolveQuery(q)).then(resolve, reject); }
      };
      return builder;
    }
  };
}

class Element {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.attributes = {}; this.className = ''; this.textContent = ''; this.href = ''; this.classList = { values: new Set(), toggle: (name, on) => on ? this.classList.values.add(name) : this.classList.values.delete(name), contains: name => this.classList.values.has(name) }; }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
}
const fakeDocument = { createElement(tag) { return new Element(tag); } };

test('queries public profiles by username/display name, deduplicates and selects only public fields', async () => {
  const client = fakeClient(q => ({ error: null, data: q.field === 'username'
    ? [{ id: id1, username: 'carlos', display_name: '<Carlos>' }, { id: 'not-a-uuid', username: 'bad', display_name: '' }]
    : [{ id: id1, username: 'carlos', display_name: '<Carlos>' }, { id: id2, username: 'carlinhos', display_name: 'Carlos Jr' }] }));
  const users = await search.searchProfiles(client, '  @Car ');
  assert.deepEqual(users, [
    { id: id1, username: 'carlos', display_name: '<Carlos>' },
    { id: id2, username: 'carlinhos', display_name: 'Carlos Jr' }
  ]);
  assert.equal(client.calls.length, 2);
  for (const q of client.calls) {
    assert.equal(q.table, 'profiles');
    assert.equal(q.columns, 'id,username,display_name');
    assert.equal(q.pattern, '%Car%');
    assert.equal(q.max, search.RESULT_LIMIT);
  }
});

test('normaliza busca curta e escapa curingas e barra reversa de LIKE', async () => {
  assert.equal(search.sanitizeQuery('  @@ab\n'), 'ab');
  assert.equal(search.isSearchable(' @a '), false);
  assert.equal(search.ilikePattern('a%_*\\'), '%a\\%\\_\\*\\\\%');
  const client = fakeClient(() => ({ data: [], error: null }));
  assert.deepEqual(await search.searchProfiles(client, ' % '), []);
  assert.equal(client.calls.length, 0);
});

test('falha em qualquer coluna de busca vira erro reportável', async () => {
  const client = fakeClient(q => ({ data: null, error: q.field === 'display_name' ? { message: 'network failure' } : null }));
  await assert.rejects(search.searchProfiles(client, 'abc'), error => error.message === 'network failure');
});

test('estado de requisição antiga não substitui os resultados de uma busca mais nova', async () => {
  const resolveOld = [];
  const client = fakeClient(q => {
    if (q.pattern === '%old%') return new Promise(resolve => { resolveOld.push(() => resolve({ data: [{ id: id1, username: 'olduser', display_name: 'Old' }], error: null })); });
    return { data: [{ id: id2, username: 'newuser', display_name: 'New' }], error: null };
  });
  const states = [];
  const controller = search.createController({ client, onState: state => states.push(state) });
  const oldRequest = controller.search('old');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(resolveOld.length, 2);
  const newRequest = controller.search('new');
  await newRequest;
  resolveOld.forEach(resolve => resolve()); await oldRequest;
  assert.deepEqual(states.filter(state => ['results', 'empty', 'error'].includes(state.status)).map(state => state.users.map(user => user.username)), [['newuser']]);
});

test('limpar busca invalida requisições pendentes e mostra status vazio', async () => {
  const resolvers = [];
  const client = fakeClient(() => new Promise(done => { resolvers.push(() => done({ data: [{ id: id1, username: 'later', display_name: '' }], error: null })); }));
  const states = [];
  const controller = search.createController({ client, onState: state => states.push(state) });
  const pending = controller.search('late');
  await new Promise(done => setImmediate(done));
  assert.equal(resolvers.length, 2);
  controller.cancel(); resolvers.forEach(resolve => resolve()); await pending;
  assert.equal(states.at(-1).status, 'idle');
  assert.equal(states.some(state => state.status === 'results'), false);
});

test('renderer usa textContent e aponta para profile.html?id com ID codificado', () => {
  const container = new Element();
  search.renderResults(container, { status: 'results', users: [{ id: id1, username: 'carlos', display_name: '<img src=x onerror=alert(1)>' }] }, fakeDocument);
  assert.equal(container.classList.contains('hidden'), false);
  const link = container.children[1];
  assert.equal(link.href, `profile.html?id=${encodeURIComponent(id1)}`);
  assert.equal(link.children[0].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(link.children[0].innerHTML, undefined);
});

test('página de perfil consulta somente colunas públicas garantidas e tem a rota ligada à busca', () => {
  const schema = fs.readFileSync(path.join(__dirname, '../supabase-schema.sql'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const profilePage = fs.readFileSync(path.join(__dirname, '../profile-page.js'), 'utf8');
  assert.ok(schema.includes('create table if not exists public.profiles'));
  assert.ok(schema.includes('username text') && schema.includes('display_name text'));
  assert.ok(schema.includes('create policy "Perfis visíveis" on public.profiles for select using (true)'));
  assert.ok(html.includes('user-search.js') && html.includes('id="userSearchResults"'));
  assert.ok(profilePage.includes("select('id,username,display_name,bio,avatar_path,external_links')"));
  assert.ok(profilePage.includes("select('id,user_id,title,artist,description,tab,external_links,created_at')"));
  assert.equal(profilePage.toLowerCase().includes('email'), false);
});
