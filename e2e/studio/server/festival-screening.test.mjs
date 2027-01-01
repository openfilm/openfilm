/** A real local Studio, the film plugin, and the exact MP4 the private screening dialog previews. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';
import { agentKeyOf } from '../../../packages/openfilm/studio/server/projects.mjs';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { changeSettings } from '../../../packages/openfilm/studio/server/keys.mjs';
import { accountId } from '../../../packages/openfilm/studio/server/accounts.mjs';
import { shareScreening, listScreeningProjects } from '../../../plugins/film/src/lib/festival-screening.ts';

test('a private screening renders a listed film without replacing its local video or logging a delivery', { timeout:120_000 }, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-private-screening-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_SAVED = join(scratch, 'saved');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  process.env.OPENFILM_API_URL = 'http://127.0.0.1:1';
  const studio = await startStudio({ port:0, openBrowser:assert.fail, openPath:assert.fail });
  t.after(async () => {
    await studio.close();
    await rm(scratch, { recursive:true, force:true });
  });
  const original = globalThis.fetch;
  const api = (path, init, key = studio.key) => original(studio.origin + path, {
    ...init, headers:{ 'x-studio-key':key, 'content-type':'application/json', ...init?.headers },
  });
  const make = async (name) => {
    const result = await api('/api/projects', { method:'POST', body:JSON.stringify({path:join(scratch, name)}) });
    assert.equal(result.status, 200);
    return (await result.json()).project;
  };
  const markup = filmHtml({ stage:{ w:320, h:180 }, tracks:[{ clips:[{ id:'card', src:'card.html', time:[0,0.5] }] }] });
  const current = await make('First');
  const other = await make('Second');
  await make('Empty');
  for (const project of [current, other]) {
    await writeFile(join(project.path, 'film.html'), markup);
    await writeFile(join(project.path, 'card.html'), '<body style="background:#168"><script>window.film={duration:1,frame(){}}</script>');
    await writeFile(join(project.path, project.name + '.mp4'), 'existing video');
  }
  const base = '/api/plugins/film/festival/';
  const agent = agentKeyOf(studio.key);
  assert.equal((await api(base + 'screening-projects', {}, agent)).status, 403);
  const endpoint = base + 'screening-share/' + current.id;
  assert.equal((await api(endpoint, { method:'POST' }, agent)).status, 403);
  assert.equal((await api(base + 'screening-export/' + current.id, {}, agent)).status, 403);
  assert.equal((await api(endpoint, { method:'POST' })).status, 401);
  assert.equal((await api(endpoint, { method:'POST', body:'{"path":"movie.mp4"}' })).status, 400);
  const key = 'ofk-' + randomUUID();
  await changeSettings(s => { s.keys.openfilm = key; s.accounts.openfilm = 'sender@example.invalid'; });
  const received = [];
  const ranges = [];
  const large = 'private:mp4:4294967296:' + 'a'.repeat(64);
  const hash = value => createHash('sha256').update(value).digest('hex');
  let ref;
  const upload = randomUUID();
  const list = await (await api(base + 'screening-projects')).json();
  assert.deepEqual(list.projects, [other,current].map(({id,name}) => ({id,name})));

  // A page on another project can select this one. Its own project remains first.
  globalThis.location = new URL('/projects/' + current.id, studio.origin);
  t.after(() => { delete globalThis.location; });
  t.mock.method(globalThis, 'fetch', (path, init) => {
    if (typeof path === 'string' && path.startsWith(base)) return api(path, init);
    if (path === process.env.OPENFILM_API_URL + '/v1/community/festival/screenings/preview') {
      assert.deepEqual(JSON.parse(init.body), {video:large});
      assert.equal(init.headers.authorization, 'Bearer ' + key);
      const range = init.headers.range;
      ranges.push(range);
      const [from,to] = range.slice(6).split('-').map(Number);
      const length = to - from + 1;
      assert.ok(length <= 8 << 20);
      return new Response(Buffer.alloc(length, ranges.length), {status:206, headers:{
        'content-range':`bytes ${from}-${to}/4294967296`, 'content-type':'video/mp4', 'content-length':String(length),
      }});
    }
    if (path !== process.env.OPENFILM_API_URL + '/v1/community/festival/screenings/desktop') return original(path, init);
    const {project,edit,sha256,total,data,offset} = JSON.parse(init.body);
    assert.equal(init.headers.authorization, 'Bearer ' + key);
    assert.equal(project, hash(other.id));
    assert.equal(edit, hash(markup));
    assert.equal(offset, Buffer.concat(received).length);
    received.push(Buffer.from(data,'base64'));
    const end = Buffer.concat(received).length;
    if (end === total) {
      assert.equal(sha256,hash(Buffer.concat(received)));
      ref = 'private:mp4:' + total + ':' + hash(JSON.stringify(['desktop:' + project + ':' + edit + ':' + sha256,sha256]));
    }
    return Response.json({upload,offset:end,ref});
  });
  assert.deepEqual(await listScreeningProjects(), [
    {id:current.id,name:current.name,current:true}, {id:other.id,name:other.name,current:false},
  ]);
  await api('/api/projects/' + current.id + '/listing', {method:'DELETE'});
  assert.equal((await api(endpoint, { method:'POST' })).status, 404);
  assert.deepEqual(await listScreeningProjects(), [{id:other.id,name:other.name,current:false}]);
  const remote = await api('/api/festival/screenings/preview', {
    method:'POST', headers:{'x-openfilm-account':accountId(key)}, body:JSON.stringify({video:large}),
  });
  const {url:stream} = await remote.json();
  assert.equal((await api(stream, {method:'HEAD'})).headers.get('content-length'), '4294967296');
  assert.deepEqual(ranges, []);
  const cookie = 'openfilm_studio_' + studio.port + '=' + studio.key;
  const fromBrowser = site => original(studio.origin + stream, {
    headers:{ cookie, 'sec-fetch-site':site, range:'bytes=4286578687-' },
  });
  assert.equal((await fromBrowser('same-site')).status, 403);
  const seek = await fromBrowser('same-origin');
  assert.equal(seek.status, 206);
  assert.equal(seek.headers.get('content-range'), 'bytes 4286578687-4294967295/4294967296');
  const tail = Buffer.from(await seek.arrayBuffer());
  assert.equal(tail.length, (8 << 20) + 1);
  assert.equal(tail.at(-2), 1);
  assert.equal(tail.at(-1), 2);
  assert.deepEqual(ranges, ['bytes=4286578687-4294967294','bytes=4294967295-4294967295']);
  if (['ffmpeg', 'ffprobe'].some(tool => spawnSync(tool, ['-version']).status !== 0)) {
    t.diagnostic('The MP4 check needs ffmpeg and ffprobe.');
    return;
  }
  const progress = [];
  t.mock.method(process, 'availableMemory', () => 2 ** 30);
  const movie = await shareScreening(other.id, accountId(key), f => progress.push(f), new AbortController().signal);
  assert.equal(movie, ref);
  assert.ok(received.length);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((f,i) => !i || f > progress[i-1]));
  // The cloud preview endpoint is unreachable. The owner can still see the exact bytes uploaded,
  // even after the export queue removed its temporary file.
  const preview = (account, device) => api('/api/festival/screenings/preview', {
    method:'POST', headers:{ 'x-openfilm-account':account }, body:JSON.stringify({ video:movie }),
  }, device);
  assert.equal((await preview(accountId(key), agent)).status, 403);
  assert.equal((await preview('other')).status, 403);
  const ticket = await preview(accountId(key));
  assert.equal(ticket.status, 200);
  assert.match(ticket.headers.get('cache-control'), /no-store/);
  const {url, size, type} = await ticket.json();
  assert.match(url, /^\/api\/festival\/screenings\/preview\/[A-Za-z0-9_-]{43}$/);
  assert.equal(type, 'video/mp4');
  assert.equal(size, Buffer.concat(received).length);
  assert.equal((await api(url, {}, agent)).status, 403);
  assert.equal((await api(url, {headers:{origin:'https://elsewhere.invalid'}})).status, 403);
  assert.equal((await original(studio.origin + url)).status, 401);
  assert.equal((await api(url + 'x')).status, 404);
  const film = await api(url);
  assert.equal(film.status, 200);
  assert.equal(film.headers.get('content-type'), 'video/mp4');
  assert.match(film.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await film.arrayBuffer()), Buffer.concat(received));
  const partial = await api(url, { headers:{range:'bytes=-25'} });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), `bytes ${size-25}-${size-1}/${size}`);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), Buffer.concat(received).subarray(-25));
  const outside = await api(url, {headers:{range:`bytes=${size}-`}});
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('content-range'), `bytes */${size}`);
  const probe = spawnSync('ffprobe', ['-v','error','-show_entries','stream=codec_name,width,height','-of','json','pipe:0'],
    { input:Buffer.concat(received), encoding:'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
  assert.ok(JSON.parse(probe.stdout).streams.some(s => s.codec_name === 'h264' && s.width === 320 && s.height === 180));
  assert.equal(await readFile(join(other.path, 'film.html'), 'utf8'), markup);
  assert.equal(await readFile(join(other.path, other.name + '.mp4'), 'utf8'), 'existing video');
  const queue = await api('/api/plugins/film/projects/' + other.id + '/exports?view=queue');
  assert.deepEqual((await queue.json()).exports, []);
  await changeSettings(s => { s.keys.openfilm = 'changed'; });
  assert.equal((await api(url)).status, 403);
});
