const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUsername, isValidUsername, authErrorMessage, createAuthStateListener } = require('../auth-utils.js');

test('username is trimmed and normalized for synthetic email mapping', () => {
  assert.equal(normalizeUsername('  My_User  '), 'my_user');
  assert.equal(isValidUsername('My_User'), true);
});

test('username validation enforces length and allowed characters', () => {
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('abc'), true);
  assert.equal(isValidUsername('x'.repeat(24)), true);
  assert.equal(isValidUsername('x'.repeat(25)), false);
  assert.equal(isValidUsername('carlos.d'), false);
  assert.equal(isValidUsername('ábc'), false);
});

test('invalid credentials stay generic while invalid Supabase API key is actionable', () => {
  assert.equal(authErrorMessage({ code: 'invalid_credentials' }, 'login'), 'Usuário ou senha incorretos.');
  assert.match(authErrorMessage({ message: 'Invalid API key' }, 'login'), /configuração do Supabase/i);
});

test('network failures and signup backend errors are not disguised as bad credentials', () => {
  assert.match(authErrorMessage({ message: 'Failed to fetch' }, 'login'), /conectar ao Supabase/i);
  assert.equal(authErrorMessage({ message: 'Email rate limit exceeded' }, 'signup'), 'Email rate limit exceeded');
});


test('auth-state listener is synchronous and defers every Supabase-dependent action', async () => {
  const jobs = [];
  const calls = [];
  let currentUser = null;
  const listener = createAuthStateListener({
    setUser: user => { currentUser = user; calls.push('setUser'); },
    clearProfile: () => calls.push('clearProfile'),
    updateUI: () => calls.push('updateUI'),
    isCurrentUser: id => (currentUser?.id || null) === id,
    loadProfile: async user => calls.push(`profile:${user.id}`),
    loadPosts: async () => calls.push('posts'),
    defer: callback => jobs.push(callback),
    onError: error => { throw error; }
  });

  const result = listener('SIGNED_IN', { user: { id: 'u-1' } });
  assert.equal(result, undefined, 'callback must not return a Promise');
  assert.deepEqual(calls, ['setUser', 'clearProfile', 'updateUI']);
  assert.equal(jobs.length, 1);
  await jobs[0]();
  assert.deepEqual(calls, ['setUser', 'clearProfile', 'updateUI', 'profile:u-1', 'updateUI', 'posts']);
});

test('deferred profile result is ignored if auth changes before it completes', async () => {
  const jobs = [];
  const calls = [];
  let currentUser = null;
  let finishProfile;
  const listener = createAuthStateListener({
    setUser: user => { currentUser = user; },
    clearProfile: () => {},
    updateUI: () => calls.push('updateUI'),
    isCurrentUser: id => (currentUser?.id || null) === id,
    loadProfile: () => new Promise(resolve => { finishProfile = resolve; }),
    loadPosts: async () => calls.push('posts'),
    defer: callback => jobs.push(callback),
    onError: error => { throw error; }
  });

  listener('SIGNED_IN', { user: { id: 'old' } });
  const pending = jobs[0]();
  listener('SIGNED_IN', { user: { id: 'new' } });
  finishProfile();
  await pending;
  assert.deepEqual(calls, ['updateUI', 'updateUI']);
});

test('sign-out updates synchronously and loads the public feed after the callback', async () => {
  const jobs = [];
  let currentUser = { id: 'u-1' };
  const calls = [];
  const listener = createAuthStateListener({
    setUser: user => { currentUser = user; calls.push('setUser'); },
    clearProfile: () => calls.push('clearProfile'),
    updateUI: () => calls.push('updateUI'),
    isCurrentUser: id => (currentUser?.id || null) === id,
    loadProfile: async () => calls.push('profile'),
    loadPosts: async () => calls.push('posts'),
    defer: callback => jobs.push(callback),
    onError: error => { throw error; }
  });

  assert.equal(listener('SIGNED_OUT', null), undefined);
  assert.deepEqual(calls, ['setUser', 'clearProfile', 'updateUI']);
  assert.equal(jobs.length, 1);
  await jobs[0]();
  assert.deepEqual(calls, ['setUser', 'clearProfile', 'updateUI', 'posts']);
});
