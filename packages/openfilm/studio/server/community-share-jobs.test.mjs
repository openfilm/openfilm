import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RESUME_WITHIN_MS, cancelShare, failed, holdShares, myWorks, newJob, putShareAway, resumeShares, sha256OfFile, shareAgain, shareJob, shareJobs, startCodeShare } from './community-share.mjs';
import { HttpError, asking } from './http.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** An account signed in, OpenFilm's service at a test address, and a skill's folder. */
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'of-share-jobs-'));
  const vars = ['OPENFILM_HOME', 'OPENFILM_SAVED', 'OPENFILM_API_URL', 'OPENFILM_API_KEY'];
  const before = new Map(vars.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of before) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.OPENFILM_HOME = join(dir, 'home');
  process.env.OPENFILM_SAVED = join(dir, 'Saved');
  process.env.OPENFILM_API_URL = 'https://service.test';
  process.env.OPENFILM_API_KEY = 'ofk_test_key';
  const folder = join(dir, 'beat');
  mkdirSync(join(folder, 'scripts'), { recursive: true });
  const brief = '---\nname: beat\ndescription: Cuts on the beat\n---\n\nFind the beats.\n';
  const script = 'export const beats = () => 4;\n';
  writeFileSync(join(folder, 'SKILL.md'), brief);
  writeFileSync(join(folder, 'scripts', 'beats.mjs'), script);
  return { dir, folder, script };
}

/** OpenFilm's service as the share meets it: answers by `METHOD path` (a function answers each call), keeping each upload. */
function service(answers) {
  const calls = [];
  const puts = [];
  const get = async (url, init = {}) => {
    const at = String(url);
    if (at.startsWith('https://storage.test/')) {
      puts.push({ at, bytes: Buffer.from(await new Response(init.body).arrayBuffer()) });
      return new Response(null, { status: 200 });
    }
    const what = `${init.method ?? 'GET'} ${at.replace('https://service.test', '')}`;
    calls.push(what);
    const answer = await (typeof answers[what] === 'function' ? answers[what]() : answers[what]);
    if (!answer) return Response.json({ error: 'invalid_request', message: 'not here' }, { status: 404 });
    return answer instanceof Response ? answer : Response.json(answer);
  };
  return { calls, puts, get };
}

const ended = async (id) => {
  for (let i = 0; i < 400; i += 1) {
    const job = shareJob(id);
    if (job?.state === 'done' || job?.state === 'failed') return job;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('the share did not end');
};

const words = { language: 'en', agreed: true, kind: 'skill', name: 'beat', title: 'Beat Cut', about: 'Cuts a film on the beat of its music.' };

test('a share says what it is and when; listed while on its way, failed until put away, done for a while', async (t) => {
  const { folder, script } = fixture(t);
  let commits = 0;
  const cloud = service({
    'POST /v1/community/code': () => ({ submission: { id: `u${commits + 1}`, state: 'uploading' }, uploads: commits ? [] : [{ sha256: sha(script), url: 'https://storage.test/script', headers: {} }] }),
    /* the first hand-over breaks off; the next goes */
    'POST /v1/community/submissions/u1/commit': () => { commits += 1; return Response.json({ error: 'upload_missing', message: 'Some files are not uploaded yet, or not whole.' }, { status: 409 }); },
    'POST /v1/community/submissions/u2/commit': { submission: { id: 'u2', state: 'reviewing' } },
  });
  const started = Date.now();
  const { job: first } = await startCodeShare({ ...words, from: { kind: 'folder', folder } }, { fetch: cloud.get });
  const failed = await ended(first);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.code, 'upload_missing');
  assert.deepEqual([failed.kind, failed.title, failed.files, failed.read], ['code', 'Beat Cut', 2, 2]);
  assert.ok(failed.began >= started && failed.ended >= failed.began);
  assert.equal('doing' in failed, false);
  assert.equal('at' in failed, false);
  assert.deepEqual(shareJobs().filter((j) => j.id === first).map((j) => j.state), ['failed']);
  assert.equal(cloud.puts.length, 1);

  /* begun again as it was asked: what the service has is not sent again; the one that failed leaves the list */
  await assert.rejects(shareAgain('nobody'), (e) => e.status === 404);
  const { job: second } = await shareAgain(first);
  assert.notEqual(second, first);
  const done = await ended(second);
  assert.deepEqual([done.state, done.submission?.state, done.kind, done.title], ['done', 'reviewing', 'code', 'Beat Cut']);
  assert.equal(cloud.puts.length, 1);
  assert.deepEqual(shareJobs().filter((j) => j.id === first || j.id === second).map((j) => [j.id, j.state]), [[second, 'done']]);
  await assert.rejects(shareAgain(second), (e) => e.status === 409);

  /* done, listed a while (each window's sidebar hears it ended), and gone once put away */
  assert.equal(putShareAway(second).state, 'done');
  assert.equal(shareJobs().some((j) => j.id === second), false);
  assert.throws(() => putShareAway('nobody'), (e) => e.status === 404);
});

test('a share on its way is not put away, and is listed first', async (t) => {
  const { folder } = fixture(t);
  let answer = () => {};
  const cloud = service({ 'POST /v1/community/code': () => new Promise((r) => { answer = r; }) });
  const { job } = await startCodeShare({ ...words, from: { kind: 'folder', folder } }, { fetch: cloud.get });
  for (let i = 0; i < 200 && shareJob(job)?.doing !== 'asking'; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(shareJob(job)?.doing, 'asking');
  assert.equal(shareJobs()[0]?.id, job);
  assert.equal(putShareAway(job).state, 'preparing');
  assert.equal(shareJobs()[0]?.id, job);
  answer(Response.json({ submission: { id: 'x', state: 'reviewing' }, uploads: [] }, { status: 200 }));
  await ended(job);
});

test('a share cancelled on its way stops its uploads, leaves the list and takes back what the service was told; one being handed over is not stopped', async (t) => {
  const { folder, script } = fixture(t);
  const calls = [];
  let uploading = () => {};
  const upload = new Promise((r) => { uploading = r; });
  let stopped = false;
  let handed = () => {};
  const get = async (url, init = {}) => {
    const at = String(url);
    if (at.startsWith('https://storage.test/')) {
      uploading();
      /* an upload that goes on until it is stopped */
      return new Promise((_, reject) => {
        const stop = () => { stopped = true; reject(new DOMException('stopped', 'AbortError')); };
        if (init.signal?.aborted) stop(); else init.signal?.addEventListener('abort', stop, { once: true });
      });
    }
    const what = `${init.method ?? 'GET'} ${at.replace('https://service.test', '')}`;
    calls.push(what);
    if (what === 'POST /v1/community/code') return Response.json({ submission: { id: 'c1', state: 'uploading' }, uploads: [{ sha256: sha(script), url: 'https://storage.test/script', headers: {} }] });
    if (what === 'POST /v1/community/submissions/c1/withdraw') return Response.json({ submission: { id: 'c1', state: 'withdrawn' } });
    return Response.json({ error: 'invalid_request', message: 'not here' }, { status: 404 });
  };
  const { job } = await startCodeShare({ ...words, from: { kind: 'folder', folder } }, { fetch: get });
  await upload;
  assert.equal(shareJob(job)?.state, 'uploading');
  const cancelled = cancelShare(job, { fetch: get });
  assert.equal(cancelled.state, 'cancelled');
  for (let i = 0; i < 300 && !(stopped && calls.includes('POST /v1/community/submissions/c1/withdraw')); i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(stopped, 'its upload stopped');
  assert.ok(calls.includes('POST /v1/community/submissions/c1/withdraw'), 'the submission waiting for its files taken back');
  assert.equal(calls.includes('POST /v1/community/submissions/c1/commit'), false, 'never handed over');
  /* its work stopping is not a failure, and it is gone from the list; it is not begun again */
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(shareJob(job)?.state, 'cancelled');
  assert.equal(shareJobs().some((j) => j.id === job), false);
  await assert.rejects(shareAgain(job), (e) => e.status === 404);
  assert.throws(() => cancelShare('nobody'), (e) => e.status === 404);

  /* one being handed over: the Community may have it already, so it goes on */
  const second = service({
    'POST /v1/community/code': { submission: { id: 'c2', state: 'uploading' }, uploads: [] },
    'POST /v1/community/submissions/c2/commit': () => new Promise((r) => { handed = () => r({ submission: { id: 'c2', state: 'reviewing' } }); }),
  });
  const { job: other } = await startCodeShare({ ...words, from: { kind: 'folder', folder } }, { fetch: second.get });
  for (let i = 0; i < 300 && shareJob(other)?.state !== 'handing'; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.throws(() => cancelShare(other), (e) => e.status === 409 && e.extra?.code === 'handing');
  handed();
  assert.equal((await ended(other)).state, 'done');
  assert.throws(() => cancelShare(other), (e) => e.status === 409 && e.extra?.code === 'done');
});

test('a file\'s SHA-256 is known again while it is as it was, read anew once it changes', async (t) => {
  const { dir } = fixture(t);
  const file = join(dir, 'clip.bin');
  writeFileSync(file, 'aaaa');
  /* a time to the millisecond, as utimes writes it */
  const mtime = new Date(Math.floor(statSync(file).mtimeMs) - 60_000);
  utimesSync(file, mtime, mtime);
  assert.equal(await sha256OfFile(file), sha('aaaa'));
  /* A replacement of the same size can keep the old modification date. The change time must invalidate it. */
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(file, 'bbbb');
  utimesSync(file, mtime, mtime);
  assert.equal(await sha256OfFile(file), sha('bbbb'));
  /* written since: read again */
  utimesSync(file, mtime, new Date(mtime.getTime() + 5000));
  assert.equal(await sha256OfFile(file), sha('bbbb'));
});

const until = async (what, ok) => {
  for (let i = 0; i < 400; i += 1) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error(`waited for ${what}`);
};

test('a share on its way is kept as the request that began it until it ends; Studio started again begins it again, its account\'s only', async (t) => {
  const { folder } = fixture(t);
  const kept = join(process.env.OPENFILM_HOME, 'shares');
  const at = (id) => join(kept, `${id}.json`);
  const body = { ...words, from: { kind: 'folder', folder } };
  const asked = (get) => asking.run({ method: 'POST', path: '/api/community/share/skill', body }, () => startCodeShare(body, { fetch: get }));
  let answer = () => {};
  const cloud = service({
    'POST /v1/community/code': () => new Promise((r) => { answer = r; }),
    'POST /v1/community/submissions/k1/commit': { submission: { id: 'k1', state: 'reviewing' } },
  });
  const { job } = await asked(cloud.get);
  await until('its request kept', () => existsSync(at(job)));
  const record = JSON.parse(readFileSync(at(job), 'utf8'));
  assert.deepEqual([record.path, record.body], ['/api/community/share/skill', body]);
  /* whose account it was, not the key */
  assert.equal(record.account, sha('ofk_test_key').slice(0, 16));
  assert.equal(readFileSync(at(job), 'utf8').includes('ofk_test_key'), false);
  /* its request is kept as it begins, before it reads its files: answered once it has asked the service (an answer
     before that went nowhere, and on a busy computer the share then waited for good) */
  await until('the service asked', () => shareJob(job)?.doing === 'asking');
  assert.equal(await resumeShares(async () => assert.fail('a live upload must not be replayed by startup recovery')), 0);
  assert.ok(existsSync(at(job)));
  answer(Response.json({ submission: { id: 'k1', state: 'uploading' }, uploads: [] }));
  assert.equal((await ended(job)).state, 'done');
  await until('its request let go', () => !existsSync(at(job)));

  /* one that fails is the person's to begin again, as it was asked: not begun again by itself */
  const refused = () => Response.json({ error: 'rate_limited', message: 'Later.' }, { status: 429 });
  let tries = 0;
  let answerAgain = () => {};
  const flaky = service({
    'POST /v1/community/code': () => (tries++ ? new Promise((r) => { answerAgain = r; }) : refused()),
    'POST /v1/community/submissions/k2/commit': { submission: { id: 'k2', state: 'reviewing' } },
  });
  const { job: broke } = await asked(flaky.get);
  assert.equal((await ended(broke)).state, 'failed');
  await until('the failed one let go', () => !existsSync(at(broke)));
  const { job: again } = await shareAgain(broke);
  await until('begun again, kept as first asked', () => existsSync(at(again)));
  assert.deepEqual(JSON.parse(readFileSync(at(again), 'utf8')).body, body);
  await until('the service asked again', () => shareJob(again)?.doing === 'asking');
  answerAgain(Response.json({ submission: { id: 'k2', state: 'uploading' }, uploads: [] }));
  assert.equal((await ended(again)).state, 'done');
  await until('done, let go', () => !existsSync(at(again)));
  const failing = service({ 'POST /v1/community/code': refused });

  /* one Studio cuts off as it stops is kept, its failing then not a failure of its own */
  holdShares();
  t.after(() => holdShares(false));
  const { job: cut } = await asked(failing.get);
  await ended(cut);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(existsSync(at(cut)));
  holdShares(false);

  /* started again: this account's begun again (each let go here), another's left for it, one too old or unreadable let go */
  const write = (name, record) => writeFileSync(join(kept, name), typeof record === 'string' ? record : JSON.stringify(record));
  write('theirs.json', { path: '/api/community/share', body: {}, account: 'someone-else-000', at: new Date().toISOString() });
  write('old.json', { path: '/api/community/share', body: {}, account: record.account, at: new Date(Date.now() - RESUME_WITHIN_MS - 1000).toISOString() });
  write('broken.json', '{');
  write('elsewhere.json', { path: 'https://example.test/x', body: {}, account: record.account, at: new Date().toISOString() });
  /* Studio not reached: kept for its next start */
  assert.equal(await resumeShares(async () => { throw new TypeError('fetch failed'); }), 0);
  assert.ok(existsSync(at(cut)));
  const posted = [];
  assert.equal(await resumeShares(async (path, sent) => { posted.push([path, sent]); }), 1);
  assert.deepEqual(posted, [['/api/community/share/skill', body]]);
  assert.deepEqual(readdirSync(kept), ['theirs.json']);
  /* refused (its project gone, say): let go */
  write('gone.json', { path: '/api/plugins/example/projects/gone/community/share', body: {}, account: record.account, at: new Date().toISOString() });
  assert.equal(await resumeShares(async () => { throw Object.assign(new Error('no such project'), { status: 404 }); }), 0);
  assert.ok(existsSync(join(kept, 'gone.json')), 'a plain error is not a refusal');
  const { HttpError } = await import('./http.mjs');
  assert.equal(await resumeShares(async () => { throw new HttpError(404, 'no such project'); }), 0);
  assert.deepEqual(readdirSync(kept), ['theirs.json']);
  /* none here at all: nothing asked */
  assert.equal(await resumeShares(async () => { throw new Error('not asked'); }), 0);
});

test('my works: a version whose files no share here is sending any more is interrupted, not uploading for good', async (t) => {
  const { folder } = fixture(t);
  const sub = (id, state, d, film) => ({ id, state, title: film.title, items: [], createdAt: `2026-12-1${d}T12:00:00.000Z`, updatedAt: `2026-12-1${d}T12:00:00.000Z`, film });
  const rain = (v) => ({ id: 'films/mika/rain', title: 'Rain', version: v });
  const wind = { id: 'films/mika/wind', title: 'Wind', version: 1 };
  let answer = () => {};
  let hand = () => {};
  const cloud = service({
    'GET /v1/community/submissions?items=first': { submissions: [sub('r1', 'approved', 0, rain(1)), sub('r2', 'uploading', 1, rain(2)), sub('w1', 'uploading', 2, wind)] },
    'GET /v1/community/social': { items: {} },
    'POST /v1/community/code': () => new Promise((r) => { answer = r; }),
    'POST /v1/community/submissions/w1/commit': () => new Promise((r) => { hand = () => r({ submission: { id: 'w1', state: 'reviewing' } }); }),
  });
  const states = async () => (await myWorks({ fetch: cloud.get })).works.map((w) => [w.key, w.state, w.pending]);
  assert.deepEqual(await states(), [['films/mika/wind', 'interrupted', null], ['films/mika/rain', 'listed', 'interrupted']]);
  /* a share getting ready may be any one's: none is said interrupted meanwhile */
  const { job } = await startCodeShare({ ...words, from: { kind: 'folder', folder } }, { fetch: cloud.get });
  await until('asking', () => shareJob(job)?.doing === 'asking');
  assert.deepEqual(await states(), [['films/mika/wind', 'uploading', null], ['films/mika/rain', 'listed', 'uploading']]);
  /* once it has its version, that one alone is being sent */
  answer(Response.json({ submission: { id: 'w1', state: 'uploading' }, uploads: [] }));
  await until('handing', () => shareJob(job)?.state === 'handing');
  assert.deepEqual(await states(), [['films/mika/wind', 'uploading', null], ['films/mika/rain', 'listed', 'interrupted']]);
  hand();
  await ended(job);
});

test('a share that fails for a full disk says so by its code, however the system or ffmpeg said it', () => {
  const as = (/** @type {unknown} */ e) => {
    const job = /** @type {import('./community-share.mjs').ShareJob} */ ({ state: 'preparing', sent: 0, total: 0 });
    failed(job, e);
    return job;
  };
  assert.equal(as(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })).code, 'disk-full');
  /* ffmpeg cutting a film for streaming (a Mac, Linux and Windows say it alike), and Windows' own words */
  assert.equal(as(new Error('[hls @ 0x7f8] av_interleaved_write_frame(): No space left on device Error writing trailer of v0/index.m3u8: No space left on device')).code, 'disk-full');
  assert.equal(as(new Error('There is not enough space on the disk.')).code, 'disk-full');
  /* a code given is kept; any other failure has none */
  assert.equal(as(new HttpError(422, 'It is more than a shared film may be. Share less of it.', { code: 'too-big' })).code, 'too-big');
  assert.equal(as(new Error('Conversion failed!')).code, undefined);
});

test('a share that failed stops what else of it was on its way, so the same share begun again does not share the connection with it', async (t) => {
  fixture(t);
  let stopped = false;
  const get = (/** @type {string} */ _url, /** @type {RequestInit} */ init = {}) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => { stopped = true; reject(new DOMException('stopped', 'AbortError')); }, { once: true });
  });
  const { job, get: send } = newJob('code', 'Beat Cut', async () => ({ job: 'again' }), /** @type {typeof fetch} */ (get));
  /* a file sent beside the one that failed */
  const beside = send('https://storage.test/other', { method: 'PUT' }).catch((e) => e);
  failed(job, new HttpError(502, 'A file could not be uploaded. Check your connection and share it again.', { code: 'network' }));
  await beside;
  assert.ok(stopped, 'the file beside it stopped');
  await assert.rejects(send('https://storage.test/next', { method: 'PUT' }), (e) => e instanceof HttpError && e.extra?.code === 'cancelled');
  assert.equal(job.state, 'failed');
  assert.equal(job.code, 'network');
});
