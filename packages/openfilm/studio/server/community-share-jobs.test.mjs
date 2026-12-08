import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cancelShare, putShareAway, sha256OfFile, shareAgain, shareJob, shareJobs, startCodeShare } from './community-share.mjs';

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
  /* the same size and time written: not read again (a share again does not read a gigabyte through anew) */
  writeFileSync(file, 'bbbb');
  utimesSync(file, mtime, mtime);
  assert.equal(await sha256OfFile(file), sha('aaaa'));
  /* written since: read again */
  utimesSync(file, mtime, new Date(mtime.getTime() + 5000));
  assert.equal(await sha256OfFile(file), sha('bbbb'));
});
