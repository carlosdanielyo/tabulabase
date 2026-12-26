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


function createListenerHarness(options = {}) {
  const jobs = [];
  const calls = [];
  const errors = [];
  let currentUser = options.currentUser || null;
  const listener = createAuthStateListener({
    setUser: user => { currentUser = user; calls.push(`setUser:${user?.id || 'anonymous'}`); },
    clearProfile: () => calls.push('clearProfile'),
    updateUI: () => calls.push('updateUI'),
    isCurrentUser: id => (currentUser?.id || null) === id,
    loadProfile: async user => {
      calls.push(`profile:${user.id}`);
      if (options.loadProfile) return options.loadProfile(user);
    },
    loadPosts: async () => {
      calls.push(`posts:${currentUser?.id || 'anonymous'}`);
      if (options.loadPosts) return options.loadPosts(currentUser);
    },
    defer: callback => jobs.push(callback),
    onError: error => { errors.push(error); options.onError?.(error); }
  });
  return {
    calls, errors, jobs,
    fire: (event, user = null) => listener(event, user ? { user } : null),
    runNext: async () => { const job = jobs.shift(); return job?.(); },
    get currentUser() { return currentUser; }
  };
}

const user = id => ({ id, email: `${id}@example.invalid` });

test('auth callback is synchronous, and first sign-in defers profile/feed work', async () => {
  const page = createListenerHarness();
  assert.equal(page.fire('SIGNED_IN', user('u-1')), undefined, 'callback must not return a Promise');
  assert.deepEqual(page.calls, ['setUser:u-1', 'clearProfile', 'updateUI']);
  assert.equal(page.jobs.length, 1);
  await page.runNext();
  assert.deepEqual(page.calls, ['setUser:u-1', 'clearProfile', 'updateUI', 'profile:u-1', 'updateUI', 'posts:u-1']);
});

test('repeated TOKEN_REFRESHED and same-user SIGNED_IN do not render or fetch', async () => {
  const page = createListenerHarness();
  page.fire('INITIAL_SESSION', user('u-1'));
  await page.runNext();
  const callsBefore = [...page.calls];
  const jobsBefore = page.jobs.length;
  for (let i = 0; i < 4; i++) page.fire('TOKEN_REFRESHED', user('u-1'));
  page.fire('SIGNED_IN', user('u-1'));
  page.fire('SIGNED_IN', user('u-1'));
  assert.deepEqual(page.calls, callsBefore);
  assert.equal(page.jobs.length, jobsBefore);
});

test('INITIAL_SESSION hydrates a saved session once and does not duplicate prior sign-in work', async () => {
  const savedSession = createListenerHarness();
  savedSession.fire('INITIAL_SESSION', user('saved-user'));
  await savedSession.runNext();
  const completed = [...savedSession.calls];
  savedSession.fire('INITIAL_SESSION', user('saved-user'));
  assert.deepEqual(savedSession.calls, completed);
  assert.equal(savedSession.jobs.length, 0);

  const signInFirst = createListenerHarness();
  signInFirst.fire('SIGNED_IN', user('new-user'));
  signInFirst.fire('INITIAL_SESSION', user('new-user'));
  assert.equal(signInFirst.jobs.length, 1, 'initial callback must not queue a second hydration');
  await signInFirst.runNext();
  assert.equal(signInFirst.calls.filter(call => call === 'posts:new-user').length, 1);
});

test('initial anonymous session loads public feed once; repeated anonymous logout is a no-op', async () => {
  const page = createListenerHarness();
  page.fire('INITIAL_SESSION');
  assert.deepEqual(page.calls, ['setUser:anonymous', 'clearProfile', 'updateUI']);
  await page.runNext();
  assert.equal(page.calls.filter(call => call === 'posts:anonymous').length, 1);
  const completed = [...page.calls];
  page.fire('SIGNED_OUT');
  assert.deepEqual(page.calls, completed);
  assert.equal(page.jobs.length, 0);
});

test('switching to a new login identity refreshes profile and feed exactly once', async () => {
  const page = createListenerHarness();
  page.fire('INITIAL_SESSION', user('old-user'));
  await page.runNext();
  page.fire('SIGNED_IN', user('new-user'));
  assert.equal(page.currentUser.id, 'new-user');
  await page.runNext();
  assert.equal(page.calls.filter(call => call === 'profile:new-user').length, 1);
  assert.equal(page.calls.filter(call => call === 'posts:new-user').length, 1);
  assert.equal(page.calls.filter(call => call === 'profile:old-user').length, 1);
  assert.equal(page.calls.filter(call => call === 'posts:old-user').length, 1);
});

test('logout clears identity synchronously and loads public feed only after callback', async () => {
  const page = createListenerHarness();
  page.fire('SIGNED_IN', user('u-1'));
  await page.runNext();
  page.calls.length = 0;
  page.fire('SIGNED_OUT');
  assert.equal(page.currentUser, null);
  assert.deepEqual(page.calls, ['setUser:anonymous', 'clearProfile', 'updateUI']);
  await page.runNext();
  assert.deepEqual(page.calls, ['setUser:anonymous', 'clearProfile', 'updateUI', 'posts:anonymous']);
});

test('delayed old-profile result is discarded after account changes', async () => {
  let finishOldProfile;
  const page = createListenerHarness({
    loadProfile: activeUser => activeUser.id === 'old-user'
      ? new Promise(resolve => { finishOldProfile = resolve; })
      : Promise.resolve()
  });
  page.fire('SIGNED_IN', user('old-user'));
  const oldJob = page.runNext();
  page.fire('SIGNED_IN', user('new-user'));
  finishOldProfile();
  await oldJob;
  assert.equal(page.calls.includes('posts:old-user'), false);
  await page.runNext();
  assert.equal(page.calls.includes('posts:new-user'), true);
  assert.equal(page.errors.length, 0);
});

test('delayed old-profile failure after logout is ignored; current profile failures are reported', async () => {
  let rejectOldProfile;
  const page = createListenerHarness({
    loadProfile: activeUser => activeUser.id === 'old-user'
      ? new Promise((_, reject) => { rejectOldProfile = reject; })
      : Promise.reject(new Error('profile unavailable'))
  });
  page.fire('SIGNED_IN', user('old-user'));
  const staleJob = page.runNext();
  page.fire('SIGNED_OUT');
  rejectOldProfile(new Error('stale network failure'));
  await staleJob;
  assert.equal(page.errors.length, 0);
  await page.runNext();
  page.fire('SIGNED_IN', user('current-user'));
  await page.runNext();
  assert.equal(page.errors.length, 1);
  assert.match(page.errors[0].message, /profile unavailable/);
});

test('a rejected public-feed load is reported without escaping the deferred callback', async () => {
  const page = createListenerHarness({ loadPosts: () => Promise.reject(new Error('feed offline')) });
  page.fire('INITIAL_SESSION');
  await page.runNext();
  assert.equal(page.errors.length, 1);
  assert.match(page.errors[0].message, /feed offline/);
});

test('USER_UPDATED reloads same-user profile/feed without changing the auth identity', async () => {
  const page = createListenerHarness();
  page.fire('INITIAL_SESSION', user('u-1'));
  await page.runNext();
  const before = page.calls.filter(call => call === 'posts:u-1').length;
  page.fire('USER_UPDATED', user('u-1'));
  await page.runNext();
  assert.equal(page.currentUser.id, 'u-1');
  assert.equal(page.calls.filter(call => call === 'posts:u-1').length, before + 1);
});
