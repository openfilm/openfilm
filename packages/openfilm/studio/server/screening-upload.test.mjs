import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, open, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { accountId } from './accounts.mjs';
import { festivalRequest, screeningPreview } from './festival.mjs';
import { beginScreening, forgetScreeningPreview } from './screening-upload.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const key = 'test-key', owner = accountId(key);
async function movie(t, bytes = 'movie') {
  const dir = await mkdtemp(join(tmpdir(), 'of-screening-'));
  t.after(() => rm(dir, { force:true,recursive:true }));
  const file = join(dir, 'private-name.mp4');
  await writeFile(file, bytes);
  return file;
}
function result({project,edit,total,sha256}) {
  return 'private:mp4:' + total + ':' + hash(JSON.stringify(['desktop:' + project + ':' + edit + ':' + sha256,sha256]));
}
test('a temporary movie travels in bounded parts with no project path, markup or credentials in the body', async t => {
  t.mock.method(process, 'availableMemory', () => 2 ** 30);
  t.after(forgetScreeningPreview);
  const part = 3 << 20;
  const bytes = Buffer.alloc(part+59, 9).fill(17, part), file = await movie(t, bytes);
  const upload = randomUUID(), progress = [], received = [];
  let retries = 0, previous, ref;
  const send = await beginScreening(owner, async () => key, async (url, init) => {
    assert.equal(new URL(url).pathname, '/v1/community/festival/screenings/desktop');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, 'Bearer ' + key);
    const body = JSON.parse(init.body);
    const {project,edit,sha256,total,data,offset} = body;
    assert.equal(project, hash('local-project'));
    assert.equal(edit, hash('timeline'));
    assert.equal(sha256, hash(bytes));
    assert.equal(total, bytes.length);
    assert.doesNotMatch(init.body, /private-name|timeline|local-project|test-key/);
    if (offset) {
      assert.equal(body.upload, upload);
      if (!retries++) { previous = init.body; return Response.json({error:'upload_busy'}, {status:409}); }
      assert.equal(previous,init.body);
    } else assert.ok(!('upload' in body));
    const block = Buffer.from(data, 'base64');
    assert.ok(block.length <= part);
    received.push(block);
    if (offset + block.length === total) ref = result(body);
    return Response.json({upload,offset:offset + block.length,ref});
  });
  const answer = await send('local-project','timeline',file,new AbortController().signal, x => progress.push(x));
  assert.equal(answer, ref);
  assert.deepEqual(Buffer.concat(received), bytes);
  assert.deepEqual(progress, [part / bytes.length,1]);
  await rm(file);
  const preview = await screeningPreview({ video:answer }, async () => key, new AbortController().signal, assert.fail);
  assert.equal(preview.type, 'video/mp4');
  assert.deepEqual(preview.bytes, bytes);
});

const identify = async () => key;
const signal = new AbortController().signal;
const remote = async () => new Response('other', { headers:{'content-type':'video/mp4', 'content-length':'5'} });
const uploaded = async (_, init) => Response.json({ upload:randomUUID(), offset:5, ref:result(JSON.parse(init.body)) });
const read = async (video, who = identify, get = assert.fail) =>
  (await screeningPreview({video}, who, signal, get)).bytes.toString();

test('local previews match only the active owner and exact render, and are checked again on delivery', async t => {
  t.mock.method(process, 'availableMemory', () => 2 ** 30);
  t.after(forgetScreeningPreview);
  const send = await beginScreening(owner, identify, uploaded);
  const file = await movie(t);
  const video = await send('id','cut',file,signal,()=>{});
  assert.equal(await read(video), 'movie');
  await assert.rejects(read(video,async () => null), /sign in/i);
  await assert.rejects(screeningPreview({video}, identify, AbortSignal.abort(), assert.fail), { name:'AbortError' });
  let checks = 0;
  await assert.rejects(read(video,async () => checks++ ? 'changed' : key), /sign in/i);
  await assert.rejects(read(video.replace(':5:',':6:'), identify, remote), {status:502});
  const updated = await send('id','updated',file,signal,()=>{});
  assert.equal(await read(video,identify,remote), 'other');
  assert.equal(await read(updated), 'movie');
  assert.equal(await read(updated,async () => 'other-device',remote), 'other');
  assert.equal(await read(updated,identify,remote), 'other');
});

test('the preview expires, clears after link creation, and falls back to the cloud under memory pressure', async t => {
  t.mock.timers.enable({ apis:['Date'], now:Date.now() });
  const available = t.mock.method(process, 'availableMemory', () => 2 ** 30);
  t.after(forgetScreeningPreview);
  const send = await beginScreening(owner, identify, uploaded);
  const file = await movie(t);
  const render = () => send('id','cut',file,signal,()=>{});
  const video = await render();
  assert.equal(await read(video), 'movie');
  t.mock.timers.tick(19 * 60_000);
  assert.equal(await read(video), 'movie');
  t.mock.timers.tick(60_000);
  assert.equal(await read(video,identify,remote), 'other');
  assert.equal(await read(await render()), 'movie');
  await festivalRequest(['screenings'], 'POST', {action:'create', video}, identify, async () => Response.json({items:[]}));
  assert.equal(await read(video,identify,remote), 'other');
  available.mock.mockImplementation(() => 0);
  assert.equal(await read(await render(),identify,remote), 'other');
});

test('a pending upload never exposes its bytes and concurrent uploads reserve only one local preview', async t => {
  t.mock.method(process, 'availableMemory', () => 2 ** 30);
  t.after(forgetScreeningPreview);
  const file = await movie(t);
  const other = await beginScreening(owner, identify, uploaded);
  const send = await beginScreening(owner, identify, async (url, init) => {
    const pending = result(JSON.parse(init.body));
    assert.equal(await read(pending,identify,remote), 'other');
    const concurrent = await other('second','cut',file,signal,()=>{});
    assert.equal(await read(concurrent,identify,remote), 'other');
    return uploaded(url,init);
  });
  assert.equal(await read(await send('first','cut',file,signal,()=>{})), 'movie');
});

test('the active desktop account is required before rendering, sending and delivering a reference', async t => {
  await assert.rejects(beginScreening(owner, async () => null), {status:401});
  await assert.rejects(beginScreening('other', async () => key), {status:409});
  const file = await movie(t);
  for (const before of [true,false]) {
    let current = key;
    const send = await beginScreening(owner, async () => current, async (_, init) => {
      assert.ok(!before);
      current = 'other';
      return Response.json({upload:randomUUID(),offset:5,ref:result(JSON.parse(init.body))});
    });
    if (before) current = 'other';
    await assert.rejects(send('id','cut',file,new AbortController().signal, () => {}), {status:409,extra:{code:'account_changed'}});
  }
});

test('rejects incomplete or unrelated replies, oversized files and canceled renders', async t => {
  const file = await movie(t);
  for (const status of [200,400,401,409,413,429]) {
    const send = await beginScreening(owner, async () => key, async () => Response.json({
      error:'upload_storage_limit', upload:randomUUID(), offset:5, ref:'private:mp4:5:' + 'a'.repeat(64),
    }, {status}));
    await assert.rejects(send('id','cut',file,new AbortController().signal,assert.fail), { status:status === 200 ? 503 : status });
  }
  const send = await beginScreening(owner, async () => key, assert.fail);
  await assert.rejects(send('id','cut',file,AbortSignal.abort(),assert.fail), {name:'AbortError'});
  // Report an oversized movie without asking Windows to reserve 4 GiB of disk.
  const handle = await open(file);
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  t.mock.method(prototype, 'stat', async () => ({ isFile:() => true, size:4 * 1024 ** 3 + 1 }));
  await assert.rejects(send('id','cut',file,new AbortController().signal,assert.fail), {status:413,extra:{code:'too_large'}});
});

test('a 4 GiB film is accepted and hashed in a rolling buffer even on a large-memory computer', async t => {
  const file = await movie(t);
  const handle = await open(file);
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  t.mock.method(process, 'availableMemory', () => 32 * 1024 ** 3);
  t.mock.method(prototype, 'stat', async () => ({ isFile:() => true, size:4 * 1024 ** 3 }));
  const abort = new AbortController();
  let block;
  t.mock.method(prototype, 'read', async buffer => {
    block = buffer.length;
    abort.abort();
    return { bytesRead:1 };
  });
  const send = await beginScreening(owner, identify, assert.fail);
  await assert.rejects(send('id','cut',file,abort.signal,assert.fail), {name:'AbortError'});
  assert.equal(block, 3 << 20);
});

test('a film above 100 MB can resume at the last part and wait for storage after a lost answer', async t => {
  const file = await movie(t), size = 100_000_001;
  await truncate(file, size);
  t.mock.method(process, 'availableMemory', () => 32 * 1024 ** 3);
  const upload = randomUUID();
  let attempts = 0;
  const send = await beginScreening(owner, identify, async (_, init) => {
    const data = JSON.parse(init.body);
    assert.equal(data.total, size);
    assert.ok(data.data.length <= 4 << 20);
    if (data.offset === 0) return Response.json({upload, offset:size-5});
    assert.equal(data.offset, size-5);
    if (!attempts++) throw new TypeError('connection closed');
    if (attempts <= 4) return Response.json({error:'upload_busy'}, {status:409});
    return Response.json({upload,offset:size,ref:result(data)});
  }, [1,1]);
  const ref = await send('id','cut',file,signal,()=>{});
  assert.equal(attempts, 5);
  assert.match(ref, /^private:mp4:100000001:/);
  let fetched = false;
  const tail = await screeningPreview({video:ref}, identify, signal, async () => {
    fetched = true;
    return new Response('movie', {status:206,headers:{
      'content-type':'video/mp4','content-length':'5','content-range':`bytes ${size-5}-${size-1}/${size}`,
    }});
  }, size-5);
  assert.equal(fetched, true);
  assert.equal(tail.bytes.toString(), 'movie');
});

test('a connection that breaks for a while never throws the render away: smaller parts, a part whose answer was lost, a service started anew', async t => {
  t.mock.method(process, 'availableMemory', () => 0);
  const part = 3 << 20, bytes = Buffer.alloc(2 * part + 7, 5), file = await movie(t, bytes);
  let upload = randomUUID(), held = 0, calls = 0;
  const sizes = [], waits = Array(9).fill(1);
  const send = await beginScreening(owner, identify, async (_, init) => {
    const body = JSON.parse(init.body), size = Buffer.from(body.data, 'base64').length;
    sizes.push(size);
    if (body.offset) assert.equal(body.upload, upload);
    const step = ++calls;
    if (step <= 6) throw new TypeError('fetch failed');
    if (step === 7) { held = size; return Response.json({ upload, offset:held }); }
    /* kept, and its answer lost: the next one says how far it is */
    if (step === 8) { held = Math.max(held, body.offset + size); throw new TypeError('terminated'); }
    /* a new version of the service went out: it has nothing of it */
    if (step === 10) { held = 0; upload = randomUUID(); return Response.json({ error:'upload_retry' }, { status:400 }); }
    held = Math.max(held, body.offset + size);
    return Response.json({ upload, offset:held, ...(held === bytes.length ? { ref:result(body) } : {}) });
  }, waits);
  const seen = [];
  assert.match(await send('id','cut',file,signal,f => seen.push(f)), /^private:mp4:/);
  assert.equal(sizes[0], part);
  assert.equal(sizes[6], part / 16);
  assert.equal(seen.at(-1), 1);
});

test('a line that stays broken is given up in the end, and a cancel does not wait', async t => {
  const file = await movie(t);
  let calls = 0;
  const down = await beginScreening(owner, identify, async () => { calls++; throw new TypeError('fetch failed'); }, [1, 1, 1]);
  await assert.rejects(down('id','cut',file,signal,assert.fail), {status:503});
  assert.equal(calls, 4);
  const abort = new AbortController();
  const waiting = await beginScreening(owner, identify, async () => { setTimeout(() => abort.abort(), 20); throw new TypeError('fetch failed'); }, [60_000]);
  await assert.rejects(waiting('id','cut',file,abort.signal,assert.fail), {name:'AbortError'});
});
