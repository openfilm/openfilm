/** A video one wants a film like, taken apart: one of the web cut out of what was taken down of its page, one of the person's own where it is. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'openfilm-watched-'));
for (const name of ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_SAVED', 'OPENFILM_TRASH_DIR', 'OPENFILM_LIBRARY_CACHE']) process.env[name] = join(dir, 'home');
const { boxOf, runsOf, STAYS_MS, sweepWatched, takeApart, watchedFolder, watchedRoute } = await import('./watched.mjs');
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const at = (name) => join(dir, name);

before(() => {
  /* three scenes of a second each, a beep at the beginning of each */
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=30:d=1', '-f', 'lavfi', '-i', 'gradients=s=180x320:r=30:d=1:c0=0x104030:c1=0x80e0a0:n=2', '-f', 'lavfi', '-i', 'smptebars=s=180x320:r=30:d=1', '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,1),0.1),0.8*sin(2*PI*880*t),0)':d=3:s=48000",
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]', '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-crf', '14', '-c:a', 'aac', at('film.mp4'));
  /* as its page was taken down: half a second before it plays, and a second it stands still after 1.5 of it */
  ffmpeg('-i', at('film.mp4'), '-filter_complex', [
    '[0:v]split[a][b];[a]trim=0:1.5,setpts=PTS-STARTPTS,tpad=start_duration=0.5:start_mode=clone:stop_duration=1:stop_mode=clone[one];[b]trim=1.5:3,setpts=PTS-STARTPTS,tpad=stop_duration=0.5:stop_mode=clone[two]',
    "[one][two]concat=n=2:v=1:a=0,scale=720:1280,pad=1280:1296:280:0:black,drawbox=x=0:y=1280:w=1280:h=16:c=white:t=fill:enable='between(t,0.49,1.99)+between(t,2.99,4.49)',drawbox=x=1248:y=1280:w=32:h=16:c=gray:t=fill:enable='lt(mod(t,0.1),0.05)'[v]",
    '[0:a]asplit[c][d];[c]atrim=0:1.5,asetpts=PTS-STARTPTS,adelay=500:all=1,apad=pad_dur=1[e];[d]atrim=1.5:3,asetpts=PTS-STARTPTS,apad=pad_dur=0.5[f];[e][f]concat=n=2:v=0:a=1[s]',
  ].join(';'), '-map', '[v]', '-map', '[s]', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-c:a', 'flac', at('page.mkv'));
  ffmpeg('-f', 'lavfi', '-i', 'color=black:s=1280x1296:r=30:d=2', '-vf', 'drawbox=x=0:y=1280:w=1280:h=16:c=white:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', at('black.mkv'));
});
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
/** when it beeps, in ms */
const beeps = (file) => {
  const said = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 26 });
  const heard = [];
  for (let i = 0; i + 1 < said.length; i += 2) { const ms = i / 16; if (Math.abs(said.readInt16LE(i)) > 6000 && ms - (heard.at(-1)?.till ?? -999) > 200) heard.push({ from: ms, till: ms }); else if (Math.abs(said.readInt16LE(i)) > 6000) heard.at(-1).till = ms; }
  return heard.map((one) => Math.round(one.from));
};
const near = (list, wanted, by) => assert.ok(list.length === wanted.length && list.every((one, i) => Math.abs(one - wanted[i]) <= by), `${list} is not ${wanted}`);

test('the stretches a picture ran in, and where the film stands in its page', () => {
  const strip = Uint8Array.from('0011110111100000111111000100', (one) => (one === '1' ? 250 : 8));
  assert.deepEqual(runsOf(strip), [[2, 11], [16, 22]]);
  assert.deepEqual(boxOf(180, 320), { w: 720, h: 1280, x: 280, y: 0 });
  assert.deepEqual(boxOf(1920, 1080), { w: 1280, h: 720, x: 0, y: 280 });
  assert.deepEqual(boxOf(1000, 1000), { w: 1280, h: 1280, x: 0, y: 0 });
});

test('a page taken down becomes the film and nothing else: no wait before it, none in it, picture and sound in step', async () => {
  copyFileSync(at('page.mkv'), at('one.mkv'));
  const one = await takeApart({ file: at('one.mkv'), recorded: true, w: 180, h: 320, page: 'https://web.test/film?a=1', title: ' Three\n scenes ', site: 'Web', by: 'Someone' });
  assert.deepEqual([one.title, one.site, one.by, one.page, one.w, one.h, one.sound, one.part], ['Three scenes', 'Web', 'Someone', 'https://web.test/film?a=1', 180, 320, true, undefined]);
  assert.ok(Math.abs(one.length - 3000) <= 70, `${one.length}`);
  near(one.shots.map((shot) => shot.at), [0, 1000, 2000], 40);
  assert.equal(one.shots.reduce((sum, shot) => sum + shot.for, 0), one.length);
  near(beeps(one.file), [0, 1000, 2000], 60);
  assert.equal(one.stills, 3);
  assert.ok(one.colors.length > 0 && one.until > Date.now() + STAYS_MS - 60_000);
  assert.ok(one.file.startsWith(join(watchedFolder(), one.id)));
  assert.deepEqual(readdirSync(join(watchedFolder(), one.id)).sort(), ['0.jpg', '1.jpg', '2.jpg', 'about.json', 'film.mp4']);
});

test('one of the person\'s own is read where it is, once', async () => {
  const own = await takeApart({ file: at('film.mp4') });
  assert.deepEqual([own.file, own.title, own.until, own.shots.length, own.stills], [at('film.mp4'), 'film', undefined, 3, 3]);
  near(own.shots.map((shot) => shot.at), [0, 1000, 2000], 1);
  assert.deepEqual(readdirSync(join(watchedFolder(), own.id)).sort(), ['0.jpg', '1.jpg', '2.jpg', 'about.json']);
  assert.deepEqual(await takeApart({ file: at('film.mp4') }), own);
  await assert.rejects(takeApart({ file: at('nowhere.mp4') }), { status: 404 });
  await assert.rejects(takeApart({ file: 'film.mp4' }), { status: 400 });
});

test('one that is black all through is none, and nothing of it stays', async () => {
  copyFileSync(at('black.mkv'), at('dark.mkv'));
  const before = readdirSync(watchedFolder()).length;
  await assert.rejects(takeApart({ file: at('dark.mkv'), recorded: true, w: 1280, h: 1280, page: 'https://web.test/dark' }), (error) => error.status === 422 && error.extra.code === 'black');
  assert.equal(readdirSync(watchedFolder()).length, before);
});

test('it is answered again while it is here, a day later it is gone and what was learnt of it stays', async () => {
  const ask = async (path, method = 'GET', body) => {
    const url = new URL(`http://127.0.0.1/api/watched${path}`);
    let said, sent;
    const res = { writeHead: () => res, end: (text) => { said = JSON.parse(text); } };
    const req = Object.assign((async function* () { if (body) yield Buffer.from(JSON.stringify(body)); })(), { method, headers: { 'content-type': 'application/json' }, on() { return req; } });
    await watchedRoute(req, res, url.pathname.split('/').slice(3), url, (_req, _res, file) => { sent = file; });
    return sent ?? said;
  };
  const one = await ask(`?page=${encodeURIComponent('https://web.test/film?a=1')}`);
  assert.equal(one.title, 'Three scenes');
  assert.equal(await ask(`/${one.id}/film`), one.file);
  assert.equal(await ask(`/${one.id}/2.jpg`), join(watchedFolder(), one.id, '2.jpg'));
  assert.equal(await ask(`?page=${encodeURIComponent('https://web.test/other')}`), null);
  /* by the link it was asked for by, a short one of an app too; and where it is told of before it is there */
  const short = 'https://s.test/x1', place = (await ask('/place', 'POST', { page: short })).about;
  assert.ok(!existsSync(place));
  copyFileSync(at('film.mp4'), at('got.mp4'));
  const other = await takeApart({ file: at('got.mp4'), asked: short, page: 'https://web.test/other', title: 'Another' });
  assert.deepEqual([JSON.parse(readFileSync(place, 'utf8')).file, other.page, (await ask(`?page=${encodeURIComponent(short)}`)).id], [other.file, 'https://web.test/other', other.id]);
  await ask('/place', 'POST', { page: short });
  assert.ok(existsSync(place), 'it is still here');
  await assert.rejects(ask('/place', 'POST', { page: 'file:///etc/hosts' }), { status: 400 });
  for (const wrong of ['/..%2f..%2fkeys/film', '/abc/film', `/${one.id}/about.json`, `/${one.id}/../film`]) await assert.rejects(ask(wrong), { status: 404 }, wrong);
  await sweepWatched();
  assert.ok(existsSync(one.file));
  await sweepWatched(Date.now() + STAYS_MS + 1000);
  assert.equal(existsSync(one.file), false);
  assert.equal(await ask(`?page=${encodeURIComponent('https://web.test/film?a=1')}`), null);
  await ask('/place', 'POST', { page: short });
  assert.ok(!existsSync(place), 'gone, it is waited for anew');
  assert.deepEqual(readdirSync(join(watchedFolder(), one.id)).sort(), ['0.jpg', '1.jpg', '2.jpg', 'about.json']);
});
