import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shareKinds, addComment, countedBody, put, reportEntry, communityProfile, communityService, entryComments, follow, mySubmissions, notifications, readNotifications, unreadNotifications, people, publicProfile, readPublicProfile, readPublicProfiles, removeComment, saveCommunityProfile, sendViews, setLike, shareJob, shareAgain, shareable, slugOf, socialChanged, socialCounts, socialMine, startShare, shareables, keepTutorialPicture, keepTutorialMedia, startTutorialShare, tutorialMediaFile, tutorialPictureFile, pictureOf, startCodeShare, myWorks, setAvatar, removeAvatar } from './community-share.mjs';
import { personsSay } from './server.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A library with a short video, a picture, a sound and a few things the Community does not take; an account signed in or not. */
function fixture(t, { signedIn = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-share-'));
  const vars = ['OPENFILM_HOME', 'OPENFILM_SAVED', 'OPENFILM_API_URL', 'OPENFILM_API_KEY'];
  const before = new Map(vars.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of before) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.OPENFILM_HOME = join(dir, 'home');
  process.env.OPENFILM_SAVED = join(dir, 'Saved');
  process.env.OPENFILM_API_URL = 'https://service.test';
  if (signedIn) process.env.OPENFILM_API_KEY = 'ofk_test_key'; else delete process.env.OPENFILM_API_KEY;
  const lib = process.env.OPENFILM_SAVED;
  mkdirSync(join(lib, 'Rain', 'A clip'), { recursive: true });
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-pix_fmt', 'yuv420p', join(lib, 'Rain', 'Rain Window.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=300x200', '-frames:v', '1', join(lib, 'Rain', '水洼.png'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', join(lib, 'Rain', 'drip.wav'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=62', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', join(lib, 'Rain', 'long.mp4'));
  writeFileSync(join(lib, 'Rain', 'notes.txt'), 'not media');
  writeFileSync(join(lib, 'Rain', 'A clip', 'saved.json'), '{}');
  return { lib };
}

/** OpenFilm's service as this module meets it: answers by `METHOD path`, keeping every call and every uploaded body. */
function service(answers) {
  const calls = [];
  const puts = new Map();
  const get = async (url, init = {}) => {
    const at = String(url);
    if (at.startsWith('https://storage.test/')) {
      puts.set(at, { bytes: Buffer.from(await new Response(init.body).arrayBuffer()), headers: init.headers });
      return new Response(null, { status: 200 });
    }
    const what = `${init.method ?? 'GET'} ${at.replace('https://service.test', '')}`;
    calls.push({ what, authorization: init.headers?.authorization ?? null, body: init.body ? JSON.parse(init.body) : undefined });
    const answer = typeof answers[what] === 'function' ? answers[what](calls.at(-1)) : answers[what];
    if (!answer) return Response.json({ error: 'invalid_request', message: 'not here' }, { status: 404 });
    return answer instanceof Response ? answer : Response.json(answer);
  };
  return { calls, puts, get };
}

const done = async (id) => {
  for (let i = 0; i < 400; i += 1) {
    const job = shareJob(id);
    if (job?.state === 'done' || job?.state === 'failed') return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('the share never ended');
};

test('a name from a file\'s: its Latin letters and digits as a slug, none when it has none', () => {
  assert.equal(slugOf('Rain Window (take 2)'), 'rain-window-take-2');
  assert.equal(slugOf('Café_Été'), 'cafe-ete');
  assert.equal(slugOf('水洼'), '');
  assert.equal(slugOf('a'.repeat(60)).length, 40);
});

test('a library file as it would be shared, or why the Community would not take it', async (t) => {
  const { lib } = fixture(t);
  const video = await shareable(lib, 'saved/Rain/Rain Window.mp4');
  const { size: bytes, mtimeMs } = statSync(join(lib, 'Rain', 'Rain Window.mp4'));
  assert.deepEqual(video, { path: 'saved/Rain/Rain Window.mp4', media: 'video', ext: 'mp4', bytes, mtimeMs, durationMs: 2000, name: 'rain-window', title: 'Rain Window' });
  const picture = await shareable(lib, 'saved/Rain/水洼.png');
  assert.deepEqual([picture.media, picture.durationMs, picture.name, picture.title, picture.problem], ['image', 0, '', '水洼', undefined]);
  assert.deepEqual([(await shareable(lib, 'saved/Rain/drip.wav')).media, (await shareable(lib, 'saved/Rain/drip.wav')).durationMs], ['audio', 1000]);
  assert.equal((await shareable(lib, 'saved/Rain/long.mp4')).problem, 'too-long');
  assert.equal((await shareable(lib, 'saved/Rain/notes.txt')).problem, 'not-media');
  copyFileSync(join(lib, 'Rain', 'drip.wav'), join(lib, 'Rain', 'renamed.png'));
  copyFileSync(join(lib, 'Rain', '水洼.png'), join(lib, 'Rain', 'renamed.jpg'));
  assert.equal((await shareable(lib, 'saved/Rain/renamed.png')).problem, 'format');
  assert.equal((await shareable(lib, 'saved/Rain/renamed.jpg')).problem, 'format');
  /* a saved clip is a folder with what it loads: not a plain file */
  assert.equal((await shareable(lib, 'saved/Rain/A clip')).problem, 'not-media');
  assert.equal((await shareable(lib, 'saved/Rain/gone.mp4')).problem, 'not-media');
  await assert.rejects(shareable(lib, 'saved/../outside.mp4'));
});

test('the person\'s page in the Community: none when signed out; a name is taken with the account\'s key; a refusal keeps its code', async (t) => {
  fixture(t, { signedIn: false });
  assert.deepEqual(await communityProfile({ fetch: async () => { throw new Error('not asked when signed out'); } }), { signedIn: false, profile: null });
  await assert.rejects(saveCommunityProfile({ name: 'mika' }), (e) => e.status === 409 && e.extra.code === 'sign-in');
  process.env.OPENFILM_API_KEY = 'ofk_test_key';
  const profile = { name: 'mika', displayName: 'Mika', bio: '', avatar: null, since: '2026-11-21T12:00:00.000Z' };
  const cloud = service({
    'GET /v1/community/profile': { profile: null, suggested: 'mika_films' },
    'PUT /v1/community/profile': (call) => (call.body.name === 'taken' ? Response.json({ error: 'name_taken', message: 'That name is taken. Pick another.' }, { status: 409 }) : { profile }),
  });
  /* the account's UID comes before any name */
  assert.deepEqual(await communityProfile({ fetch: cloud.get }), { signedIn: true, profile: null, suggested: 'mika_films' });
  assert.deepEqual(await saveCommunityProfile({ name: 'mika', displayName: 'Mika', more: 'ignored' }, { fetch: cloud.get }), { signedIn: true, profile });
  assert.deepEqual(cloud.calls.at(-1), { what: 'PUT /v1/community/profile', authorization: 'Bearer ofk_test_key', body: { name: 'mika', displayName: 'Mika' } });
  await assert.rejects(saveCommunityProfile({ name: 'taken' }, { fetch: cloud.get }), (e) => e.status === 409 && e.extra.code === 'name_taken' && /taken/.test(e.message));
  /* a key the service no longer knows reads as signed out, not as a broken service */
  await assert.rejects(communityProfile({ fetch: async () => new Response('{}', { status: 401 }) }), (e) => e.status === 409 && e.extra.code === 'sign-in');
  await assert.rejects(communityProfile({ fetch: async () => { throw new Error('offline'); } }), (e) => e.status === 502 && e.extra.code === 'network');
});

test('anyone\'s page is read with no key, by name, and kept a while; a name with no account has none', async (t) => {
  fixture(t);
  const noor = { name: 'noor', displayName: 'Noor', bio: 'Trains.', avatar: null, since: '2026-11-01T00:00:00.000Z' };
  const cloud = service({ 'GET /v1/community/profiles/noor': { profile: noor } });
  assert.equal((await publicProfile('noor', { fetch: cloud.get, now: 1000 }))?.displayName, 'Noor');
  assert.equal((await publicProfile('noor', { fetch: cloud.get, now: 2000 }))?.displayName, 'Noor');
  /* any case is the same name, kept with it */
  assert.equal((await publicProfile('@Noor', { fetch: cloud.get, now: 2500 }))?.displayName, 'Noor');
  assert.equal(await publicProfile('riverisbuilding', { fetch: cloud.get, now: 1000 }), null);
  assert.equal(await publicProfile('Not A Name', { fetch: cloud.get }), null);
  /* who someone is, is their @name; a number is no one's name */
  assert.equal(await publicProfile('2', { fetch: cloud.get, now: 1000 }), null);
  assert.deepEqual(cloud.calls.map((c) => [c.what, c.authorization]), [['GET /v1/community/profiles/noor', null], ['GET /v1/community/profiles/riverisbuilding', null]]);
});

test('a page not read now is not a name with no account: what was read before stays, and the page says it was not reached', async (t) => {
  fixture(t);
  const noor = { name: 'noor', displayName: 'Noor', bio: '', avatar: null, since: '2026-11-01T00:00:00.000Z' };
  let up = true;
  const cloud = service({ 'GET /v1/community/profiles/noor': { profile: noor } });
  const get = (/** @type {any[]} */ ...args) => (up ? cloud.get(...args) : Promise.reject(new Error('offline')));
  assert.deepEqual(await readPublicProfile('noor', { fetch: /** @type {any} */ (get), now: 1e8 }), { profile: noor, reached: true });
  up = false;
  /* kept a minute; after it, not reached: what was read before, said to be so */
  assert.deepEqual(await readPublicProfile('noor', { fetch: /** @type {any} */ (get), now: 1e8 + 30_000 }), { profile: noor, reached: true });
  assert.deepEqual(await readPublicProfile('noor', { fetch: /** @type {any} */ (get), now: 1e8 + 120_000 }), { profile: noor, reached: false });
  assert.deepEqual(await readPublicProfile('wen', { fetch: /** @type {any} */ (get), now: 1e8 }), { profile: null, reached: false });
  /* one the service says has no account: reached, none */
  up = true;
  assert.deepEqual(await readPublicProfile('riverisbuilding', { fetch: /** @type {any} */ (get), now: 1e8 }), { profile: null, reached: true });
});

test('following someone: asked, done and undone with the person\'s key; their page\'s count follows; signed out, asked to sign in', async (t) => {
  fixture(t);
  const cloud = service({
    'GET /v1/community/profiles/noor': { profile: { name: 'noor', displayName: 'Noor', bio: '', avatar: null, since: '2026-11-01T00:00:00.000Z', followers: 0 } },
    'GET /v1/community/follows/noor': { following: false, followers: 0 },
    'PUT /v1/community/follows/noor': { following: true, followers: 1 },
    'DELETE /v1/community/follows/noor': { following: false, followers: 0 },
  });
  assert.equal((await publicProfile('noor', { fetch: cloud.get, now: 1e9 }))?.followers, 0);
  assert.deepEqual(await follow('noor', null, { fetch: cloud.get }), { signedIn: true, following: false, followers: 0 });
  assert.deepEqual(await follow('noor', true, { fetch: cloud.get }), { signedIn: true, following: true, followers: 1 });
  assert.equal((await publicProfile('noor', { fetch: cloud.get, now: 1e9 + 1000 }))?.followers, 1, 'the kept page says what was just said');
  assert.deepEqual(await follow('noor', false, { fetch: cloud.get }), { signedIn: true, following: false, followers: 0 });
  assert.deepEqual(cloud.calls.filter((c) => c.what.includes('follows')).map((c) => [c.what, c.authorization]), [
    ['GET /v1/community/follows/noor', 'Bearer ofk_test_key'], ['PUT /v1/community/follows/noor', 'Bearer ofk_test_key'], ['DELETE /v1/community/follows/noor', 'Bearer ofk_test_key'],
  ]);
  await assert.rejects(follow('Not A Name', true, { fetch: cloud.get }), (e) => e.status === 404);
});

test('whether the service has the Community: a route it does not know is no Community (not a failure to retry); none reached is offline', async (t) => {
  fixture(t, { signedIn: false });
  const old = async () => Response.json({ message: 'Cannot GET /v1/community/profiles/openfilm', error: 'Not Found', statusCode: 404 }, { status: 404 });
  assert.deepEqual(await communityService({ fetch: old, now: 1 }), { state: 'unavailable' });
  assert.deepEqual(await communityService({ fetch: async () => { throw new Error('a later answer is not asked'); }, now: 2 }), { state: 'unavailable' }, 'kept a while');
  const none = async () => { throw new Error('offline'); };
  assert.deepEqual(await communityService({ fetch: none, now: 1e9 }), { state: 'offline' });
  const live = async () => Response.json({ profile: { name: 'openfilm' } });
  assert.deepEqual(await communityService({ fetch: live, now: 1e9 + 31_000 }), { state: 'available' }, 'offline is asked again soon');
  /* a call to a route the service lacks says so, with its own code */
  process.env.OPENFILM_API_KEY = 'ofk_test_key';
  await assert.rejects(communityProfile({ fetch: async () => Response.json({ message: 'Cannot GET /v1/community/profile', error: 'Not Found', statusCode: 404 }, { status: 404 }) }),
    (e) => e.status === 503 && e.extra.code === 'unavailable');
});

test('who follows someone and whom they follow: read with no key, each marked as the person follows them, and the person themselves', async (t) => {
  fixture(t);
  const two = [{ name: 'wen', displayName: 'Wen', avatar: null, headline: null }, { name: 'mika', displayName: 'Mika', avatar: null, headline: 'Shoots rain' }];
  const cloud = service({
    'GET /v1/community/profiles/noor/followers': { people: two, next: '2026-11-20T00:00:00.000Z', unnamed: 11 },
    'GET /v1/community/profiles/noor/followers?before=2026-11-20T00%3A00%3A00.000Z': { people: [], next: null },
    'GET /v1/community/follows?names=wen,mika': { following: ['wen'] },
    'GET /v1/community/profile': { profile: { name: 'mika' } },
  });
  assert.deepEqual(await people('noor', 'followers', null, { fetch: cloud.get }), {
    people: [{ ...two[0], following: true }, { ...two[1], following: false, self: true }], next: '2026-11-20T00:00:00.000Z', signedIn: true, unnamed: 11,
  });
  assert.deepEqual(await people('noor', 'followers', '2026-11-20T00:00:00.000Z', { fetch: cloud.get }), { people: [], next: null, signedIn: true });
  /* the list itself is anyone's: asked with no key */
  assert.equal(cloud.calls.find((c) => c.what === 'GET /v1/community/profiles/noor/followers')?.authorization, null);
  await assert.rejects(people('Not A Name', 'following', null, { fetch: cloud.get }), (e) => e.status === 404);
});

test('likes, saves and comments: counts for anyone, the rest with the person\'s key; not an entry is refused here', async (t) => {
  fixture(t);
  const id = 'example:openfilm/one-prompt';
  const comment = { id: '0b3f4c3e-2a4b-4c55-9a0e-0123456789ab', body: 'Lovely.', createdAt: '2026-11-23T12:00:00.000Z', editedAt: null, removed: false, author: { name: 'mika', displayName: 'Mika', avatar: null } };
  const cloud = service({
    'GET /v1/community/social': { items: { [id]: { likes: 2, comments: 1 } } },
    'GET /v1/community/social/mine': { liked: [id] },
    [`PUT /v1/community/likes?id=${encodeURIComponent(id)}`]: { liked: true, likes: 3 },
    [`GET /v1/community/comments?id=${encodeURIComponent(id)}`]: { comments: [comment], count: 1 },
    'POST /v1/community/comments': { comment },
    [`DELETE /v1/community/comments/${comment.id}`]: { removed: true },
  });
  assert.deepEqual(await socialCounts({ fetch: cloud.get, now: 1e12 }), { [id]: { likes: 2, comments: 1 } });
  assert.deepEqual(await socialMine({ fetch: cloud.get }), { signedIn: true, liked: [id] });
  assert.deepEqual(await setLike(id, true, { fetch: cloud.get }), { liked: true, likes: 3 });
  assert.deepEqual((await socialCounts({ fetch: cloud.get, now: 1e12 + 1000 }))[id], { likes: 3, comments: 1 }, 'the kept count says what was just said');
  /* the Community told the counts now: put in what is kept, nothing asked; one nought, gone as the service lists them */
  const asked = cloud.calls.length;
  socialChanged({ [id]: { likes: 4, comments: 2 }, 'example:openfilm/other': { likes: 0, comments: 0 } });
  assert.deepEqual(await socialCounts({ fetch: cloud.get, now: 1e12 + 2000 }), { [id]: { likes: 4, comments: 2 } });
  assert.equal(cloud.calls.length, asked);
  /* any entry's may have changed: read again */
  socialChanged(null);
  assert.deepEqual(await socialCounts({ fetch: cloud.get, now: 1e12 + 3000 }), { [id]: { likes: 2, comments: 1 } });
  assert.equal(cloud.calls.length, asked + 1);
  /* how many times it was played or seen, told with them, kept with them */
  socialChanged({ [id]: { likes: 2, comments: 1, views: 9 } });
  assert.deepEqual((await socialCounts({ fetch: cloud.get, now: 1e12 + 3500 }))[id], { likes: 2, comments: 1, views: 9 });
  /* kept past half a minute: answered at once with what was kept, read again behind */
  const before = cloud.calls.length;
  assert.deepEqual((await socialCounts({ fetch: cloud.get, now: 1e12 + 3000 + 31_000 }))[id], { likes: 2, comments: 1, views: 9 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(cloud.calls.length, before + 1);
  assert.deepEqual((await socialCounts({ fetch: cloud.get, now: 1e12 + 3000 + 32_000 }))[id], { likes: 2, comments: 1 }, 'what was read behind, the next time');
  assert.deepEqual(await entryComments(id, { fetch: cloud.get }), { comments: [comment], count: 1 });
  assert.deepEqual(await addComment({ id, body: 'Lovely.', extra: 1 }, { fetch: cloud.get }), { comment });
  assert.deepEqual(cloud.calls.find((c) => c.what === 'POST /v1/community/comments')?.body, { id, body: 'Lovely.' });
  assert.deepEqual(await removeComment(comment.id, { fetch: cloud.get }), { removed: true });
  for (const bad of ['../x', 'skill:', 'film:a/b']) await assert.rejects(setLike(bad, true, { fetch: cloud.get }), (e) => e.status === 400);
  /* a post is an entry too, as the service names it */
  const post = 'tutorial:mika/first-cut';
  const posted = service({ [`PUT /v1/community/likes?id=${encodeURIComponent(post)}`]: { liked: true, likes: 1 }, [`GET /v1/community/comments?id=${encodeURIComponent(post)}`]: { comments: [], count: 0 } });
  assert.deepEqual(await setLike(post, true, { fetch: posted.get }), { liked: true, likes: 1 });
  assert.deepEqual(await entryComments(post, { fetch: posted.get }), { comments: [], count: 0 });
  /* the comments are read with no key */
  assert.equal(cloud.calls.find((c) => c.what.startsWith('GET /v1/community/comments'))?.authorization, null);
});

test('a report: of an entry, a comment on it or someone (user:<name>), why, with the person\'s key; anything else refused here', async (t) => {
  fixture(t);
  const cloud = service({ 'POST /v1/community/reports': { report: { id: 'r1', state: 'open' } } });
  const id = 'example:openfilm/one-prompt';
  const comment = '0b3f4c3e-2a4b-4c55-9a0e-0123456789ab';
  assert.deepEqual(await reportEntry({ id, comment, reason: 'spam', note: '  Links to a shop.  ', extra: 1 }, { fetch: cloud.get }), { report: { id: 'r1', state: 'open' } });
  assert.deepEqual(cloud.calls.at(-1), { what: 'POST /v1/community/reports', authorization: 'Bearer ofk_test_key', body: { id, comment, reason: 'spam', note: 'Links to a shop.' } });
  await reportEntry({ id: 'user:mika_films', reason: 'impersonation' }, { fetch: cloud.get });
  assert.deepEqual(cloud.calls.at(-1)?.body, { id: 'user:mika_films', reason: 'impersonation' });
  const refused = [
    { id: 'user:mika', comment, reason: 'spam' }, // a comment is reported with its entry, not its writer
    { id: 'user:Mika!', reason: 'spam' }, { id: 'film:a/b', reason: 'spam' }, { id, reason: 'boring' }, { id, comment: 'x', reason: 'spam' },
  ];
  for (const bad of refused) await assert.rejects(reportEntry(bad, { fetch: cloud.get }), (e) => e.status === 400, JSON.stringify(bad));
  assert.equal(cloud.calls.length, 2, 'nothing refused was sent');
});

test('notifications: read with the person\'s key, how many unread, read one or all; signed out, none', async (t) => {
  fixture(t);
  const note = { id: 'n1', kind: 'follow', createdAt: '2026-11-23T12:00:00.000Z', read: false, actor: { name: 'noor', displayName: 'Noor', avatar: null } };
  const cloud = service({
    'GET /v1/community/notifications?with=award,contest': { notifications: [note], unread: 1 },
    'GET /v1/community/notifications/unread?with=award,contest': { unread: 1 },
    'POST /v1/community/notifications/read?with=award,contest': (call) => ({ unread: call.body.ids ? 0 : 0 }),
  });
  assert.deepEqual(await notifications({ fetch: cloud.get }), { signedIn: true, notifications: [note], unread: 1 });
  assert.deepEqual(await unreadNotifications({ fetch: cloud.get }), { signedIn: true, unread: 1 });
  assert.deepEqual(await readNotifications({ ids: ['n1', 7] }, { fetch: cloud.get }), { unread: 0 });
  assert.deepEqual(cloud.calls.at(-1), { what: 'POST /v1/community/notifications/read?with=award,contest', authorization: 'Bearer ofk_test_key', body: { ids: ['n1'] } });
  /* the service not reached: none unread, not an error (asked every few minutes) */
  assert.deepEqual(await unreadNotifications({ fetch: async () => { throw new Error('offline'); } }), { signedIn: true, unread: 0 });
});

test('notifications signed out: none, and nothing asked', async (t) => {
  fixture(t, { signedIn: false });
  const cloud = service({});
  assert.deepEqual(await notifications({ fetch: cloud.get }), { signedIn: false, notifications: [], unread: 0 });
  assert.deepEqual(await unreadNotifications({ fetch: cloud.get }), { signedIn: false, unread: 0 });
  assert.deepEqual(cloud.calls, []);
});

test('sharing: each file is checked and hashed here, a video gets a poster, only what the service lacks is uploaded, then it is handed over', async (t) => {
  const { lib } = fixture(t);
  const clip = readFileSync(join(lib, 'Rain', 'Rain Window.mp4'));
  const submission = (state) => ({ id: 'sub-1', state, title: 'Rainy Day', items: [], createdAt: '2026-11-21T12:00:00.000Z', updatedAt: '2026-11-21T12:00:00.000Z' });
  let asked;
  const cloud = service({
    'POST /v1/community/submissions': (call) => {
      asked = call.body;
      /* the service has the picture already: it asks for the video and its poster only */
      const wanted = [asked.items[0].file, asked.items[0].poster];
      return { submission: submission('uploading'), uploads: wanted.map((f) => ({ sha256: f.sha256, url: `https://storage.test/staging/${f.sha256}`, headers: { 'content-length': String(f.bytes) } })) };
    },
    'POST /v1/community/submissions/sub-1/commit': { submission: { ...submission('reviewing'), review: 'https://github.com/openfilm/community/pull/7' } },
  });
  const { job } = await startShare(lib, {
    language: 'zh-CN', agreed: true,
    items: [
      { path: 'saved/Rain/Rain Window.mp4', name: 'rain-window', title: '雨窗', about: 'Rain on a window at night.', tags: ['rain', '雨', 'Night Street'], source: { kind: 'own' } },
      { path: 'saved/Rain/水洼.png', name: 'puddle', title: '水洼', about: 'A puddle with the sky in it.', source: { kind: 'ai', tool: 'A picture model' } },
    ],
    pack: { name: 'rainy-day', title: 'Rainy Day', about: 'Rain, puddles and wet streets.' },
  }, { fetch: cloud.get });
  const ended = await done(job);
  assert.deepEqual([ended.state, ended.error, ended.submission.state, ended.submission.review], ['done', undefined, 'reviewing', 'https://github.com/openfilm/community/pull/7']);
  assert.equal(ended.sent, ended.total);
  /* what the service was told: the words as written, the files by size and SHA-256, nothing of where they are on disk */
  assert.deepEqual(asked.language, 'zh-CN');
  assert.deepEqual(asked.items.map((it) => [it.name, it.media, it.ext, it.durationMs, it.tags, it.keywords, it.source]), [
    ['rain-window', 'video', 'mp4', 2000, ['rain'], ['雨', 'Night Street'], { kind: 'own' }],
    ['puddle', 'image', 'png', 0, [], undefined, { kind: 'ai', tool: 'A picture model' }],
  ]);
  assert.deepEqual(asked.items[0].file, { bytes: clip.length, sha256: sha(clip) });
  assert.ok(!JSON.stringify(asked).includes(lib) && !JSON.stringify(asked).includes('saved/'));
  /* the pack's cover is its video's poster: one file, sent once */
  assert.deepEqual(asked.pack, { name: 'rainy-day', title: 'Rainy Day', about: 'Rain, puddles and wet streets.', cover: asked.items[0].poster });
  assert.deepEqual([...cloud.puts.keys()].sort(), [`https://storage.test/staging/${asked.items[0].file.sha256}`, `https://storage.test/staging/${asked.items[0].poster.sha256}`].sort());
  const sentClip = cloud.puts.get(`https://storage.test/staging/${sha(clip)}`);
  assert.ok(sentClip.bytes.equals(clip));
  const poster = cloud.puts.get(`https://storage.test/staging/${asked.items[0].poster.sha256}`).bytes;
  assert.deepEqual([poster[0], poster[1], sha(poster), poster.length], [0xff, 0xd8, asked.items[0].poster.sha256, asked.items[0].poster.bytes]);
  /* the account's key goes to the service, never to an upload's address */
  assert.ok(cloud.calls.every((c) => c.authorization === 'Bearer ofk_test_key'));
  assert.ok([...cloud.puts.values()].every((p) => !p.headers.authorization));
});

test('the media checked for a pack must still match on submit, retry, upload and handoff', async (t) => {
  const { lib } = fixture(t);
  const path = 'saved/Rain/drip.wav', abs = join(lib, 'Rain', 'drip.wav');
  const check = async () => {
    const [it] = (await shareables(lib, [path], 'media')).items;
    assert.equal(it.mtimeMs, statSync(abs).mtimeMs);
    return { mtimeMs: it.mtimeMs, bytes: it.bytes };
  };
  const submit = (stamp, cloud) => startShare(lib, {
    language: 'en', category: 'media', agreed: true, folder: null,
    items: [{ path, name: 'rain-drip', title: 'Drip', about: 'The sound of dripping water.', source: { kind: 'own' }, ...stamp }],
    pack: { name: 'rain', title: 'Rain', about: 'Sounds of rain.' },
  }, { fetch: cloud.get });
  const changed = async ({ job }) => {
    const result = await done(job);
    assert.deepEqual([result.state, result.code, result.item], ['failed', 'file-changed', path]);
  };
  const original = await check();
  const offline = service({ 'POST /v1/community/submissions': () => Response.json({ error: 'network' }, { status: 502 }) });
  const first = await submit(original, offline);
  assert.equal((await done(first.job)).state, 'failed');
  const [sent] = offline.calls[0].body.items;
  assert.ok(!('mtimeMs' in sent) && !('bytes' in sent));
  assert.equal(sent.file.bytes, original.bytes);
  // Same size, different write time. Neither a fresh request with the old check nor a background retry can proceed.
  const touch = () => utimesSync(abs, new Date(), new Date(statSync(abs).mtimeMs + 2000));
  touch();
  await changed(await shareAgain(first.job));
  await changed(await submit(original, offline));
  await changed(await submit({ bytes: original.bytes + 1 }, offline));
  assert.equal(offline.calls.length, 1);

  const upload = service({
    'POST /v1/community/submissions': ({ body }) => {
      touch();
      return { submission: { id: 'rain', state: 'uploading' }, uploads: [{ sha256: body.items[0].file.sha256, url: 'https://storage.test/rain', headers: {} }] };
    },
  });
  await changed(await submit(await check(), upload));
  assert.equal(upload.puts.size, 0);
  assert.equal(upload.calls.length, 1);
  const handoff = service({
    'POST /v1/community/submissions': () => {
      touch();
      return { submission: { id: 'rain', state: 'uploading' }, uploads: [] };
    },
  });
  await changed(await submit(await check(), handoff));
  assert.equal(handoff.calls.length, 1);
  const current = await check();
  const accepted = service({
    'POST /v1/community/submissions': { submission: { id: 'rain', state: 'uploading' }, uploads: [] },
    'POST /v1/community/submissions/rain/commit': { submission: { id: 'rain', state: 'reviewing' } },
  });
  assert.equal((await done((await submit(current, accepted)).job)).state, 'done');
  rmSync(abs);
  await changed(await submit(current, accepted));
  assert.equal(accepted.calls.length, 2);
});

test('a share is refused before anything is read when it is not well formed or no one is signed in; a file the Community would not take fails it', async (t) => {
  const { lib } = fixture(t);
  const never = { fetch: async () => { throw new Error('the service is not asked'); } };
  const item = { path: 'saved/Rain/Rain Window.mp4', name: 'rain-window', title: 'Rain', about: 'Rain on a window at night.', source: { kind: 'own' } };
  const bad = [
    { language: 'zh-CN', items: [item] },
    { language: 'xx', agreed: true, items: [item] },
    { language: 'en', agreed: true, items: [] },
    { language: 'en', agreed: true, items: [{ ...item, name: 'Rain Window' }] },
    { language: 'en', agreed: true, items: [item, item] },
    { language: 'en', agreed: true, items: [{ ...item, about: 'Rain.' }] },
    { language: 'en', agreed: true, items: [{ ...item, source: { kind: 'ai' } }] },
    { language: 'en', agreed: true, items: [{ ...item, mtimeMs: 'old' }] },
    { language: 'en', agreed: true, items: [{ ...item, bytes: -1 }] },
    { language: 'en', agreed: true, items: [{ ...item, path: '/etc/passwd' }] },
    { language: 'en', agreed: true, items: [item], pack: { name: 'p', title: 'Pack' } },
  ];
  for (const body of bad) await assert.rejects(startShare(lib, body, never), (e) => e.status === 400 && e.extra.code === 'invalid', JSON.stringify(body));
  const long = await startShare(lib, { language: 'en', agreed: true, items: [{ ...item, path: 'saved/Rain/long.mp4' }] }, never);
  assert.deepEqual(await done(long.job).then((j) => [j.state, j.code, j.item]), ['failed', 'too-long', 'saved/Rain/long.mp4']);
  /* the service's own refusal reaches the person with its code */
  const refused = await startShare(lib, { language: 'en', agreed: true, items: [item] }, { fetch: service({ 'POST /v1/community/submissions': Response.json({ error: 'profile_required', message: 'Pick your name in the Community first.' }, { status: 409 }) }).get });
  assert.deepEqual(await done(refused.job).then((j) => [j.state, j.code, j.error]), ['failed', 'profile_required', 'Pick your name in the Community first.']);
  delete process.env.OPENFILM_API_KEY;
  await assert.rejects(startShare(lib, { language: 'en', agreed: true, items: [item] }, never), (e) => e.status === 409 && e.extra.code === 'sign-in');
  assert.equal(shareJob('no-such-job'), null);
});

test('signing up for an activity: with the account, once, and taken back; not signed in, one learns only that one has not', async (t) => {
  const { accountKey, activityJoin } = await import('./community-share.mjs');
  const before = [process.env.OPENFILM_API_KEY, process.env.OPENFILM_API_URL], put = (key, url) => { for (const [name, value] of [['OPENFILM_API_KEY', key], ['OPENFILM_API_URL', url]]) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } };
  t.after(() => put(...before));
  put('ofk_test_key', 'https://service.test');
  const cloud = service({
    'GET /v1/community/activities/walk/join': { joined: false, count: 4 }, 'POST /v1/community/activities/walk/join': { joined: true, count: 5 }, 'DELETE /v1/community/activities/walk/join': { joined: false, count: 4 },
    'POST /v1/community/activities/tell/join': (call) => ({ joined: true, count: 1, ...call.body }),
  });
  assert.deepEqual(await activityJoin('walk', 'GET', undefined, { fetch: cloud.get }), { joined: false, count: 4, film: null, link: null });
  assert.deepEqual(await activityJoin('walk', 'POST', {}, { fetch: cloud.get }), { joined: true, count: 5, film: null, link: null });
  assert.deepEqual(await activityJoin('walk', 'DELETE', undefined, { fetch: cloud.get }), { joined: false, count: 4, film: null, link: null });
  /* a film shared in the Community is handed in with its post elsewhere */
  const both = { film: 'example:mika/rain', link: 'https://v.test/1' };
  assert.deepEqual(await activityJoin('tell', 'POST', { ...both, more: 1 }, { fetch: cloud.get }), { joined: true, count: 1, ...both });
  assert.deepEqual(cloud.calls.at(-1).body, both);
  assert.ok(cloud.calls.every(({ authorization }) => authorization?.startsWith('Bearer ofk_')));
  for (const bad of ['../x', '', null]) await assert.rejects(activityJoin(bad, 'POST', undefined, { fetch: cloud.get }), (e) => e.status === 404);
  const asked = cloud.calls.length;
  put(undefined, 'https://service.test');
  if (await accountKey() === null) {
    assert.deepEqual(await activityJoin('walk', 'GET', undefined, { fetch: cloud.get }), { joined: false, count: null, film: null, link: null });
    await assert.rejects(activityJoin('walk', 'POST', undefined, { fetch: cloud.get }), (e) => e.status === 409 && e.extra.code === 'sign-in');
    assert.equal(cloud.calls.length, asked);
  }
});

test('what the person shared is read with their key; signed out, there is none', async (t) => {
  fixture(t);
  const rows = [{ id: 'sub-1', state: 'declined', title: 'Rain', items: [], note: 'Please crop the sign.', createdAt: 'x', updatedAt: 'x' }];
  assert.deepEqual(await mySubmissions({ fetch: service({ 'GET /v1/community/submissions?items=first': { submissions: rows } }).get }), { signedIn: true, submissions: rows });
  delete process.env.OPENFILM_API_KEY;
  assert.deepEqual(await mySubmissions({ fetch: async () => { throw new Error('not asked'); } }), { signedIn: false, submissions: [] });
});

test('the Community is open to agents beside the person: an agent shares, posts, comments, likes, follows and names the account', () => {
  const comment = '0c6e3b1e-4d5a-4f6b-9a1c-2d3e4f5a6b7c';
  for (const [parts, method] of /** @type {[string[], string][]} */ ([
    [['community', 'profile'], 'PUT'], [['community', 'profile', 'avatar'], 'PUT'], [['community', 'share'], 'POST'],
    [['community', 'share', 'check'], 'POST'], [['community', 'code'], 'POST'], [['community', 'tutorials'], 'POST'],
    [['community', 'submissions', 'sub-1', 'withdraw'], 'POST'], [['community', 'submissions', 'sub-1'], 'DELETE'],
    [['community', 'works', 'words'], 'PUT'], [['community', 'comments'], 'POST'], [['community', 'comments', comment], 'DELETE'],
    [['community', 'comment-pictures'], 'PUT'], [['community', 'comment-likes'], 'PUT'], [['community', 'likes'], 'PUT'],
    [['community', 'saves'], 'DELETE'], [['community', 'follows', 'someone'], 'PUT'], [['community', 'reports'], 'POST'],
    [['community', 'sources'], 'PUT'], [['community', 'notifications', 'read'], 'POST'], [['projects', 'p1', 'community', 'share'], 'POST'],
  ])) assert.equal(personsSay(parts, method), false, `${method} ${parts.join('/')}`);
});

test('a skill shared from its folder: every file but dotfiles listed, those the service lacks uploaded, then in review; from GitHub, named', async (t) => {
  fixture(t);
  const { codeFiles } = await import('./community-share.mjs');
  const folder = mkdtempSync(join(tmpdir(), 'of-code-share-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const brief = '---\nname: beat\ndescription: Cuts on the beat\n---\n\nFind the beats.\n';
  const script = 'export const beats = () => 4;\n';
  mkdirSync(join(folder, 'scripts'));
  writeFileSync(join(folder, 'SKILL.md'), brief);
  writeFileSync(join(folder, 'scripts', 'beats.mjs'), script);
  writeFileSync(join(folder, '.DS_Store'), 'a computer\'s own');
  writeFileSync(join(folder, 'empty.txt'), '');
  assert.deepEqual((await codeFiles(folder)).map((f) => [f.path, f.bytes, f.sha256]), [['SKILL.md', brief.length, sha(brief)], ['scripts/beats.mjs', script.length, sha(script)]]);
  const words = { language: 'en', agreed: true, kind: 'skill', name: 'beat', title: 'Beat Cut', about: 'Cuts a film on the beat of its music.' };
  const cloud = service({
    'POST /v1/community/code': (call) => (call.body.from.kind === 'github'
      ? { submission: { id: 'g1', state: 'reviewing' } }
      : { submission: { id: 'u1', state: 'uploading' }, uploads: [{ sha256: sha(script), url: 'https://storage.test/script', headers: { 'content-length': String(script.length) } }] }),
    'POST /v1/community/submissions/u1/commit': { submission: { id: 'u1', state: 'reviewing' } },
  });
  const { job } = await startCodeShare({ ...words, from: { kind: 'folder', folder } }, { fetch: cloud.get });
  const ended = await done(job);
  assert.deepEqual([ended.state, ended.submission?.state], ['done', 'reviewing']);
  /* what changed always said (empty here): the Community tells this OpenFilm from one before it was asked */
  assert.deepEqual(cloud.calls[0].body, { ...words, notes: '', from: { kind: 'upload', files: [{ path: 'SKILL.md', bytes: brief.length, sha256: sha(brief) }, { path: 'scripts/beats.mjs', bytes: script.length, sha256: sha(script) }] } });
  /* only what the service lacked went up */
  assert.deepEqual([...cloud.puts.keys()], ['https://storage.test/script']);
  assert.equal(cloud.puts.get('https://storage.test/script').bytes.toString(), script);
  /* from GitHub: the repository named, nothing uploaded */
  const github = await done((await startCodeShare({ ...words, from: { kind: 'github', repo: 'https://github.com/mika/beat-cut', path: '/skills/beat/', ref: 'v1' } }, { fetch: cloud.get })).job);
  assert.deepEqual([github.state, github.submission?.state], ['done', 'reviewing']);
  assert.deepEqual(cloud.calls.at(-1)?.body.from, { kind: 'github', repo: 'https://github.com/mika/beat-cut', path: 'skills/beat', ref: 'v1' });
  /* not as it should be: said before anything is sent */
  await assert.rejects(startCodeShare({ ...words, kind: 'film', from: { kind: 'folder', folder } }), /a skill, a workbench or a connector/);
  await assert.rejects(startCodeShare({ ...words, from: { kind: 'github', repo: 'https://gitlab.com/x/y', path: '' } }), /public repository on GitHub/);
  await assert.rejects(startCodeShare({ ...words, from: { kind: 'github', repo: 'https://github.com/x/y', path: '../..' } }), /a folder in the repository/);
});

test('a pack of one\'s own shared whole: each folder in it a part (a tab over what it holds); what changed is passed on', async (t) => {
  const { lib } = fixture(t);
  mkdirSync(join(lib, 'Rain', 'Night'), { recursive: true });
  copyFileSync(join(lib, 'Rain', '水洼.png'), join(lib, 'Rain', 'Night', 'puddle-night.png'));
  /* what cannot go is said, not left out: a file that is no media, a folder deeper than a part */
  writeFileSync(join(lib, 'Rain', 'notes.txt'), 'where each was taken');
  mkdirSync(join(lib, 'Rain', 'Night', 'Older'), { recursive: true });
  const found = await shareables(lib, ['saved/Rain']);
  assert.deepEqual(found.items.filter((it) => it.part && !it.problem).map((it) => [it.path, it.part]), [['saved/Rain/Night/puddle-night.png', 'Night']]);
  assert.deepEqual(found.items.filter((it) => it.problem === 'not-media' || it.problem === 'nested').map((it) => [it.path, it.problem]),
    [['saved/Rain/Night/Older', 'nested'], ['saved/Rain/notes.txt', 'not-media']]);
  let asked;
  const cloud = service({ 'POST /v1/community/submissions': (call) => { asked = call.body; return { submission: { id: 'sub-2', state: 'uploading', title: 'Rainy Day', items: [], createdAt: '2026-11-24T12:00:00.000Z', updatedAt: '2026-11-24T12:00:00.000Z' }, uploads: [] }; },
    'POST /v1/community/submissions/sub-2/commit': { submission: { id: 'sub-2', state: 'approved', title: 'Rainy Day', items: [], createdAt: '2026-11-24T12:00:00.000Z', updatedAt: '2026-11-24T12:00:00.000Z' } } });
  const { job } = await startShare(lib, {
    language: 'en', agreed: true, notes: 'A night part.',
    items: [
      { path: 'saved/Rain/水洼.png', name: 'puddle', title: 'Puddle', about: 'A puddle with the sky in it.', source: { kind: 'own' } },
      { path: 'saved/Rain/Night/puddle-night.png', name: 'puddle-night', title: 'Puddle at night', about: 'The same puddle, at night.', source: { kind: 'own' }, part: 'Night' },
    ],
    pack: { name: 'rainy-day', title: 'Rainy Day', about: 'Rain, puddles and wet streets.' },
  }, { fetch: cloud.get });
  await done(job);
  assert.deepEqual([asked.pack.sections, asked.notes, asked.items.some((it) => 'part' in it)], [[{ id: 'night', title: 'Night', items: ['puddle-night'] }], 'A night part.', false]);
  /* what it went out as is kept beside it: shared again (from any computer the folder is on), under the same names */
  const again = await shareables(lib, ['saved/Rain']);
  assert.equal(again.pack, 'rainy-day');
  assert.deepEqual(again.items.filter((it) => it.shared).map((it) => [it.path, it.shared]), [['saved/Rain/Night/puddle-night.png', 'puddle-night'], ['saved/Rain/水洼.png', 'puddle']]);
});

test('a media selection says when it is too big, never repeats a file and keeps standalone and folder editions separate', async (t) => {
  const { lib } = fixture(t);
  const folder = 'saved/Rain', path = folder + '/水洼.png', audio = folder + '/drip.wav';
  const mixed = await shareables(lib, [folder, audio, folder], 'media');
  assert.equal(mixed.folder, undefined);
  assert.equal(mixed.items.filter(it => it.path === audio).length, 1);
  mkdirSync(join(lib, 'Many'));
  for (let i = 0; i < 201; i++) writeFileSync(join(lib, 'Many', i + '.txt'), 'not media');
  const many = await shareables(lib, ['saved/Many'], 'media');
  assert.equal(many.items.length, 200);
  assert.equal(many.overflow, true);

  const cloud = service({
    'POST /v1/community/submissions': { submission: { id: 'mixed', state: 'uploading' }, uploads: [] },
    'POST /v1/community/submissions/mixed/commit': { submission: { id: 'mixed', state: 'reviewing' } },
  });
  const pack = { name: 'rain', title: 'Rain', about: 'A rainy day in the city.' };
  const picture = { path, name: 'rain-puddle', title: 'Puddle', about: 'A puddle of water.', source: { kind: 'own' } };
  const submit = (changes) => startShare(lib, { language: 'en', agreed: true, category: 'media', folder, pack, items: [picture], ...changes }, { fetch: cloud.get });
  await assert.rejects(submit({ folder: 'saved/Elsewhere' }), { status: 400 });
  await assert.rejects(submit({ items: [{ ...picture, part: 'a'.repeat(41) }] }), { status: 400 });
  await assert.rejects(submit({ items: Array.from({ length: 41 }, (_, i) => ({ ...picture, path: folder + '/' + i + '.png', part: 'Part ' + i, name: 'item-' + i })) }), { status: 400 });
  assert.equal(cloud.calls.length, 0);

  const prefix = 'a'.repeat(30);
  const group = await done((await submit({ items: [
    { ...picture, part: prefix + ' one' },
    { ...picture, path: audio, name: 'rain-drip', title: 'Dripping', part: prefix + ' two' },
  ] })).job);
  assert.equal(group.state, 'done');
  const sent = cloud.calls[0].body;
  assert.equal(sent.folder, undefined);
  assert.deepEqual(sent.items.map(it => it.media), ['image', 'audio']);
  assert.deepEqual(sent.pack.sections.map(section => section.id), [prefix, prefix.slice(2) + '-2']);
  assert.equal((await shareables(lib, [path])).items[0].shared, undefined);

  const single = await done((await submit({ folder: null, pack: { ...pack, name: 'solo' }, items: [{ ...picture, name: 'solo-puddle' }] })).job);
  assert.equal(single.state, 'done');
  const standalone = await shareables(lib, [path], 'media');
  assert.deepEqual([standalone.folder, standalone.pack, standalone.items[0].shared], [undefined, 'solo', 'solo-puddle']);
  const whole = await shareables(lib, [folder], 'media');
  assert.deepEqual([whole.folder, whole.pack, whole.items.find(it => it.path === path).shared], ['Rain', 'rain', 'rain-puddle']);
  const selection = await shareables(lib, [path, audio], 'media');
  assert.ok(!selection.pack && !selection.items.some(it => it.shared));

  // Even when only a section was included, the selected folder receives the pack's ID.
  mkdirSync(join(lib, 'Rain', 'Night'));
  copyFileSync(join(lib, 'Rain', '水洼.png'), join(lib, 'Rain', 'Night', 'puddle.png'));
  const nested = { ...picture, path: folder + '/Night/puddle.png', name: 'rain-night' };
  assert.equal((await done((await submit({ items: [{ ...nested, part: 'Night' }] })).job)).state, 'done');
  assert.equal((await shareables(lib, [folder + '/Night'])).pack, undefined);
  const section = await submit({ pack: { ...pack, name: 'night' }, folder: folder + '/Night', items: [{ ...nested, name: 'night-single' }] });
  assert.equal((await done(section.job)).state, 'done');
  assert.equal((await shareables(lib, [folder])).items.find(it => it.path === nested.path).shared, 'rain-night');
  assert.equal((await shareables(lib, [folder + '/Night'])).items[0].shared, 'night-single');
});

test('a pack\'s cover is the picture its maker chose, else its first video\'s poster; what it is in the Community is said', async (t) => {
  const { lib } = fixture(t);
  let asked = [];
  const cloud = service({ 'POST /v1/community/submissions': (call) => { asked.push(call.body); return { submission: { id: 'sub-3', state: 'uploading', title: 'Rain', items: [], createdAt: '2026-11-29T12:00:00.000Z', updatedAt: '2026-11-29T12:00:00.000Z' }, uploads: [] }; },
    'POST /v1/community/submissions/sub-3/commit': { submission: { id: 'sub-3', state: 'approved', title: 'Rain', items: [], createdAt: '2026-11-29T12:00:00.000Z', updatedAt: '2026-11-29T12:00:00.000Z' } } });
  const share = (pack, more = {}) => startShare(lib, {
    language: 'en', agreed: true, ...more,
    items: [
      { path: 'saved/Rain/Rain Window.mp4', name: 'window', title: 'Rain window', about: 'Rain running down a window.', source: { kind: 'own' } },
      { path: 'saved/Rain/水洼.png', name: 'puddle', title: 'Puddle', about: 'A puddle with the sky in it.', source: { kind: 'own' } },
    ],
    pack,
  }, { fetch: cloud.get });
  await done((await share({ name: 'rain', title: 'Rain', about: 'Rain on glass and puddles.', cover: 'saved/Rain/水洼.png' }, { category: 'media' })).job);
  const [chosen] = asked;
  assert.notEqual(chosen.pack.cover.sha256, chosen.items[0].poster.sha256, 'the picture chosen, not the video\'s poster');
  assert.equal(chosen.category, 'media');
  assert.ok(!('coverPath' in chosen) && !('cover' in chosen.items[1]) && !('license' in chosen), 'CC0, as when nothing is said');
  /* a cover that is none of its things, and a kind that is none of the Community's: as if not said */
  asked = [];
  await done((await share({ name: 'rain', title: 'Rain', about: 'Rain on glass and puddles.', cover: 'saved/Rain/drip.wav' }, { category: 'poster' })).job);
  assert.equal(asked[0].pack.cover.sha256, asked[0].items[0].poster.sha256);
  assert.ok(!('category' in asked[0]));
});

test('a sticker goes with its size and a sound with its waveform (a WAV made an M4A first); its licence is said; a sticker pack has no cover', async (t) => {
  const { lib } = fixture(t);
  const asked = [];
  const sub = { id: 'sub-4', state: 'approved', title: 'Rain', items: [], createdAt: '2026-11-29T12:00:00.000Z', updatedAt: '2026-11-29T12:00:00.000Z' };
  /* the service asks for every file it is told of: each one's bytes are seen as uploaded */
  const cloud = service({
    'POST /v1/community/submissions': (call) => {
      asked.push(call.body);
      const files = call.body.items.flatMap((it) => [it.file, ...(it.poster ? [it.poster] : []), ...(it.wave ? [it.wave] : [])]);
      return { submission: { ...sub, state: 'uploading' }, uploads: files.map((f) => ({ sha256: f.sha256, url: `https://storage.test/${f.sha256}`, headers: {} })) };
    },
    'POST /v1/community/submissions/sub-4/commit': { submission: sub },
  });
  const one = (path, more = {}) => ({ path, name: 'one', title: 'One', about: 'One thing of the library to share.', source: { kind: 'own' }, ...more });
  const share = async (body) => done((await startShare(lib, { language: 'en', agreed: true, ...body }, { fetch: cloud.get })).job);

  /* a sticker: its picture as it is, with its size in pixels; under CC BY; its pack's card shows its stickers, no cover */
  const stickers = await share({ category: 'sticker', license: 'CC-BY-4.0', items: [one('saved/Rain/水洼.png')], pack: { name: 'rain', title: 'Rain', about: 'Rain on glass and puddles.', cover: 'saved/Rain/水洼.png' } });
  assert.equal(stickers.state, 'done', stickers.error);
  const [sticker] = asked;
  assert.deepEqual([sticker.category, sticker.license, sticker.items[0].media, sticker.items[0].ext, sticker.items[0].w, sticker.items[0].h], ['sticker', 'CC-BY-4.0', 'image', 'png', 300, 200]);
  assert.ok(!('cover' in sticker.pack) && !('wave' in sticker.items[0]));
  assert.equal(sha(cloud.puts.get(`https://storage.test/${sticker.items[0].file.sha256}`).bytes), sha(readFileSync(join(lib, 'Rain', '水洼.png'))));

  /* a sound from a WAV: made an M4A, with its waveform as the Community's are drawn (a PNG, 960 × 80) */
  const sound = await share({ category: 'sound', items: [one('saved/Rain/drip.wav', { name: 'drip', title: 'Drip' })] });
  assert.equal(sound.state, 'done', sound.error);
  const drip = asked[1].items[0];
  assert.deepEqual([asked[1].category, asked[1].license, drip.media, drip.ext, drip.durationMs > 900, 'w' in drip], ['sound', undefined, 'audio', 'm4a', true, false]);
  const m4a = cloud.puts.get(`https://storage.test/${drip.file.sha256}`).bytes;
  assert.deepEqual([m4a.subarray(4, 8).toString('latin1'), m4a.length, sha(m4a)], ['ftyp', drip.file.bytes, drip.file.sha256]);
  const wave = cloud.puts.get(`https://storage.test/${drip.wave.sha256}`).bytes;
  assert.deepEqual([wave.subarray(1, 4).toString('latin1'), wave.readUInt32BE(16), wave.readUInt32BE(20), wave.length], ['PNG', 960, 80, drip.wave.bytes]);

  /* what a kind does not take fails the share, saying which; CC BY over a CC0 work from elsewhere is refused at once */
  for (const [kind, path] of [['sticker', 'saved/Rain/Rain Window.mp4'], ['music', 'saved/Rain/水洼.png']]) {
    const no = await share({ category: kind, items: [one(path)] });
    assert.deepEqual([no.state, no.code, no.item], ['failed', 'format', path], kind);
  }
  await assert.rejects(startShare(lib, { language: 'en', agreed: true, license: 'CC-BY-4.0', items: [one('saved/Rain/drip.wav', { source: { kind: 'cc0', url: 'https://example.com/drip' } })] }, { fetch: cloud.get }),
    (e) => e.status === 400 && e.extra.code === 'invalid');
  assert.equal(asked.length, 2, 'nothing more was sent');
});

test('a tutorial: its pictures kept here as JPEGs, then shared by their SHA-256 with its Markdown; one refused before anything is sent', async (t) => {
  const { lib } = fixture(t);
  const png = readFileSync(join(lib, 'Rain', '水洼.png'));
  const cover = await keepTutorialPicture(png);
  const kept = readFileSync(tutorialPictureFile(cover.id));
  assert.deepEqual([kept[0], kept[1], sha(kept)], [0xff, 0xd8, cover.id]);
  let asked;
  const cloud = service({
    'POST /v1/community/tutorials': (call) => { asked = call.body; return { submission: { id: 'sub-t', state: 'uploading', title: 'Beats', items: [], createdAt: '2026-11-24T12:00:00.000Z', updatedAt: '2026-11-24T12:00:00.000Z' }, uploads: [{ sha256: cover.id, url: `https://storage.test/staging/${cover.id}`, headers: {} }] }; },
    'POST /v1/community/submissions/sub-t/commit': { submission: { id: 'sub-t', state: 'approved', title: 'Beats', items: [], createdAt: '2026-11-24T12:00:00.000Z', updatedAt: '2026-11-24T12:00:00.000Z' } },
  });
  const body = '# Cutting on the beat\n\nFind the drums first, then cut where they hit.\n\n![x](pictures/puddle.jpg)\n';
  const request = { language: 'en', agreed: true, name: 'beat-cuts', title: 'Cutting on the beat', about: 'How to cut a film where the drums hit.', body, tags: ['editing'], license: 'CC-BY-4.0', cover: cover.id, pictures: [{ id: cover.id, as: 'pictures/puddle.jpg' }], film: 'example:mika/rain-night', notes: 'First.' };
  const { job } = await startTutorialShare(request, { fetch: cloud.get });
  const ended = await done(job);
  assert.deepEqual([ended.state, ended.submission.state], ['done', 'approved']);
  assert.deepEqual([asked.cover, asked.pictures, asked.license, asked.film, asked.notes, 'id' in asked.cover], [{ bytes: kept.length, sha256: cover.id }, [{ path: 'pictures/puddle.jpg', bytes: kept.length, sha256: cover.id }], 'CC-BY-4.0', 'example:mika/rain-night', 'First.', false]);
  assert.ok(cloud.puts.get(`https://storage.test/staging/${cover.id}`).bytes.equals(kept));
  /* not well formed: refused here, nothing sent */
  const never = { fetch: async () => { throw new Error('nothing is sent'); } };
  /* a post may be short, but never without its title, nor with a line about it longer than 300 */
  await assert.rejects(startTutorialShare({ ...request, title: ' ' }, never), (e) => e.status === 400);
  await assert.rejects(startTutorialShare({ ...request, about: 'x'.repeat(301) }, never), (e) => e.status === 400);
  await assert.rejects(startTutorialShare({ ...request, pictures: [{ id: cover.id, as: '../escape.jpg' }] }, never), (e) => e.status === 400);
});

test('an article from the editor: a clip kept as it came, shared with its blocks and its sort; a file of another kind refused', async (t) => {
  const { lib } = fixture(t);
  const cover = await keepTutorialPicture(readFileSync(join(lib, 'Rain', '水洼.png')));
  const mp4 = readFileSync(join(lib, 'Rain', 'Rain Window.mp4'));
  const clip = await keepTutorialMedia([mp4.subarray(0, 1000), mp4.subarray(1000)], { name: 'Rain Window.mp4', type: 'video/mp4' });
  assert.deepEqual([clip.ext, clip.bytes, clip.id, readFileSync(tutorialMediaFile(`${clip.id}.mp4`)).equals(mp4)], ['mp4', mp4.length, sha(mp4), true]);
  await assert.rejects(keepTutorialMedia([Buffer.from('x')], { name: 'notes.txt', type: 'text/plain' }), (e) => e.status === 400);
  let asked;
  const cloud = service({
    'POST /v1/community/tutorials': (call) => { asked = call.body; return { submission: { id: 'sub-a', state: 'uploading', title: 'Rain', items: [], createdAt: '2026-11-29T12:00:00.000Z', updatedAt: '2026-11-29T12:00:00.000Z' }, uploads: [{ sha256: clip.id, url: `https://storage.test/staging/${clip.id}`, headers: {} }] }; },
    'POST /v1/community/submissions/sub-a/commit': { submission: { id: 'sub-a', state: 'approved', title: 'Rain', items: [], createdAt: '2026-11-29T12:00:00.000Z', updatedAt: '2026-11-29T12:00:00.000Z' } },
  });
  const doc = { v: 1, blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rain on the window, then the street.', styles: {} }] }, { type: 'video', props: { url: `pictures/${clip.id}.mp4` } }] };
  const request = { language: 'en', agreed: true, name: 'rain-window', title: 'Rain on the window', about: 'How the rain shot was made.', body: `Rain on the window, then the street, all in one shot.\n\n![](pictures/${clip.id}.mp4)`,
    tags: [], license: 'CC0-1.0', cover: cover.id, pictures: [{ id: clip.id, as: `pictures/${clip.id}.mp4` }], type: 'making-of', doc };
  const { job } = await startTutorialShare(request, { fetch: cloud.get });
  assert.equal((await done(job)).state, 'done');
  assert.deepEqual([asked.type, asked.doc, asked.pictures], ['making-of', doc, [{ path: `pictures/${clip.id}.mp4`, bytes: mp4.length, sha256: clip.id }]]);
  assert.ok(cloud.puts.get(`https://storage.test/staging/${clip.id}`).bytes.equals(mp4));
});

test('where a clip or a photo was taken goes with none of what is shared: a clip of the library, one in an article, a skill\'s picture; the person\'s own files keep it', async (t) => {
  const { lib } = fixture(t);
  const place = '+12.3456-140.6543+010.000/';
  const file = join(lib, 'Rain', 'Rain Window.mp4'), plain = join(lib, 'Rain', 'plain.mp4');
  copyFileSync(file, plain);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', plain, '-c', 'copy', '-f', 'mov', '-metadata', `location=${place}`, file]);
  rmSync(plain);
  const clip = readFileSync(file);
  assert.ok(clip.includes('12.3456'));
  const picture = await pictureOf(join(lib, 'Rain', '水洼.png'), 'image', 0);
  /* a photo as a phone writes it: EXIF of one note, the place, naming a latitude */
  const exif = Buffer.from(`Exif\0\0MM\0*\0\0\0\x08\0\x01\x88\x25\0\x04\0\0\0\x01\0\0\0\x1a\0\0\0\0\0\x02\0\x01\0\x02\0\0\0\x02N\0\0\0\0\x02\0\x05\0\0\0\x03\0\0\0\x38\0\0\0\0\0\0\0\x0c\0\0\0\x01\0\0\0\x14\0\0\0\x01\0\0\0\x2c\0\0\0\x01`, 'latin1');
  const photo = Buffer.concat([picture.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, picture.subarray(2)]);
  const folder = mkdtempSync(join(tmpdir(), 'of-code-place-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: rain\ndescription: Rain\n---\n\nRain.\n');
  writeFileSync(join(folder, 'example.jpg'), photo);
  const pictured = await pictureOf(join(folder, 'example.jpg'), 'image', 0);
  assert.ok(!pictured.includes('Exif'), 'a picture drawn anew says nothing of it');

  const sent = [];
  const begin = (id, files) => (call) => {
    const all = files(call.body);
    sent.push(...all);
    return { submission: { id, state: 'uploading' }, uploads: all.map((f) => ({ sha256: f.sha256, url: `https://storage.test/staging/${f.sha256}`, headers: { 'content-length': String(f.bytes) } })) };
  };
  const cloud = service({
    'POST /v1/community/submissions': begin('m', (body) => [body.items[0].file, body.items[0].poster]),
    'POST /v1/community/tutorials': begin('a', (body) => body.pictures),
    'POST /v1/community/code': begin('c', (body) => body.from.files),
    ...Object.fromEntries(['m', 'a', 'c'].map((id) => [`POST /v1/community/submissions/${id}/commit`, { submission: { id, state: 'reviewing' } }])),
  });
  const kept = await keepTutorialMedia([clip], { name: 'Rain Window.mp4', type: 'video/mp4' });
  const jobs = [
    await startShare(lib, { language: 'en', agreed: true, items: [{ path: 'saved/Rain/Rain Window.mp4', name: 'rain-window', title: 'Rain', about: 'Rain on a window at night.', source: { kind: 'own' } }] }, { fetch: cloud.get }),
    await startTutorialShare({ language: 'en', agreed: true, name: 'rain', title: 'Rain', body: 'Rain.', pictures: [{ id: kept.id, as: `pictures/${kept.id}.mp4` }] }, { fetch: cloud.get }),
    await startCodeShare({ language: 'en', agreed: true, kind: 'skill', name: 'rain', title: 'Rain', about: 'Rain on a window at night.', from: { kind: 'folder', folder } }, { fetch: cloud.get }),
  ];
  for (const { job } of jobs) { const ended = await done(job); assert.deepEqual([ended.state, ended.error], ['done', undefined]); }
  assert.deepEqual(sent.map((f) => f.path ?? '').sort(), ['', '', 'SKILL.md', 'example.jpg', `pictures/${kept.id}.mp4`]);
  for (const { sha256, bytes } of sent) {
    const went = cloud.puts.get(`https://storage.test/staging/${sha256}`).bytes;
    assert.deepEqual([went.length, sha(went)], [bytes, sha256]);
    assert.ok(!went.includes('12.3456') && !went.includes('\x88\x25', 0, 'latin1'));
  }
  const inArticle = sent.find((f) => f.path?.startsWith('pictures/'));
  assert.ok(sent.some((f) => !f.path && f.bytes === clip.length && f.sha256 === inArticle.sha256), 'the same clip comes out the same');
  assert.ok(readFileSync(file).equals(clip) && readFileSync(join(folder, 'example.jpg')).equals(photo));
  assert.ok(readFileSync(tutorialMediaFile(`${kept.id}.mp4`)).equals(clip));
});

test('my works: submissions grouped by what they share; listed with a newer one in review, one to change with its reason, one taken back', async (t) => {
  fixture(t);
  const at = (d) => `2026-11-2${d}T12:00:00.000Z`;
  const sub = (id, state, d, more) => ({ id, state, title: 'x', items: [], createdAt: at(d), updatedAt: at(d), ...more });
  const film = (v) => ({ film: { id: 'films/mika/rain', title: 'Rain', version: v } });
  const cloud = service({
    'GET /v1/community/submissions?items=first': { submissions: [
      sub('f1', 'approved', 1, film(1)), sub('f2', 'reviewing', 3, film(2)),
      sub('t1', 'declined', 2, { tutorial: { id: 'tutorials/mika/beats', title: 'Beats', version: 1 }, note: 'Say where the music is from.' }),
      sub('p1', 'withdrawn', 1, { items: [{ id: 'media/mika-dawn', title: 'Dawn', version: 1 }], itemCount: 12, pack: { id: 'packs/mika-skies', title: 'Skies' } }),
    ] },
    'GET /v1/community/social': { items: { 'example:mika/rain': { likes: 7, comments: 2 } } },
  });
  const { works } = await myWorks({ fetch: cloud.get });
  /* a pack's count is what the service says it holds, not the one item a list carries */
  assert.equal(works.find((w) => w.key === 'packs/mika-skies')?.items, 12);
  assert.deepEqual(works.map((w) => [w.key, w.kind, w.state, w.pending, w.note, w.version, w.likes, w.entry, w.versions.length]), [
    ['films/mika/rain', 'film', 'listed', 'reviewing', null, 1, 7, 'example:mika/rain', 2],
    ['tutorials/mika/beats', 'tutorial', 'changes', null, 'Say where the music is from.', 1, 0, null, 1],
    ['packs/mika-skies', 'pack', 'withdrawn', null, null, 1, 0, 'pack:mika/mika-skies', 1],
  ]);
});

test('my works: the first item identifies file packs, subjects and materials before review', async (t) => {
  fixture(t);
  const asset = (id, pack, item) => ({
    id, state: 'reviewing', title: 'Same title', createdAt: '2026-12-01', updatedAt: '2026-12-01',
    ...(pack ? { pack: { id: 'packs/mika-' + pack } } : {}), items: [{ id: item, version: 1 }],
  });
  const cloud = service({
    'GET /v1/community/submissions?items=first': { submissions: [
      asset('a', 'city', 'media/mika-dawn'),
      asset('b', 'studio-subject-lin', 'media/mika-studio-subject-lin-01'),
      asset('c', 'subject-study', 'media/mika-landscape'),
      asset('d', 'river', 'music/mika-waves'),
      asset('e', null, 'sound/mika-drop'),
      { ...asset('f', 'studio-lin', 'media/mika-studio-lin-01'), by: 'mika_studio', category: 'subject', subjectKind: 'avatar', state: 'approved' },
      { ...asset('g', 'studio-subject-study', 'media/mika-studio-subject-study-01'), by: 'mika_studio', category: 'media', mediaKinds: ['video', 'audio'], itemCount: 2 },
      { ...asset('h', 'subject-logo', 'media/mika-subject-logo-01'), category: 'subject', subjectKind: 'brand' },
      { ...asset('i', 'photo', 'media/mika-photo'), category: 'media', mediaKinds: ['image'], state: 'approved' },
    ] },
    'GET /v1/community/social': { items: {} },
  });
  const { works } = await myWorks({ fetch: cloud.get });
  assert.deepEqual(Object.fromEntries(works.map(w => [w.latest, w.category])), {
    a: 'media', b: 'subject', c: 'media', d: 'music', e: 'sound', f: 'subject', g: 'media', h: 'subject', i: 'media',
  });
  assert.deepEqual(Object.fromEntries(works.filter(w => w.subjectKind).map(w => [w.latest, w.subjectKind])), { f: 'avatar', h: 'brand' });
  assert.deepEqual(Object.fromEntries(works.filter(w => w.mediaKinds).map(w => [w.latest, w.mediaKinds])), { g: ['video', 'audio'], i: ['image'] });
  assert.equal(works.find(w => w.latest === 'f')?.entry, 'pack:mika_studio/mika-studio-lin');
  assert.equal(works.filter(w => w.state === 'reviewing').every(w => w.entry === null), true);
});

test('my works: material categories stay separate from the three tool kinds', async t => {
  fixture(t);
  const materials = ['template', 'text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'];
  const tools = ['skill', 'workbench', 'connector'];
  const base = { state: 'approved', createdAt: '2026-12-01', updatedAt: '2026-12-01' };
  const cloud = service({
    'GET /v1/community/submissions?items=first': { submissions: [
      ...materials.map(category => ({ ...base, id: category, title: category, category, items: [{ id: category + '/mika-day', version: 1 }] })),
      ...tools.map(kind => ({ ...base, id: kind, title: kind, code: { id: 'skill:mika/' + kind, kind, version: 1 }, items: [] })),
    ] },
    'GET /v1/community/social': { items: {} },
  });
  const { works } = await myWorks({ fetch: cloud.get });
  assert.deepEqual(works.filter(w => w.kind === 'media').map(w => w.category).sort(), materials.sort());
  assert.deepEqual(works.filter(w => !w.category).map(w => w.kind).sort(), tools.sort());
  assert.ok(works.every(w => !w.subjectKind && !w.mediaKinds));
});

test('a picture for the account: made square and small, uploaded when the Community lacks it, then the profile\'s', async (t) => {
  const { lib } = fixture(t);
  const png = readFileSync(join(lib, 'Rain', '水洼.png'));
  let asked;
  const cloud = service({
    'POST /v1/community/profile/avatar': (call) => { asked = call.body; return { upload: { sha256: call.body.sha256, url: `https://storage.test/staging/${call.body.sha256}`, headers: {} } }; },
    'POST /v1/community/profile/avatar/commit': (call) => ({ profile: { name: 'mika', avatar: `https://openfilm.dev/library/community/v1/blobs/${call.body.sha256}` } }),
    'DELETE /v1/community/profile/avatar': { profile: { name: 'mika', avatar: null } },
  });
  const profile = await setAvatar(png, { fetch: cloud.get });
  const sent = cloud.puts.get(`https://storage.test/staging/${asked.sha256}`).bytes;
  assert.deepEqual([sent[0], sent[1], sha(sent), sent.length, profile.avatar.endsWith(asked.sha256)], [0xff, 0xd8, asked.sha256, asked.bytes, true]);
  assert.equal((await removeAvatar({ fetch: cloud.get })).avatar, null);
  await assert.rejects(setAvatar(new Uint8Array([1, 2, 3]), { fetch: cloud.get }), (e) => e.status === 422);
});

test('views of films and posts are sent on with the entries alone, no key; anything else is not; OPENFILM_NO_STATS sends none', async (t) => {
  const before = process.env.OPENFILM_API_URL;
  t.after(() => { if (before === undefined) delete process.env.OPENFILM_API_URL; else process.env.OPENFILM_API_URL = before; });
  process.env.OPENFILM_API_URL = 'https://service.test';
  const cloud = service({ 'POST /v1/community/views': new Response(null, { status: 204 }) });
  await sendViews({ ids: ['example:openfilm/one-prompt', 'tutorial:mika/hello', 'skill:openfilm/replicate', 'not an entry', 7] }, { fetch: cloud.get });
  assert.deepEqual(cloud.calls.map((c) => [c.what, c.authorization, c.body]), [['POST /v1/community/views', null, { ids: ['example:openfilm/one-prompt', 'tutorial:mika/hello'] }]]);
  await sendViews({ ids: ['skill:openfilm/replicate'] }, { fetch: cloud.get });
  await sendViews(null, { fetch: cloud.get });
  assert.equal(cloud.calls.length, 1, 'nothing to count: nothing sent');
  /* a service from before views: let go, nothing thrown */
  await sendViews({ ids: ['tutorial:mika/hello'] }, { fetch: service({}).get });
  process.env.OPENFILM_NO_STATS = '1';
  try { await sendViews({ ids: ['tutorial:mika/hello'] }, { fetch: cloud.get }); } finally { delete process.env.OPENFILM_NO_STATS; }
  assert.equal(cloud.calls.length, 1);
});

test('several people\'s pages are read in one ask from the page, each once however often it is asked for meanwhile', async (t) => {
  fixture(t);
  const lin = { name: 'lin', displayName: 'Lin', bio: '', avatar: null, since: '2026-11-01T00:00:00.000Z' };
  const wen = { name: 'wen', displayName: 'Wen', bio: '', avatar: null, since: '2026-11-02T00:00:00.000Z' };
  const cloud = service({ 'GET /v1/community/profiles/lin': { profile: lin }, 'GET /v1/community/profiles/wen': { profile: wen } });
  const [both, again] = await Promise.all([
    readPublicProfiles(['lin', '@Wen', 'nobody-here', 'Not A Name', 'lin'], { fetch: cloud.get, now: Date.now() + 1_800_000 }),
    readPublicProfile('wen', { fetch: cloud.get, now: Date.now() + 1_800_000 }),
  ]);
  assert.deepEqual(both, { profiles: { lin, wen, 'nobody-here': null }, unreached: [] });
  assert.deepEqual(again, { profile: wen, reached: true });
  assert.deepEqual(cloud.calls.map((c) => c.what).sort(), ['GET /v1/community/profiles/lin', 'GET /v1/community/profiles/nobody-here', 'GET /v1/community/profiles/wen']);
  /* one the service does not answer now: said so, with what was read before */
  const off = await readPublicProfiles(['lin', 'tao'], { fetch: /** @type {any} */ (() => Promise.reject(new Error('offline'))), now: Date.now() + 3_600_000 });
  assert.deepEqual(off, { profiles: { lin, tao: null }, unreached: ['lin', 'tao'] });
});

test('what a try of an upload counted is taken back once it fails, and nothing read of it later is counted', async () => {
  let sent = 0;
  const chunks = [new Uint8Array(4), new Uint8Array(6), new Uint8Array(10)];
  const counted = countedBody(new ReadableStream({ pull(c) { const next = chunks.shift(); if (next) c.enqueue(next); else c.close(); } }), (n) => { sent += n; });
  const reader = counted.body.getReader();
  await reader.read();
  assert.equal(sent, 4);
  counted.drop();
  assert.equal(sent, 0);
  /* what fetch reads of a body it gave up on: not counted, and the file read no further */
  await assert.rejects(reader.read());
  assert.equal(sent, 0);
  counted.drop();
  assert.equal(sent, 0);
});

test('a file whose upload is cut off half way, then answered at once with an error, is counted as sent once (335 MB / 190 MB)', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-put-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const size = 4 * 1024 * 1024;
  const file = join(dir, 'film.mp4');
  writeFileSync(file, Buffer.alloc(size, 7));
  let tries = 0;
  let whole = 0;
  const server = createServer((req, res) => {
    const at = tries++;
    /* the second try answered before its body is read, as a storage that refuses it does, the body still going */
    if (at === 1) { res.statusCode = 500; res.end(); req.resume(); return; }
    let got = 0;
    req.on('data', (chunk) => { got += chunk.length; if (at === 0 && got > size / 2) req.socket.destroy(); });
    req.on('end', () => { whole = got; res.end(); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  let sent = 0;
  await put({ url: `http://127.0.0.1:${address.port}/x`, headers: { 'content-length': String(size) } }, { abs: file }, fetch, (n) => { sent += n; });
  assert.equal(tries, 3);
  assert.equal(whole, size);
  assert.equal(sent, size);
  /* what fetch still read of the tries it gave up on, after: not counted either */
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sent, size);
});

test('a look for words goes as its variables, from its file or kept with none; what the Community takes is asked of it', async (t) => {
  const { lib } = fixture(t);
  const asked = [];
  const sub = { id: 'sub-9', state: 'approved', title: 'Neon', items: [], createdAt: '2026-12-25T12:00:00.000Z', updatedAt: '2026-12-25T12:00:00.000Z' };
  const cloud = service({
    'POST /v1/community/submissions': (call) => { asked.push(call.body); return { submission: { ...sub, state: 'uploading' }, uploads: call.body.items.map((it) => ({ sha256: it.file.sha256, url: `https://storage.test/${it.file.sha256}`, headers: {} })) }; },
    'POST /v1/community/submissions/sub-9/commit': { submission: sub },
    'GET /v1/community/share-kinds': { categories: ['media', 'text', 'something-new'] },
  });
  mkdirSync(join(lib, 'OpenFilm Packs', 'Looks'), { recursive: true });
  const vars = { '--color': '#fff', '--shadow': '0 0 .3em #f0f' };
  const path = 'saved/OpenFilm Packs/Looks/Neon.json';
  writeFileSync(join(lib, 'OpenFilm Packs', 'Looks', 'Neon.json'), JSON.stringify({ vars }));
  writeFileSync(join(lib, 'OpenFilm Packs', 'Looks', 'Ink.html'), '<p>no film</p>');
  assert.deepEqual((await shareables(lib, [path], 'text')).items.map((it) => [it.media, it.problem]), [['style', undefined]]);
  assert.deepEqual((await shareables(lib, ['saved/OpenFilm Packs/Looks/Ink.html'], 'effect')).items.map((it) => it.problem), ['no-film']);
  const share = async (item, category = 'text') => done((await startShare(lib, { language: 'en', agreed: true, category, items: [{ name: 'neon', title: 'Neon', about: 'A look for words with a pink glow.', source: { kind: 'own' }, ...item }] }, { fetch: cloud.get })).job);
  const sent = await share({ path });
  assert.equal(sent.state, 'done', sent.error);
  const [{ category, items: [look] }] = asked;
  assert.deepEqual([category, look.media, look.ext, look.durationMs, look.vars, 'path' in look, 'abs' in look], ['text', 'style', 'json', 0, vars, false, false]);
  assert.deepEqual(JSON.parse(cloud.puts.get(`https://storage.test/${look.file.sha256}`).bytes.toString('utf8')), { vars });
  assert.equal((await shareables(lib, [path], 'text')).items[0].shared, 'neon');
  /* kept on this computer, with no file of its own */
  assert.equal((await share({ path: '', vars, name: 'look-a1' })).state, 'done');
  assert.deepEqual([asked[1].items[0].vars, asked[1].items[0].name, asked[1].items[0].file], [vars, 'look-a1', look.file]);
  assert.deepEqual([(await share({ path: 'saved/OpenFilm Packs/Looks/Ink.html' }, 'effect')).code, asked.length], ['format', 2]);
  await assert.rejects(startShare(lib, { language: 'en', agreed: true, category: 'filter', items: [{ path: '', vars, name: 'a', title: 'A', about: 'Nothing with no file.', source: { kind: 'own' } }] }, { fetch: cloud.get }), { status: 400 });

  assert.deepEqual(await shareKinds({ fetch: cloud.get }), { takes: ['media', 'text'] });
  const before = service({ 'GET /v1/community/share-kinds': Response.json({ message: 'Cannot GET /v1/community/share-kinds' }, { status: 404 }) });
  assert.deepEqual(await shareKinds({ fetch: before.get }), { takes: ['media', 'sticker', 'music', 'sound'] });
});
