const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const page = require('../profile-page.js');
const profileUtils = require('../profile-utils.js');
const postLinks = require('../post-links.js');
const tabPost = require('../tab-post.js');

const uid = '550e8400-e29b-41d4-a716-446655440000';
const otherUid = '550e8400-e29b-41d4-a716-446655440001';
const supabaseUrl = 'https://tabula.example.supabase.co';

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag; this.children = []; this.textContent = ''; this.attributes = {}; this.className = '';
    this._classes = new Set(); this.classList = {
      add: (...names) => names.forEach(name => this._classes.add(name)),
      remove: (...names) => names.forEach(name => this._classes.delete(name)),
      contains: name => this._classes.has(name),
      toggle: (name, force) => { const enabled = force === undefined ? !this._classes.has(name) : !!force; enabled ? this._classes.add(name) : this._classes.delete(name); return enabled; }
    };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  removeAttribute(name) { delete this.attributes[name]; if (name === 'src') this.src = ''; }
  set innerHTML(value) { this._innerHTML = String(value); }
  get innerHTML() { return this._innerHTML || ''; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
}
function makeDocument() {
  const ids = ['profilePageStatus','profilePageCard','profilePageName','profilePageUsername','profilePageBio','profilePageAvatar','profilePageAvatarFallback','profilePageLinks','profilePageLinksSection','profilePagePosts','profilePagePostsStatus','profilePageLoadMore'];
  const nodes = Object.fromEntries(ids.map(id => [id, new FakeElement()]));
  nodes.profilePageCard.classList.add('hidden'); nodes.profilePageLinksSection.classList.add('hidden'); nodes.profilePageLoadMore.classList.add('hidden');
  return { nodes, title: '', getElementById: id => nodes[id] || null, createElement: tag => new FakeElement(tag) };
}
function makeClient({ profile, posts = [], profileError = null, postsError = null, holdProfile = null } = {}) {
  const calls = [];
  return {
    calls,
    storage: { from: bucket => ({ getPublicUrl: objectPath => ({ data: { publicUrl: `${supabaseUrl}/storage/v1/object/public/${bucket}/${objectPath}` } }) }) },
    from(table) {
      const q = { table, columns: '', filters: [], start: 0, end: 0 };
      const b = {
        select(columns) { q.columns = columns; return this; },
        eq(field, value) { q.filters.push([field, value]); return this; },
        order() { return this; },
        range(start, end) { q.start = start; q.end = end; return this; },
        maybeSingle() { calls.push(q); return holdProfile ? holdProfile(q) : Promise.resolve({ data: profile, error: profileError }); },
        then(resolve, reject) {
          calls.push(q);
          const rows = posts.slice(q.start, q.end + 1);
          const error = typeof postsError === 'function' ? postsError(q) : postsError;
          return Promise.resolve({ data: error ? null : rows, error }).then(resolve, reject);
        }
      };
      return b;
    }
  };
}
function makeController(options = {}) {
  const doc = makeDocument();
  const client = options.client || makeClient(options);
  const controller = page.createController({
    client, document: doc, profileUtils, tabPost, postLinks,
    supabaseUrl,
    storageUrl: path => client.storage.from('tabulabase-avatars').getPublicUrl(path).data.publicUrl
  });
  return { doc, client, controller };
}

test('página pública consulta só colunas do schema público; não solicita nem mostra email', async () => {
  const client = makeClient({ profile: { id: uid, username: 'music_user', display_name: 'Música', bio: null, avatar_path: null, external_links: null } });
  const { controller, doc } = makeController({ client });
  await controller.load(uid);
  assert.equal(client.calls[0].table, 'profiles');
  assert.equal(client.calls[0].columns, 'id,username,display_name,bio,avatar_path,external_links');
  assert.equal(client.calls[1].table, 'posts');
  assert.equal(client.calls[1].columns, 'id,user_id,title,artist,description,tab,external_links,created_at');
  assert.equal(/email/i.test(client.calls.map(call => call.columns).join(',')), false);
  assert.equal(doc.nodes.profilePageUsername.textContent, '@music_user');
  assert.equal(doc.nodes.profilePageBio.textContent, '');
  assert.equal(doc.nodes.profilePageCard.classList.contains('hidden'), false);
});

test('renderiza avatar somente pelo caminho dono/UUID WEBP e fallback em falha de imagem', async () => {
  const data = { id: uid, username: 'musica', display_name: 'M', avatar_path: `${uid}/550e8400-e29b-41d4-a716-446655440002.webp`, bio: '', external_links: [] };
  const { controller, doc } = makeController({ profile: data });
  await controller.load(uid);
  assert.match(doc.nodes.profilePageAvatar.src, /^https:\/\/tabula\.example\.supabase\.co\/storage\/v1\/object\/public\/tabulabase-avatars\//);
  assert.equal(doc.nodes.profilePageAvatarFallback.classList.contains('hidden'), true);
  doc.nodes.profilePageAvatar.onerror();
  assert.equal(doc.nodes.profilePageAvatar.classList.contains('hidden'), true);
  assert.equal(doc.nodes.profilePageAvatarFallback.textContent, 'M');

  const unsafe = makeController({ profile: { ...data, avatar_path: `${otherUid}/550e8400-e29b-41d4-a716-446655440002.webp` } });
  await unsafe.controller.load(uid);
  assert.equal(unsafe.doc.nodes.profilePageAvatar.src, '');
  assert.equal(unsafe.doc.nodes.profilePageAvatarFallback.classList.contains('hidden'), false);
});

test('bio, nome e links perigosos herdados são exibidos sem HTML e sem perder links seguros', async () => {
  const profile = {
    id: uid, username: 'user', display_name: '<img src=x onerror=alert(1)>',
    bio: '<script>alert(1)</script>\nOlá', avatar_path: null,
    external_links: [
      { label: '<svg onload=alert(1)>', url: 'https://music.example/artist' },
      { label: 'bloqueado antigo', url: 'https://sub.pornhub.com/old' },
      { label: 'javascript', url: 'javascript:alert(1)' }
    ]
  };
  const { controller, doc } = makeController({ profile });
  await controller.load(uid);
  assert.equal(doc.nodes.profilePageName.textContent, profile.display_name);
  assert.equal(doc.nodes.profilePageName.innerHTML, '');
  assert.equal(doc.nodes.profilePageBio.textContent, '<script>alert(1)</script>\nOlá');
  assert.equal(doc.nodes.profilePageLinks.children.length, 1);
  assert.equal(doc.nodes.profilePageLinks.children[0].textContent, '<svg onload=alert(1)>');
  assert.equal(doc.nodes.profilePageLinks.children[0].href, 'https://music.example/artist');
  assert.equal(doc.nodes.profilePageLinks.children[0].rel, 'noopener noreferrer');
});

test('posts públicos usam renderizador de tablatura e links atual; conteúdo textual permanece texto', async () => {
  const rawTab = 'e|--<script>alert(1)</script>--|';
  const { controller, doc } = makeController({
    profile: { id: uid, username: 'pessoa', display_name: 'Pessoa', bio: '', external_links: [] },
    posts: [{ id: otherUid, user_id: uid, title: '<img src=x onerror=1>', artist: 'Artista', description: '<script>', tab: rawTab, external_links: [
      { label: 'Seguro', url: 'https://music.example/song' }, { label: 'Bloqueado', url: 'https://pornhub.com/x' }
    ], created_at: '2026-01-02T12:00:00Z' }]
  });
  await controller.load(uid);
  const article = doc.nodes.profilePagePosts.children[0];
  assert.equal(article.children[0].textContent, '<img src=x onerror=1>');
  assert.equal(article.children[0].innerHTML, '');
  assert.equal(article.children[2].textContent, '<script>');
  const postLinksNode = article.children.find(node => node.className === 'profile-post-links');
  assert.match(postLinksNode.innerHTML, /music\.example/);
  assert.doesNotMatch(postLinksNode.innerHTML, /pornhub/);
  assert.equal(article.children.some(node => node.className === 'profile-post-tab' && node.textContent.includes('<script>')), true);
});

test('publicações sem dados mostram estado vazio, erro de rede é visível e sem posts privados', async () => {
  const empty = makeController({ profile: { id: uid, username: 'sem_posts', display_name: '', bio: null, external_links: null }, posts: [] });
  await empty.controller.load(uid);
  assert.equal(empty.doc.nodes.profilePagePostsStatus.textContent, 'Ainda não há publicações por aqui.');
  const failed = makeController({ profile: { id: uid, username: 'pessoa' }, postsError: new Error('network') });
  await failed.controller.load(uid);
  assert.equal(failed.doc.nodes.profilePagePostsStatus.textContent, 'Não foi possível carregar as publicações. Tente novamente.');
  const unavailable = makeController({ profileError: new Error('network') });
  await unavailable.controller.load(uid);
  assert.match(unavailable.doc.nodes.profilePageStatus.textContent, /Não foi possível carregar/);
  assert.equal(unavailable.doc.nodes.profilePageCard.classList.contains('hidden'), true);
});

test('erro em carregar mais mantém botão para retry e nova requisição conclui paginação', async () => {
  let failedOnce = false;
  const rows = Array.from({ length: 21 }, (_, index) => ({
    id: `550e8400-e29b-41d4-a716-${String(index).padStart(12, '0')}`,
    user_id: uid, title: `Post ${index}`, tab: '', created_at: '2026-01-02T12:00:00Z'
  }));
  const { controller, doc } = makeController({
    profile: { id: uid, username: 'pessoa' }, posts: rows,
    postsError: query => query.start === 20 && !failedOnce ? (failedOnce = true, new Error('network')) : null
  });
  await controller.load(uid);
  assert.equal(doc.nodes.profilePagePosts.children.length, 20);
  assert.equal(doc.nodes.profilePageLoadMore.classList.contains('hidden'), false);
  await controller.loadMore();
  assert.match(doc.nodes.profilePagePostsStatus.textContent, /Tente novamente/);
  assert.equal(doc.nodes.profilePageLoadMore.classList.contains('hidden'), false);
  await controller.loadMore();
  assert.equal(doc.nodes.profilePagePosts.children.length, 21);
  assert.equal(doc.nodes.profilePageLoadMore.classList.contains('hidden'), true);
});

test('requisição antiga de outro perfil não substitui perfil atual', async () => {
  let resolveFirst;
  const client = makeClient({ holdProfile: query => query.filters[0][1] === uid
    ? new Promise(resolve => { resolveFirst = () => resolve({ data: { id: uid, username: 'antigo', display_name: 'Antigo' }, error: null }); })
    : Promise.resolve({ data: { id: otherUid, username: 'atual', display_name: 'Atual' }, error: null }) });
  const { controller, doc } = makeController({ client });
  const first = controller.load(uid);
  await new Promise(resolve => setImmediate(resolve));
  await controller.load(otherUid);
  resolveFirst(); await first;
  assert.equal(doc.nodes.profilePageName.textContent, 'Atual');
});

test('página, campos e políticas de leitura correspondem ao schema/migrações existentes', () => {
  const base = fs.readFileSync(path.join(__dirname, '../supabase-schema.sql'), 'utf8');
  const profileMigration = fs.readFileSync(path.join(__dirname, '../supabase-profile-migration.sql'), 'utf8');
  const linksMigration = fs.readFileSync(path.join(__dirname, '../supabase-external-links-migration.sql'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../profile.html'), 'utf8');
  const code = fs.readFileSync(path.join(__dirname, '../profile-page.js'), 'utf8');
  assert.match(base, /create table if not exists public\.profiles \([\s\S]*?id uuid[\s\S]*?username text[\s\S]*?display_name text/);
  assert.match(base, /create table if not exists public\.posts \([\s\S]*?user_id uuid[\s\S]*?title text[\s\S]*?artist text[\s\S]*?description text[\s\S]*?tab text[\s\S]*?created_at timestamptz/);
  assert.match(base, /create policy "Perfis visíveis" on public\.profiles for select using \(true\)/);
  assert.match(base, /create policy "Tablaturas públicas" on public\.posts for select using \(true\)/);
  assert.match(profileMigration, /alter table public\.profiles add column if not exists bio text/);
  assert.match(profileMigration, /alter table public\.profiles add column if not exists avatar_path text/);
  assert.match(linksMigration, /alter table public\.posts add column if not exists external_links jsonb not null default '\[\]'/);
  assert.match(linksMigration, /alter table public\.profiles add column if not exists external_links jsonb not null default '\[\]'/);
  assert.match(html, /profile-utils\.js[\s\S]*tab-post\.js[\s\S]*post-links\.js[\s\S]*profile-page\.js/);
  assert.match(code, /select\('id,username,display_name,bio,avatar_path,external_links'\)/);
  assert.match(code, /select\('id,user_id,title,artist,description,tab,external_links,created_at'\)/);
  assert.doesNotMatch(code, /select\([^)]*email/i);
});
