const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createController } = require('../publication-hero.js');

function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    from(table) {
      assert.equal(table, 'posts');
      const call = { table, filters: {}, columns: null, limit: null };
      calls.push(call);
      const query = {
        select(columns) { call.columns = columns; return this; },
        eq(column, value) { call.filters[column] = value; return this; },
        limit(value) { call.limit = value; return Promise.resolve(responses.shift()); }
      };
      return query;
    }
  };
}

test('public visitor and confirmed zero-post author keep hero visible', async () => {
  const client = fakeClient([{ data: [], error: null }]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  assert.deepEqual(await controller.refresh(null), { visible: true, status: 'anonymous' });
  assert.deepEqual(await controller.refresh({ id: 'writer-a' }), { visible: true, status: 'empty' });
  assert.deepEqual(client.calls, [{ table: 'posts', filters: { user_id: 'writer-a' }, columns: 'id', limit: 1 }]);
  assert.equal(states.at(-1).visible, true);
});

test('any owned post hides hero independent of feed contents', async () => {
  const client = fakeClient([{ data: [{ id: 'old-post-not-in-feed' }], error: null }]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  assert.deepEqual(await controller.refresh({ id: 'writer-a' }), { visible: false, status: 'has-posts' });
  assert.equal(states.at(-1).visible, false);
  assert.equal(client.calls[0].filters.user_id, 'writer-a');
  assert.equal(client.calls[0].limit, 1);
});

test('new and deleted posts are reflected by a fresh current-existence query', async () => {
  const client = fakeClient([
    { data: [], error: null },
    { data: [{ id: 'new-post' }], error: null },
    { data: [], error: null }
  ]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  await controller.refresh({ id: 'writer-a' });
  assert.equal(states.at(-1).visible, true);
  await controller.refresh({ id: 'writer-a' });
  assert.equal(states.at(-1).visible, false);
  await controller.refresh({ id: 'writer-a' });
  assert.equal(states.at(-1).visible, true);
  assert.equal(client.calls.length, 3);
});

test('same-account refresh keeps confirmed hidden state while request is pending (no flash)', async () => {
  let resolvePending;
  const client = fakeClient([
    { data: [{ id: 'existing' }], error: null },
    new Promise(resolve => { resolvePending = resolve })
  ]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  await controller.refresh({ id: 'writer-a' });
  const during = controller.refresh({ id: 'writer-a' });
  assert.equal(states.at(-1).status, 'checking');
  assert.equal(states.at(-1).visible, false, 'hero stays hidden during recheck');
  resolvePending({ data: [{ id: 'still-existing' }], error: null });
  await during;
  assert.equal(states.at(-1).visible, false);
});

test('same-account query failure preserves the last confirmed visibility', async () => {
  const client = fakeClient([
    { data: [{ id: 'existing' }], error: null },
    { data: null, error: new Error('offline') },
    { data: [], error: null },
    { data: null, error: new Error('offline again') }
  ]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  await controller.refresh({ id: 'writer-a' });
  assert.equal((await controller.refresh({ id: 'writer-a' })).status, 'error');
  assert.equal(states.at(-1).visible, false, 'failure must not re-show confirmed hidden hero');
  await controller.refresh({ id: 'writer-a' });
  assert.equal(states.at(-1).visible, true);
  assert.equal((await controller.refresh({ id: 'writer-a' })).status, 'error');
  assert.equal(states.at(-1).visible, true, 'failure preserves confirmed visible hero');
});

test('a different account starts visible and never inherits the prior account state', async () => {
  let resolveNewAccount;
  const client = fakeClient([
    { data: [{ id: 'old-users-post' }], error: null },
    new Promise(resolve => { resolveNewAccount = resolve })
  ]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  await controller.refresh({ id: 'old-user' });
  const next = controller.refresh({ id: 'new-user' });
  assert.equal(states.at(-1).userId, 'new-user');
  assert.equal(states.at(-1).visible, true, 'new account defaults to visible while checking');
  resolveNewAccount({ data: [{ id: 'new-users-post' }], error: null });
  await next;
  assert.equal(states.at(-1).visible, false);
});

test('query errors and rejected requests fail open without hiding the hero', async () => {
  const client = fakeClient([
    { data: null, error: new Error('offline') },
    Promise.reject(new Error('network failure'))
  ]);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  assert.equal((await controller.refresh({ id: 'writer-a' })).status, 'error');
  assert.equal(states.at(-1).visible, true);
  assert.equal((await controller.refresh({ id: 'writer-a' })).status, 'error');
  assert.equal(states.at(-1).visible, true);
});

test('stale account response cannot hide the hero for the current session', async () => {
  let resolveFirst;
  const responses = [new Promise(resolve => { resolveFirst = resolve }), { data: [], error: null }];
  const client = fakeClient(responses);
  const states = [];
  const controller = createController({ client, onChange: state => states.push(state) });
  const oldRequest = controller.refresh({ id: 'old-user' });
  const currentRequest = controller.refresh(null);
  resolveFirst({ data: [{ id: 'old-post' }], error: null });
  await Promise.all([oldRequest, currentRequest]);
  assert.equal(states.at(-1).status, 'anonymous');
  assert.equal(states.at(-1).visible, true);
});

test('page has one header publication entry point, directly before the profile', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf('</header>'));
  assert.match(header, /id="publishTop"[^>]*>＋ Publicar<\/button>\s*<button[^>]*id="userMenu"/);
  assert.doesNotMatch(html, /id="publishHero"|id="emptyPublish"/);
  assert.match(html, /<section class="hero" id="communityHero">/);
});
