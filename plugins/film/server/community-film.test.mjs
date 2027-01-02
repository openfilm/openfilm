import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { cancelShare, shareJob, withdrawSubmission } from 'openfilm/kernel/server/community-share';
import { HttpError } from 'openfilm/kernel/server/http';
import { exportedVideos, FILM_LIMITS, filmChapters, filmParts, filmShareable, putRender, readmePictures, renderLength, sameAsListed, sharedFilmOf, startFilmEdit, startFilmShare } from './community-film.mjs';
import { exampleFolder, readExamples } from 'openfilm/kernel/server/examples';
import { fetchHostedProject, hostedAddress, manifestOf, parseHosted } from 'openfilm/kernel/server/fetch-hosted';
import { personsSay } from 'openfilm/server';
import { reviewPreview } from './review-preview.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

/** A project: a film of a clip and a picture, two boards, media nothing uses, and what Studio keeps of its own. */
function project(t, { signedIn = true, more = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-film-share-'));
  const vars = ['OPENFILM_HOME', 'OPENFILM_API_URL', 'OPENFILM_API_KEY'];
  const before = new Map(vars.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of before) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.OPENFILM_HOME = join(dir, 'home');
  process.env.OPENFILM_API_URL = 'https://service.test';
  if (signedIn) process.env.OPENFILM_API_KEY = 'ofk_test_key'; else delete process.env.OPENFILM_API_KEY;
  const root = join(dir, 'Rain Night');
  const files = {
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }, { id: 'c1', src: 'assets/still.png', at: 2, time: [0, 1] }] }] }),
    'assets/clip.mp4': 'a clip, as far as this test goes',
    'assets/still.png': 'a picture',
    'assets/board only.png': 'a picture only a board shows',
    'assets/gen-1.png': 'made on the board, first',
    'assets/gen-2.png': 'made on the board, then',
    'assets/unused.mov': 'footage nothing uses',
    'assets/empty.txt': '',
    '.openfilm/subtitles.json': '{"style":"plain"}',
    '.openfilm/settings.json': '{"fps":25}',
    '.openfilm/canvas.json': JSON.stringify({ nodes: [
      { id: 'n1', x: 0, y: 0, path: 'assets/clip.mp4' },
      { id: 'n2', x: 0, y: 0, path: 'assets/board only.png' },
      { id: 'n3', x: 0, y: 0, make: 'image', prompt: 'rain on glass', versions: ['assets/gen-1.png', 'assets/gen-2.png'], path: 'assets/gen-2.png' },
      { id: 'n4', x: 0, y: 0, text: 'a note', versions: ['an earlier note'] },
    ], edges: [] }),
    '.openfilm/canvases/b2.json': '{"nodes":[],"edges":[]}',
    '.openfilm/history/1.json': '{"never":"shared"}',
    '.openfilm/chat/a.json': '{"never":"shared"}',
    '.openfilm/logs/x.log': 'never shared',
    '.openfilm/cache/y.bin': 'never shared',
    '.openfilm/cache/look/sheets/1234567890abcdef1234567890abcdef/clip-0-2s.jpg': 'never shared',
    '.openfilm/cache/look/sheets/1234567890abcdef1234567890abcdef/frames.json': 'never shared',
    '.openfilm/cache/look/checks/session/openfilm_diag_nocap/film.html': 'never shared',
    '.openfilm/id': 'abc',
    ...more,
  };
  for (const [path, body] of Object.entries(files)) {
    /* `more` leaves a file out by naming it with nothing in it */
    if (body === undefined) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return { root, files, dir };
}

/** OpenFilm's service as sharing meets it: answers by `METHOD path`, keeping every call and every uploaded body. */
function service(answers) {
  const calls = [];
  const puts = new Map();
  const get = async (url, init = {}) => {
    const at = String(url);
    if (at.startsWith('https://storage.test/')) { puts.set(at.split('/').pop(), Buffer.from(await new Response(init.body).arrayBuffer())); return new Response(null, { status: 200 }); }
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
const submission = (state) => ({ id: 'sub-9', state, title: '雨夜', items: [], film: { id: 'films/mika/rain-night', title: '雨夜', version: 1 }, createdAt: 'x', updatedAt: 'x' });
const sharing = (seen = {}) => service({
  'POST /v1/community/films': (call) => {
    seen.asked = call.body;
    const all = [seen.asked.poster, ...seen.asked.files];
    return { submission: submission('uploading'), uploads: [...new Map(all.map((f) => [f.sha256, f])).values()].map((f) => ({ sha256: f.sha256, url: `https://storage.test/${f.sha256}`, headers: { 'content-length': String(f.bytes) } })) };
  },
  'POST /v1/community/submissions/sub-9/commit': { submission: { ...submission('reviewing'), review: 'https://github.com/openfilm/community/pull/9' } },
});
const request = (more = {}) => ({ language: 'zh-CN', agreed: true, name: 'rain-night', title: '雨夜', about: 'Rain on a window, then the street outside.', category: 'music-video', parts: ['edit'], ...more });
const how = (more = {}) => ({ poster: async () => ({ bytes: JPEG }), duration: async () => 42_340, ...more });

test('a project\'s files by the part of a film each is: what it plays, what only its boards show, the rest; never what Studio keeps of its own', async (t) => {
  const { root } = project(t);
  const { parts, left } = await filmParts(root);
  /* the edit, then the plugins' that keep something of it (the canvas's boards: its part), then the rest */
  assert.deepEqual(Object.keys(parts), ['edit', 'canvas', 'media']);
  assert.deepEqual(parts.edit.map((f) => f.name), ['.openfilm/settings.json', '.openfilm/subtitles.json', 'assets/clip.mp4', 'assets/still.png', 'film.html']);
  /* the clip is on a board too, and is the edit's; a note's earlier words are not files */
  assert.deepEqual(parts.canvas.map((f) => f.name), ['.openfilm/canvas.json', '.openfilm/canvases/b2.json', 'assets/board only.png', 'assets/gen-1.png', 'assets/gen-2.png']);
  assert.deepEqual(parts.media.map((f) => f.name), ['assets/unused.mov']);
  assert.deepEqual(left, [{ path: 'assets/empty.txt', why: 'empty', part: 'media' }]);
  const every = Object.values(parts).flat().map((f) => f.name);
  assert.ok(!every.some((name) => /history|chat|logs|cache|\.openfilm\/id/.test(name)));
  const shown = await filmShareable(root);
  assert.deepEqual([shown.parts.map((p) => [p.id, p.files, p.always ?? false]), shown.problem], [[['edit', 5, true], ['canvas', 5, false], ['media', 1, false]], undefined]);
  assert.equal(shown.parts[0].bytes, parts.edit.reduce((n, f) => n + f.size, 0));
});

test('its chapters: its named markers, else its picture track\'s clips by title, id or file; the same one after another is one, the first at 0; fewer than two, none', async (t) => {
  const { root } = project(t, { more: {
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'logo', src: 'assets/still.png', at: 0.4, time: [0, 2] }] },
      { clips: [
        { id: 'intro', src: 'intro.html', at: 0, time: [0, 6] }, { id: 'final-chorus', src: 'assets/clip.mp4', at: 6 },
        { id: 'final-chorus-2', src: 'assets/clip.mp4', at: 12, attrs: { title: 'Final chorus' } }, { id: 'blip', src: 'assets/still.png', at: 30.5, time: [0, 0.4] },
        { id: 'outro', src: 'outro.html', at: 30.8, time: [0, 10] },
      ] },
      { clips: [{ id: 'song', src: 'assets/song.mp3', at: 0 }] },
    ] }),
    'intro.html': '<p>intro</p>', 'outro.html': '<p>outro</p>', 'assets/song.mp3': 'a song',
  } });
  /* the picture track is the one with the most pictures; a clip named as the one before is one with it; one shorter than a second goes */
  assert.deepEqual(await filmChapters(root, 40.8), [
    { title: 'Intro', from: 0, to: 6 }, { title: 'Final chorus', from: 6, to: 30.8 }, { title: 'Outro', from: 30.8, to: 40.8 },
  ]);
  assert.deepEqual(await filmChapters(root, 0), [], 'no length, no chapters');
  /* named markers on the film, when there are two or more, are its chapters: the first from 0 */
  writeFileSync(join(root, '.openfilm/markers.json'), JSON.stringify([
    { id: 'm1', t: 1.5, name: 'Rain', color: 'blue' }, { id: 'm2', t: 20, name: 'The street', color: 'red' }, { id: 'm3', t: 25, color: 'red' }, { id: 'm4', t: 3, clip: 'intro', name: 'In a clip', color: 'red' },
  ]));
  assert.deepEqual(await filmChapters(root, 40.8), [{ title: 'Rain', from: 0, to: 20 }, { title: 'The street', from: 20, to: 40.8 }]);
  writeFileSync(join(root, '.openfilm/markers.json'), '[]');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'only', src: 'assets/still.png', at: 0, time: [0, 40] }] }] }));
  assert.deepEqual(await filmChapters(root, 40), [], 'one clip is no chapters');
});

test('what its subtitles say, for Publish to tell their language: its first caption track shown, else the project\'s WebVTT and SRT files; none, nothing', async (t) => {
  /* a caption track shown before one hidden, its words without times, voices or tags */
  const tracked = project(t, { more: {
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [], hidden: true, captions: { src: 'captions/english.vtt' } },
      { clips: [], captions: { src: 'captions/字幕.vtt', label: '字幕' } },
      { clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }] },
    ] }),
    'captions/english.vtt': 'WEBVTT\n\nc1\n00:00:00.200 --> 00:00:01.800\nRain again\n',
    'captions/字幕.vtt': 'WEBVTT\n\nNOTE Captions of what is said in the film\n\nc1\n00:00:00.784 --> 00:00:03.728 region:main align:center\n<v 旁白><00:00:00.784>今天，<00:00:01.200>咱们一起</v>\n\nc2\n00:00:04.000 --> 00:00:05.000\n看看这部片子\n',
  } });
  assert.equal((await filmShareable(tracked.root)).subtitles, '今天，咱们一起\n看看这部片子');
  /* no caption track: a transcript before its translation, an SRT imported, its position tags dropped */
  const files = project(t, { more: {
    'assets/clip.en.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nIt rains\n',
    'assets/clip.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n雨が降っている\n',
    'subs/film.srt': '1\n00:00:01,000 --> 00:00:02,500\n{\\an8}夜の街\n',
  } });
  assert.equal((await filmShareable(files.root)).subtitles, '雨が降っている\n夜の街\nIt rains');
  /* none at all */
  assert.equal(Object.hasOwn(await filmShareable(project(t).root), 'subtitles'), false);
});

test('the share asks for chapters, tags and what is spoken as they are, or refuses', async (t) => {
  const { root } = project(t);
  const seen = {};
  const share = (more) => startFilmShare(root, request(more), { fetch: sharing(seen).get, ...how() });
  await assert.rejects(share({ chapters: [{ title: 'Backwards', from: 10, to: 5 }] }), /chapters/);
  await assert.rejects(share({ tags: ['a'.repeat(25)] }), /tags/);
  await assert.rejects(share({ spoken: 'English' }), /spoken/);
  const { job } = await share({ chapters: [{ title: 'Rain', from: 0, to: 20 }, { title: 'Street', from: 20, to: 42 }], tags: ['rain', ' 夜 ', 'rain'], spoken: 'none' });
  const ended = await done(job);
  assert.equal(ended.state, 'done', JSON.stringify(ended));
  assert.deepEqual([seen.asked.chapters, seen.asked.tags, seen.asked.spoken], [[{ title: 'Rain', from: 0, to: 20 }, { title: 'Street', from: 20, to: 42 }], ['rain', '夜'], 'none']);
});

test('the share names the models it was made with, each once whatever its case, or refuses', async (t) => {
  const { root } = project(t);
  const seen = {};
  const share = (more) => startFilmShare(root, request(more), { fetch: sharing(seen).get, ...how() });
  await assert.rejects(share({ models: ['x'.repeat(41)] }), /models/);
  await assert.rejects(share({ models: ['Two\nlines'] }), /models/);
  await assert.rejects(share({ models: Array.from({ length: 9 }, (_, i) => `Model ${i}`) }), /models/);
  await assert.rejects(share({ models: 'Claude Opus 5.5' }), /models/);
  const { job } = await share({ models: [' Claude   Opus 5.5 ', 'claude opus 5.5', 'Seedance 2.0', '我自己的 LoRA'] });
  const ended = await done(job);
  assert.equal(ended.state, 'done', JSON.stringify(ended));
  assert.deepEqual(seen.asked.models, ['Claude Opus 5.5', 'Seedance 2.0', '我自己的 LoRA']);
});

test('the share says where else the film can be watched, each address once, or refuses', async (t) => {
  const { root } = project(t);
  const seen = {};
  const share = (more) => startFilmShare(root, request(more), { fetch: sharing(seen).get, ...how() });
  for (const elsewhere of ['https://youtu.be/one', ['http://youtu.be/one'], ['javascript:alert(1)'], ['https://youtu.be/a b'], [`https://youtu.be/${'x'.repeat(500)}`], Array.from({ length: 9 }, (_, i) => `https://youtu.be/film${i}`)]) {
    await assert.rejects(share({ elsewhere }), /elsewhere/, JSON.stringify(elsewhere).slice(0, 80));
  }
  const { job } = await share({ elsewhere: ['https://youtu.be/one', 'https://www.bilibili.com/video/BV1xx411c7mD', 'https://youtu.be/one'] });
  const ended = await done(job);
  assert.equal(ended.state, 'done', JSON.stringify(ended));
  assert.deepEqual(seen.asked.elsewhere, ['https://youtu.be/one', 'https://www.bilibili.com/video/BV1xx411c7mD']);
});

test('a film\'s description, its README.md, goes with its edit always, and so do the pictures it shows; the rest stays media', async (t) => {
  const { root } = project(t, { more: {
    'Readme.md': '# How it was made\n\n![The sea](pictures/sea.jpg)\n\n![](<./pictures/two%20boats.png> "boats")\n\n![away](https://example.com/a.png) ![up](../up.png)',
    'pictures/sea.jpg': 'a picture of the sea',
    'pictures/two boats.png': 'a picture of two boats',
    'pictures/unshown.jpg': 'a picture the description does not show',
  } });
  const { parts } = await filmParts(root);
  assert.deepEqual(parts.edit.map((f) => f.name), ['.openfilm/settings.json', '.openfilm/subtitles.json', 'Readme.md', 'assets/clip.mp4', 'assets/still.png', 'film.html', 'pictures/sea.jpg', 'pictures/two boats.png']);
  assert.deepEqual(parts.media.map((f) => f.name), ['assets/unused.mov', 'pictures/unshown.jpg']);
  assert.deepEqual(readmePictures('![a](pictures/a.jpg) ![b](./b.png) ![c](data:image/png;base64,AA) ![d](/abs.png) ![e](pictures/a.jpg)'), ['pictures/a.jpg', 'b.png']);
});

test('its 说明 in other languages beside README.md (README.zh-CN.md) goes with its edit, with the pictures each shows', async (t) => {
  const { root } = project(t, { more: {
    'README.md': '# Rain\n\n![](pictures/rain.jpg)',
    'README.zh-CN.md': '# 雨\n\n![](pictures/雨.jpg)',
    'README.ja.md': '# 雨',
    'README.draft.md': 'not a language',
    'pictures/rain.jpg': 'rain', 'pictures/雨.jpg': '雨', 'pictures/other.jpg': 'other',
  } });
  const { parts } = await filmParts(root);
  const edit = parts.edit.map((f) => f.name);
  for (const name of ['README.md', 'README.zh-CN.md', 'README.ja.md', 'pictures/rain.jpg', 'pictures/雨.jpg']) assert.ok(edit.includes(name), name);
  assert.deepEqual(parts.media.map((f) => f.name).filter((n) => /readme|pictures/i.test(n)), ['README.draft.md', 'pictures/other.jpg']);
});

test('licences, credits and notices go with the edit where they speak for it: at its top, in or above a folder of it, with that folder\'s README', async (t) => {
  const { root } = project(t, { more: {
    'CREDITS.md': '# Credits',
    'LICENSE': 'MIT',
    'assets/OFL.txt': 'SIL Open Font License',
    'assets/LICENSE-clip.txt': 'the clip\'s licence',
    'assets/README.md': 'where these came from',
    'assets/credits.mp4': 'a credits roll nothing plays',
    'make/LICENSE': 'the scripts\' licence',
    'make/README.md': 'how it was made',
    'make/render.sh': 'echo',
  } });
  const { parts } = await filmParts(root);
  assert.deepEqual(parts.edit.map((f) => f.name), ['.openfilm/settings.json', '.openfilm/subtitles.json', 'CREDITS.md', 'LICENSE', 'assets/LICENSE-clip.txt', 'assets/OFL.txt', 'assets/README.md', 'assets/clip.mp4', 'assets/still.png', 'film.html']);
  /* a video called credits is not a notice; a folder that holds nothing of the edit keeps its own */
  assert.deepEqual(parts.media.map((f) => f.name), ['assets/credits.mp4', 'assets/unused.mov', 'make/LICENSE', 'make/README.md', 'make/render.sh']);
});

test('a file the film plays that cannot go (empty, too large, a name not taken) stops it being shared, and says which', async (t) => {
  const { root } = project(t, { more: { 'assets/still.png': '' } });
  const shown = await filmShareable(root);
  assert.equal(shown.problem, 'left-empty');
  assert.equal(shown.file, 'assets/still.png');
  assert.deepEqual(shown.left.find((f) => f.path === 'assets/still.png'), { path: 'assets/still.png', why: 'empty', part: 'edit' });
});

test('a film.html Studio cannot read is not shared, and says what is wrong in it: no one who made it their own could open it', async (t) => {
  /* as a film was shared to the Community (2026-12): a clip with an attribute a film does not take */
  const { root } = project(t, { more: { 'film.html': '<!doctype html><html><head><meta name="viewport" content="width=1920, height=1080"></head><body>\n<section><video src="assets/clip.mp4" at="0" controls="false"></video><img src="assets/still.png" at="2"></section>\n</body></html>' } });
  const shown = await filmShareable(root);
  assert.deepEqual([shown.problem, shown.file], ['unreadable', 'film.html']);
  assert.match(shown.detail, /film\.html:2: .*controls is not an attribute of a clip/);
  const cloud = sharing();
  const refused = await done((await startFilmShare(root, request(), { ...how(), fetch: cloud.get })).job);
  assert.deepEqual([refused.state, refused.code], ['failed', 'unreadable']);
  assert.deepEqual(cloud.calls, []);
});

test('a film that would not open for one who makes it their own is not shared: the file it asks for, or the page that fails, is named', async (t) => {
  const { root } = project(t);
  const none = { files: [], missing: [], failed: [], network: [], partial: [] };
  /* as Publish shows it, while it is looked at and once it is */
  assert.deepEqual((await filmShareable(root, null, { state: 'checking' })).check, { state: 'checking' });
  const lacking = await filmShareable(root, null, { state: 'done', ...none, missing: [{ page: 'scene.html', file: 'art/gone.png' }] });
  assert.deepEqual([lacking.problem, lacking.file, lacking.detail, lacking.check], ['remix-missing', 'art/gone.png', 'scene.html', { state: 'done', network: [] }]);
  for (const [found, code, item, detail] of [[{ ...none, missing: [{ page: 'scene.html', file: 'art/gone.png' }] }, 'remix-missing', 'art/gone.png', 'scene.html'], [{ ...none, failed: [{ page: 'scene.html', error: 'it threw' }] }, 'remix-page', 'scene.html', 'it threw']]) {
    const cloud = sharing();
    const refused = await done((await startFilmShare(root, request(), { ...how(), fetch: cloud.get, check: async () => found })).job);
    assert.deepEqual([refused.state, refused.code, refused.item, refused.detail], ['failed', code, item, detail]);
    assert.deepEqual(cloud.calls, []);
  }
});

test('a film that opens for one who makes it their own goes with what its pages load, and says what it needs the network for', async (t) => {
  const { root } = project(t, { more: { 'art/built.png': 'a picture a page names as it plays' } });
  const loads = { files: ['art/built.png'], missing: [], failed: [], network: [{ host: 'cdn.jsdelivr.net', name: 'three.js', version: '0.184.0' }], partial: [] };
  /* what the check keeps in the project, as it found it */
  mkdirSync(join(root, '.openfilm/cache'), { recursive: true });
  writeFileSync(join(root, '.openfilm/cache/film-loads.json'), JSON.stringify({ stamp: 'x', deps: [], loads }));
  const seen = {};
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: sharing(seen).get, check: async () => loads })).job);
  assert.equal(ended.state, 'done');
  assert.ok(seen.asked.files.some((f) => f.path === 'art/built.png'));
  assert.ok(!seen.asked.files.some((f) => f.path.startsWith('.openfilm/cache')));
  assert.deepEqual(seen.asked.remix, { checked: true, network: loads.network });
  /* with no check asked (a service of its own), nothing is said of one */
  const plain = {};
  await done((await startFilmShare(root, request(), { ...how(), fetch: sharing(plain).get })).job);
  assert.equal(plain.asked.remix, undefined);
});

test('a clip named as the film\'s render is written is a clip of it, never its render: it is not shared, rendered over or trashed for one', async (t) => {
  /* the film plays `Rain Night.mp4`, the name its render takes in the folder `Rain Night` */
  const { root } = project(t, { more: { 'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c0', src: 'Rain Night.mp4', at: 0 }, { id: 'c1', src: 'assets/still.png', at: 2, time: [0, 1] }] }] }), 'Rain Night.mp4': 'the only clip' } });
  const parts = await filmParts(root);
  assert.deepEqual([parts.render, parts.clash], [null, 'Rain Night.mp4']);
  assert.ok(parts.parts.edit.some((f) => f.name === 'Rain Night.mp4'), 'it is played, so it is the edit\'s');
  const shown = await filmShareable(root);
  assert.deepEqual([shown.problem, shown.file, shown.render], ['render-name', 'Rain Night.mp4', null]);
  /* sharing it stops before a render is made, which would move the clip aside and write over it */
  let rendered = false;
  const cloud = sharing();
  const refused = await done((await startFilmShare(root, request(), { ...how(), fetch: cloud.get, render: async () => { rendered = true; } })).job);
  assert.deepEqual([refused.state, refused.code, refused.item, rendered], ['failed', 'render-name', 'Rain Night.mp4', false]);
  assert.deepEqual(cloud.calls, []);
  /* nor is an export put in its place */
  const trashed = [];
  await assert.rejects(putRender(root, { file: join(root, 'assets', 'clip.mp4') }, async (_, name) => { trashed.push(name); }), (e) => e instanceof HttpError && e.extra?.code === 'render-name');
  assert.deepEqual(trashed, []);
  assert.equal(readFileSync(join(root, 'Rain Night.mp4'), 'utf8'), 'the only clip');
  /* the same name not played is its render, as before */
  const other = project(t);
  writeFileSync(join(other.root, 'Rain Night.mp4'), 'a render');
  assert.deepEqual([(await filmParts(other.root)).render, (await filmParts(other.root)).clash], ['Rain Night.mp4', null]);
});

test('what stands in the way of sharing a film: none to share, or a key left in a file of it', async (t) => {
  const empty = project(t, { more: { 'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [] }] }) } });
  assert.equal((await filmShareable(empty.root)).problem, 'no-film');
  const leaky = project(t, { more: { 'assets/still.png': 'a picture', 'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c0', src: 'scenes/title.html', at: 0, time: [0, 2] }] }] }), 'scenes/title.html': '<script>const key = "sk-abcdefghijklmnopqrstuvwxyz012345";</script>' } });
  const said = await filmShareable(leaky.root);
  assert.deepEqual([said.problem, said.file], ['secret', 'scenes/title.html']);
  /* and sharing it is refused the same way, whatever the page asked */
  const cloud = sharing();
  const refused = await done((await startFilmShare(leaky.root, request(), { ...how(), fetch: cloud.get })).job);
  assert.deepEqual([refused.state, refused.code, refused.item], ['failed', 'secret', 'scenes/title.html']);
  assert.deepEqual(cloud.calls, []);
});

test('a film with markers is shared with them, in its edit; a file of Studio\'s that the film reads and no plugin shares stays in the project, never a name the Community does not take', async (t) => {
  const markers = JSON.stringify([{ id: 'm1', t: 0.5, name: 'Rain', color: 'blue' }]);
  const { root } = project(t, { more: { '.openfilm/markers.json': markers } });
  const said = await filmShareable(root);
  assert.equal(said.problem, undefined);
  assert.deepEqual(said.left.map((f) => f.path), ['assets/empty.txt'], 'only the empty file this project always has');
  assert.ok((await filmParts(root)).parts.edit.some((f) => f.name === '.openfilm/markers.json'));
  const seen = {};
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: sharing(seen).get })).job);
  assert.equal(ended.state, 'done');
  assert.deepEqual(seen.asked.files.find((f) => f.path === '.openfilm/markers.json'), { path: '.openfilm/markers.json', bytes: Buffer.byteLength(markers), sha256: sha(markers) });
  /* a film library that does not share them (0.5.7's) reads them with the film all the same (closure.mjs
     STUDIO_STATE): they stay here, Studio's own, as its history does */
  const plugins = mkdtempSync(join(tmpdir(), 'of-plugins-'));
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
  manifest.extensions['dev.openfilm'].shares = ['.openfilm/settings.json', '.openfilm/subtitles.json'];
  mkdirSync(join(plugins, 'film'));
  writeFileSync(join(plugins, 'film', 'plugin.json'), JSON.stringify(manifest));
  const before = process.env.OPENFILM_PLUGINS;
  process.env.OPENFILM_PLUGINS = plugins;
  t.after(() => {
    if (before === undefined) delete process.env.OPENFILM_PLUGINS; else process.env.OPENFILM_PLUGINS = before;
    rmSync(plugins, { recursive: true, force: true });
  });
  const older = await filmParts(root);
  assert.deepEqual(older.left.map((f) => f.path), ['assets/empty.txt']);
  assert.ok(!older.parts.edit.some((f) => f.name === '.openfilm/markers.json'));
});

test('sharing a film: only the parts chosen go, each file by its path, size and SHA-256, with the poster; then it is handed over', async (t) => {
  const { root, files } = project(t);
  const seen = {};
  const cloud = sharing(seen);
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: cloud.get })).job);
  assert.deepEqual([ended.state, ended.error, ended.submission.state, ended.submission.review], ['done', undefined, 'reviewing', 'https://github.com/openfilm/community/pull/9']);
  assert.deepEqual(seen.asked.files.map((f) => f.path), ['.openfilm/settings.json', '.openfilm/subtitles.json', 'assets/clip.mp4', 'assets/still.png', 'film.html']);
  assert.deepEqual(seen.asked.files.find((f) => f.path === 'assets/clip.mp4'), { path: 'assets/clip.mp4', bytes: files['assets/clip.mp4'].length, sha256: sha(files['assets/clip.mp4']) });
  assert.deepEqual({ ...seen.asked, files: undefined }, {
    language: 'zh-CN', name: 'rain-night', title: '雨夜', about: 'Rain on a window, then the street outside.', category: 'music-video', parts: ['edit'], agreed: true,
    durationMs: 42_340, poster: { bytes: JPEG.length, sha256: sha(JPEG) }, files: undefined,
    /* large files may go in parts (it has no render, so nothing is made to play it) */
    multipart: true,
    /* its chapters, from its picture track (none were asked): a clip each, by its id, the last to its end */
    chapters: [{ title: 'C0', from: 0, to: 2 }, { title: 'C1', from: 2, to: 42.34 }],
  });
  /* nothing of where it is on this computer, and nothing Studio keeps of its own beside the film */
  assert.ok(!JSON.stringify(seen.asked).includes(root));
  assert.equal(cloud.puts.size, 6);
  assert.ok(cloud.puts.get(sha(files['assets/clip.mp4'])).equals(Buffer.from(files['assets/clip.mp4'])));
  assert.ok(cloud.puts.get(sha(JPEG)).equals(JPEG));
  assert.ok(cloud.calls.every((c) => c.authorization === 'Bearer ofk_test_key'));
  /* the film it went out as is kept in the project, never shared: shared again (from any computer), its next version */
  const kept = (await filmShareable(root)).shared;
  assert.deepEqual({ ...kept, at: undefined }, { name: 'rain-night', owner: 'mika', at: undefined, changed: false });
  assert.ok(Date.now() - Date.parse(kept.at) < 60_000);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.openfilm/community.json'), 'utf8')).project, 'abc');
  assert.ok(!(await filmParts(root)).parts.edit.some((f) => f.name === '.openfilm/community.json'));
});

test('six film files can upload together, at most three over one MiB', async (t) => {
  const mib = 1024 ** 2;
  const more = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`assets/large-${i}.mov`, Buffer.alloc(mib + 1, i)]));
  const { root } = project(t, { more });
  const cloud = sharing();
  let active = 0, peak = 0, large = 0, peakLarge = 0;
  const send = async (url, init) => {
    if (init.method !== 'PUT') return cloud.get(url, init);
    const big = Number(init.headers['content-length']) > mib;
    peak = Math.max(peak, ++active);
    if (big) peakLarge = Math.max(peakLarge, ++large);
    try { return await cloud.get(url, init); }
    finally { active--; if (big) large--; }
  };
  const ended = await done((await startFilmShare(root, request({ parts: ['edit', 'media'] }), { ...how(), fetch: send })).job);
  assert.equal(ended.state, 'done', ended.error);
  assert.deepEqual([peak, peakLarge], [6, 3]);
  assert.equal(ended.sent, ended.total);
  for (const file of Object.values(more)) assert.ok(cloud.puts.get(sha(file)).equals(file));
});

test('an unauthorized whole or multipart file stops all uploads, including a valid first poster', async (t) => {
  const { root, files } = project(t);
  const poster = { sha256: sha(JPEG), url: 'https://storage.test/poster', headers: {} };
  const outside = { sha256: sha(files['assets/unused.mov']), url: 'https://storage.test/unused', headers: {} };
  for (const plan of [
    { uploads: [poster, outside] },
    { uploads: [poster], multipart: [outside] },
    { uploads: [poster], multipart: [poster] },
  ]) {
    for (const edit of [false, true]) {
      const route = edit ? 'POST /v1/community/films/rain-night/edit' : 'POST /v1/community/films';
      const cloud = service({ [route]: { submission: submission('uploading'), ...plan } });
      const sent = edit
        ? await startFilmEdit(request({ poster: JPEG.toString('base64') }), { fetch: cloud.get })
        : await startFilmShare(root, request(), { ...how(), fetch: cloud.get });
      const job = await done(sent.job);
      assert.deepEqual([job.state, job.code, job.sent], ['failed', 'failed', 0]);
      assert.equal(cloud.puts.size, 0);
      assert.deepEqual(cloud.calls.map((call) => call.what), [route]);
    }
  }
});

test('a film shared again whose files are byte for byte what the Community lists: its words alone go, with its poster; nothing is rendered or uploaded but a new poster', async (t) => {
  const { root } = project(t);
  const seen = {};
  /* what the Community lists of it (null: none), as the last share went, or as the test says */
  let listed = null;
  const list = () => { listed = { parts: seen.whole.parts, files: seen.whole.files.map((f) => ({ ...f, url: `https://storage.test/${f.sha256}` })), ...(seen.whole.render ? { render: seen.whole.render } : {}) }; };
  let editRefused = false;
  const cloud = service({
    'GET /v1/community/films/mika/rain-night': () => (listed ? { film: listed } : Response.json({ error: 'invalid_request', message: 'No such film is listed in the Community.' }, { status: 404 })),
    'POST /v1/community/films': (call) => {
      seen.whole = call.body;
      return { submission: submission('uploading'), uploads: [...new Map([call.body.poster, ...call.body.files].map((f) => [f.sha256, f])).values()].map((f) => ({ sha256: f.sha256, url: `https://storage.test/${f.sha256}`, headers: { 'content-length': String(f.bytes) } })) };
    },
    'POST /v1/community/films/rain-night/edit': (call) => {
      seen.words = call.body;
      if (editRefused) return Response.json({ error: 'invalid_request', message: 'The Community does not list a film of yours by that name.' }, { status: 404 });
      return { submission: submission('uploading'), uploads: [{ sha256: call.body.poster.sha256, url: `https://storage.test/${call.body.poster.sha256}`, headers: { 'content-length': String(call.body.poster.bytes) } }] };
    },
    'POST /v1/community/submissions/sub-9/commit': { submission: submission('reviewing') },
  });
  const share = async (more = {}, also = {}) => {
    cloud.calls.length = 0;
    cloud.puts.clear();
    const ended = await done((await startFilmShare(root, request(more), { ...how(), ...also, fetch: cloud.get })).job);
    assert.deepEqual([ended.state, ended.error], ['done', undefined]);
    return cloud.calls.map((c) => c.what).filter((what) => !what.endsWith('/commit'));
  };
  const GET = 'GET /v1/community/films/mika/rain-night', WHOLE = 'POST /v1/community/films', WORDS = 'POST /v1/community/films/rain-night/edit';
  assert.deepEqual(await share(), [WHOLE]);
  list();
  assert.equal(await sameAsListed(root, { owner: 'mika', name: 'rain-night' }, ['edit'], { fetch: cloud.get }), true, 'as Publish asks it');
  /* its render has none current (asked to be made), and film.html was written again as it was (a save that changed
     nothing): the same film, byte for byte */
  const later = new Date(Date.now() + 5_000);
  utimesSync(join(root, 'film.html'), later, later);
  const poster = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
  const render = async () => { throw new Error('nothing is rendered'); };
  assert.deepEqual(await share({ title: '雨夜 · 重剪' }, { poster: async () => ({ bytes: poster }), render }), [GET, WORDS]);
  assert.deepEqual(seen.words, {
    language: 'zh-CN', title: '雨夜 · 重剪', about: 'Rain on a window, then the street outside.', category: 'music-video', agreed: true,
    chapters: [{ title: 'C0', from: 0, to: 2 }, { title: 'C1', from: 2, to: 42.34 }], poster: { bytes: poster.length, sha256: sha(poster) },
  });
  assert.deepEqual([...cloud.puts.keys()], [sha(poster)], 'its poster alone');
  /* a file of it changed: sent whole */
  writeFileSync(join(root, 'assets/still.png'), 'another picture');
  assert.equal(await sameAsListed(root, { owner: 'mika', name: 'rain-night' }, ['edit'], { fetch: cloud.get }), false);
  assert.deepEqual(await share(), [GET, WHOLE]);
  /* that version still in review, the Community listing the one before: what is listed is what an edit keeps, so it
     is sent whole again, though nothing changed since it was sent */
  assert.deepEqual(await share({ title: '雨夜 · 又改' }), [GET, WHOLE]);
  list();
  assert.deepEqual(await share({ title: '雨夜 · 定稿' }), [GET, WORDS]);
  /* other parts chosen than it is listed with; listed not at all; its edit refused after all (taken down meanwhile) */
  assert.deepEqual(await share({ parts: ['edit', 'media'] }), [GET, WHOLE]);
  listed = null;
  assert.deepEqual(await share(), [GET, WHOLE]);
  list();
  editRefused = true;
  assert.deepEqual(await share(), [GET, WORDS, WHOLE]);
});

/** A clip as a phone writes one: where it was taken among its notes. */
const phoneClip = (seen) => {
  const box = (type, ...parts) => { const body = Buffer.concat(parts.map((p) => Buffer.from(p, 'latin1'))); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  return Buffer.concat([box('ftyp', 'qt  \0\0\0\0'), box('mdat', seen), box('moov', box('udta', box('\xa9xyz', '\0\x1a\x15\xc7+12.3456-140.6543+010.000/'), box('\xa9mak', '\0\x05\x15\xc7Phone')))]);
};
const NOWHERE = (/** @type {Buffer} */ bytes) => !bytes.includes('12.3456') && bytes.includes('Phone');

test('where its clips were taken goes with no film: from a copy of the project or from the project itself, its own files as they were; what is listed without it is the same film', async (t) => {
  for (const copied of [true, false]) {
    const own = { 'assets/clip.mp4': phoneClip('played'), 'assets/unused.mov': phoneClip('never played') };
    const { root, dir } = project(t, { more: own });
    const seen = {};
    const cloud = sharing(seen);
    const { job } = await startFilmShare(root, request({ parts: ['edit', 'media'] }), { ...how(), ...(copied ? { preview: async (_, run) => run('http://127.0.0.1/') } : {}), fetch: cloud.get });
    const ended = await done(job);
    assert.deepEqual([ended.state, ended.error], ['done', undefined]);
    for (const [path, bytes] of Object.entries(own)) {
      const file = seen.asked.files.find((f) => f.path === path);
      assert.equal(file.bytes, bytes.length);
      assert.notEqual(file.sha256, sha(bytes));
      const went = cloud.puts.get(file.sha256);
      assert.equal(sha(went), file.sha256);
      assert.ok(NOWHERE(went), path);
      assert.ok(readFileSync(join(root, path)).equals(bytes), 'the project keeps its own');
    }
    assert.ok(cloud.puts.get(sha('a picture')), 'what names no place goes as it is');
    /* the copies made to be sent go with the share, a moment after it is done */
    const left = () => (copied ? readdirSync(join(dir, 'home/film-publications')).length > 0 : existsSync(join(tmpdir(), `openfilm-share-${job}`)));
    for (let i = 0; left() && i < 200; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.ok(!left());
    const listed = (files) => ({ fetch: async () => Response.json({ film: { parts: seen.asked.parts, files } }) });
    const film = { owner: 'mika', name: 'rain-night' };
    assert.equal(await sameAsListed(root, film, ['edit', 'media'], listed(seen.asked.files)), true);
    /* one an OpenFilm from before listed with it: sent again, without */
    assert.equal(await sameAsListed(root, film, ['edit', 'media'], listed(seen.asked.files.map((f) => (own[f.path] ? { ...f, sha256: sha(own[f.path]) } : f)))), false);
  }
});

test('an upload an OpenFilm from before had begun, its clips with where they were taken, is begun anew without it', async (t) => {
  const { asking } = await import('openfilm/kernel/server/http');
  const { holdShares, resumeShares } = await import('openfilm/kernel/server/community-share');
  const clip = phoneClip('played');
  const { root, dir } = project(t, { more: { 'assets/clip.mp4': clip } });
  const seen = {};
  const cloud = sharing(seen);
  let cut = true;
  const get = async (url, init) => { if (cut && String(url).startsWith('https://storage.test/')) throw new HttpError(409, 'Studio stopped', { code: 'stopped' }); return cloud.get(url, init); };
  const path = '/api/plugins/film/projects/abc/community/share';
  const start = (body) => asking.run({ method: 'POST', path, body }, () => startFilmShare(root, body, { fetch: get, ...how(), preview: async (_, run) => run('http://127.0.0.1/') }));
  holdShares();
  t.after(() => holdShares(false));
  assert.equal((await done((await start(request())).job)).state, 'failed');
  holdShares(false);
  /* what it had kept to send, as it kept it then */
  const cache = join(dir, 'home/film-publications'), home = join(cache, readdirSync(cache)[0]);
  const saved = JSON.parse(readFileSync(join(home, 'upload.json'), 'utf8'));
  const at = saved.files.findIndex((f) => f.path.endsWith('clip.mp4'));
  writeFileSync(join(home, saved.files[at].path), clip);
  saved.files[at].sha256 = sha(clip);
  writeFileSync(join(home, 'upload.json'), JSON.stringify(saved));
  cut = false;
  let next;
  assert.equal(await resumeShares(async (_, body) => { next = (await start(body)).job; }), 1);
  const finished = await done(next);
  assert.deepEqual([finished.state, finished.error], ['done', undefined]);
  const file = seen.asked.files.find((f) => f.path === 'assets/clip.mp4');
  assert.ok(NOWHERE(cloud.puts.get(file.sha256)));
  assert.ok([...cloud.puts.values()].every((bytes) => !bytes.includes('12.3456')));
});

test('a project is the film it was shared as: not a copy of it (an id of its own), and it says when what the film plays changed since', async (t) => {
  const { root } = project(t, { more: { '.openfilm/community.json': JSON.stringify({ name: 'rain-night', owner: 'mika', project: 'abc', at: new Date(Date.now() - 60_000).toISOString() }) } });
  assert.deepEqual((await sharedFilmOf(root))?.name, 'rain-night');
  assert.equal((await filmShareable(root)).shared?.changed, true, 'its files were written after it went out');
  const old = new Date(Date.now() - 120_000);
  for (const file of ['film.html', 'assets/clip.mp4', 'assets/still.png']) utimesSync(join(root, file), old, old);
  assert.equal((await filmShareable(root)).shared?.changed, false);
  /* its render made since, or Studio's own folder written, is not the film changed */
  writeFileSync(join(root, '.openfilm/settings.json'), '{"fps":30}');
  assert.equal((await filmShareable(root)).shared?.changed, false);
  /* a copy of the project has an id of its own: it is not that film, and sharing it shares a film of its own */
  writeFileSync(join(root, '.openfilm/id'), 'xyz');
  assert.equal(await sharedFilmOf(root), null);
  assert.equal((await filmShareable(root)).shared, null);
  /* one kept before the owner and the id were: this project's */
  writeFileSync(join(root, '.openfilm/community.json'), '{"name":"rain-night"}');
  assert.equal((await sharedFilmOf(root))?.name, 'rain-night');
  writeFileSync(join(root, '.openfilm/community.json'), '{"name":"Not A Name"}');
  assert.equal(await sharedFilmOf(root), null);
});

test('with its canvas and the rest of its media, a film says so and holds them; a part with nothing in it is not said', async (t) => {
  const { root } = project(t);
  const seen = {};
  await done((await startFilmShare(root, request({ parts: ['media', 'canvas', 'edit'] }), { ...how(), fetch: sharing(seen).get })).job);
  assert.deepEqual(seen.asked.parts, ['edit', 'canvas', 'media']);
  assert.deepEqual(seen.asked.files.map((f) => f.path).filter((p) => !['.openfilm/settings.json', '.openfilm/subtitles.json', 'assets/clip.mp4', 'assets/still.png', 'film.html'].includes(p)),
    ['.openfilm/canvas.json', '.openfilm/canvases/b2.json', 'assets/board only.png', 'assets/gen-1.png', 'assets/gen-2.png', 'assets/unused.mov']);
  const bare = project(t, { more: { '.openfilm/canvas.json': undefined, '.openfilm/canvases/b2.json': undefined } });
  const plain = {};
  await done((await startFilmShare(bare.root, request({ parts: ['edit', 'canvas'] }), { ...how(), fetch: sharing(plain).get })).job);
  assert.deepEqual(plain.asked.parts, ['edit']);
});

test('a film with no render that is current has it made first, within its share, told how far; cancelled meanwhile, the render stops and nothing is asked of the service', async (t) => {
  const { root } = project(t);
  const cloud = sharing({});
  let stopped = false;
  /* a render that goes on until it is stopped */
  const render = (progress, signal) => new Promise((_, reject) => {
    progress(0.4);
    signal.addEventListener('abort', () => { stopped = true; reject(new HttpError(409, 'The film\'s render was stopped.', { code: 'cancelled' })); }, { once: true });
  });
  const { job } = await startFilmShare(root, request(), { ...how(), render, fetch: cloud.get });
  for (let i = 0; i < 200 && shareJob(job)?.rendering !== 0.4; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([shareJob(job)?.state, shareJob(job)?.doing, shareJob(job)?.rendering], ['preparing', 'rendering', 0.4]);
  assert.equal(cancelShare(job).state, 'cancelled');
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(stopped, 'its render stopped');
  assert.equal(shareJob(job)?.state, 'cancelled');
  assert.deepEqual(cloud.calls, []);
  /* one whose render fails fails, saying so */
  const failing = async () => { throw new HttpError(422, 'The film\'s render failed: no frames', { code: 'render' }); };
  assert.deepEqual(await done((await startFilmShare(root, request(), { ...how(), render: failing, fetch: cloud.get })).job).then((j) => [j.state, j.code]), ['failed', 'render']);
  assert.deepEqual(cloud.calls, []);
});

test('a film is not shared without a sign-in, a well formed request, a poster and a length; the service\'s refusal keeps its code', async (t) => {
  const { root } = project(t);
  const never = { ...how(), fetch: async () => { throw new Error('the service is not asked'); } };
  for (const body of [request({ agreed: false }), request({ name: 'Rain Night' }), request({ about: 'Rain.' }), request({ parts: ['canvas'] }), request({ parts: ['edit', 'chat'] }), request({ language: 'xx' }), request({ title: '' })]) {
    await assert.rejects(startFilmShare(root, body, never), (e) => e.status === 400 && e.extra.code === 'invalid', JSON.stringify(body));
  }
  const cloud = sharing();
  assert.deepEqual(await done((await startFilmShare(root, request(), { ...how({ poster: async () => null }), fetch: cloud.get })).job).then((j) => [j.state, j.code]), ['failed', 'poster']);
  /* a length that cannot be learnt stops it before anything is read: said apart from a film with nothing in it */
  assert.deepEqual(await done((await startFilmShare(root, request(), { ...how({ duration: async () => null }), fetch: cloud.get })).job).then((j) => [j.state, j.code]), ['failed', 'no-length']);
  assert.deepEqual(cloud.calls, []);
  const refusing = service({ 'POST /v1/community/films': Response.json({ error: 'in_progress', message: 'films/mika/rain-night is in review already.' }, { status: 409 }) });
  assert.deepEqual(await done((await startFilmShare(root, request(), { ...how(), fetch: refusing.get })).job).then((j) => [j.state, j.code]), ['failed', 'in_progress']);
  delete process.env.OPENFILM_API_KEY;
  await assert.rejects(startFilmShare(root, request(), never), (e) => e.status === 409 && e.extra.code === 'sign-in');
});

test('a listed film changed in its words alone, with no project: only its words go, and a new poster when one is given; a service from before says so', async (t) => {
  project(t);
  const words = { language: 'en', agreed: true, name: 'rain-night', title: 'Rain Night', about: 'Rain on a window, then the street outside.', tags: ['rain'], models: ['Claude Opus 5.5'], elsewhere: ['https://youtu.be/one'], chapters: [{ title: 'Window', from: 0, to: 20 }], notes: 'In English now' };
  const seen = {};
  const cloud = service({
    'POST /v1/community/films/rain-night/edit': (call) => {
      seen.asked = call.body;
      return { submission: submission('uploading'), uploads: call.body.poster ? [{ sha256: call.body.poster.sha256, url: `https://storage.test/${call.body.poster.sha256}`, headers: { 'content-length': String(call.body.poster.bytes) } }] : [] };
    },
    'POST /v1/community/submissions/sub-9/commit': { submission: submission('reviewing') },
  });
  /* its words alone: no files, no parts, nothing sent but the request */
  let ended = await done((await startFilmEdit(words, { fetch: cloud.get })).job);
  assert.deepEqual([ended.state, ended.error, ended.submission.state], ['done', undefined, 'reviewing']);
  assert.equal(await reviewPreview('films/mika/rain-night', 'sub-9', async () => assert.fail()), 'listed');
  assert.deepEqual(seen.asked, { language: 'en', title: 'Rain Night', about: 'Rain on a window, then the street outside.', notes: 'In English now', chapters: [{ title: 'Window', from: 0, to: 20 }], tags: ['rain'], models: ['Claude Opus 5.5'], elsewhere: ['https://youtu.be/one'], agreed: true });
  assert.equal(cloud.puts.size, 0);
  assert.deepEqual(cloud.calls.map((c) => c.what), ['POST /v1/community/films/rain-night/edit', 'POST /v1/community/submissions/sub-9/commit']);
  /* a picture put in place of its poster: said by size and SHA-256, then uploaded */
  ended = await done((await startFilmEdit({ ...words, poster: JPEG.toString('base64') }, { fetch: cloud.get })).job);
  assert.equal(ended.state, 'done');
  assert.deepEqual(seen.asked.poster, { bytes: JPEG.length, sha256: sha(JPEG) });
  assert.ok(cloud.puts.get(sha(JPEG)).equals(JPEG));
  /* not a JPEG, a request not well formed: refused before the service is asked */
  const never = { fetch: async () => { throw new Error('the service is not asked'); } };
  for (const body of [{ ...words, poster: Buffer.from('a picture').toString('base64') }, { ...words, about: 'Rain.' }, { ...words, agreed: false }, { ...words, name: 'Rain Night' }]) {
    await assert.rejects(startFilmEdit(body, never), (e) => e.status === 400 && e.extra.code === 'invalid', JSON.stringify(body).slice(0, 80));
  }
  /* a service from before a film could be changed so (no such route): said, not taken for one with no Community */
  const before = service({});
  assert.deepEqual(await done((await startFilmEdit(words, { fetch: async (url, init) => (String(url).endsWith('/edit') ? Response.json({ message: 'Cannot POST /v1/community/films/rain-night/edit', error: 'Not Found', statusCode: 404 }, { status: 404 }) : before.get(url, init)) })).job).then((j) => [j.state, j.code]), ['failed', 'edit-unavailable']);
  /* its files no longer kept there: the service's word for it */
  const gone = service({ 'POST /v1/community/films/rain-night/edit': Response.json({ error: 'files_gone', message: 'Some of the film\'s files are no longer kept.' }, { status: 409 }) });
  assert.deepEqual(await done((await startFilmEdit(words, { fetch: gone.get })).job).then((j) => [j.state, j.code]), ['failed', 'files_gone']);
  delete process.env.OPENFILM_API_KEY;
  await assert.rejects(startFilmEdit(words, never), (e) => e.status === 409 && e.extra.code === 'sign-in');
});

test('taking a submission back asks the service with the account\'s key; an agent may share a project and take one back beside the person', async (t) => {
  project(t);
  const cloud = service({ 'POST /v1/community/submissions/sub-9/withdraw': { submission: submission('withdrawn') } });
  assert.equal((await withdrawSubmission('sub-9', { fetch: cloud.get })).submission.state, 'withdrawn');
  assert.deepEqual(cloud.calls.map((c) => [c.what, c.authorization]), [['POST /v1/community/submissions/sub-9/withdraw', 'Bearer ofk_test_key']]);
  await assert.rejects(withdrawSubmission('../x', { fetch: cloud.get }), (e) => e.status === 400);
  /* sharing is not the person's own say (personsSay: only their security and their money), where Studio serves it and
     where the film plugin does */
  assert.equal(personsSay(['plugins', 'film', 'community', 'preview'], 'GET'), true);
  assert.equal(personsSay(['projects', 'p1', 'community', 'share'], 'POST'), false);
  assert.equal(personsSay(['community', 'submissions', 'sub-9', 'withdraw'], 'POST'), false);
  assert.equal(personsSay(['plugins', 'film', 'projects', 'p1', 'community', 'share'], 'POST'), false);
  assert.equal(personsSay(['plugins', 'film', 'projects', 'p1', 'community', 'render'], 'POST'), false);
  assert.equal(personsSay(['plugins', 'film', 'projects', 'p1', 'exports'], 'POST'), false);
  /* and a plugin's route at the path of one that is (a key, code let run) is refused as Studio's own is */
  assert.equal(personsSay(['plugins', 'film', 'providers', 'openai', 'key'], 'PUT'), true);
  assert.equal(personsSay(['plugins', 'someone/cut', 'skills', 'x', 'on'], 'PUT'), true);
  assert.equal(personsSay(['plugins', 'film', 'providers', 'openai', 'key'], 'GET'), false);
});

test('an agent\'s key shares a film and renders it for the Community as the person\'s does; a plugin\'s route at a key\'s path stays the person\'s', async (t) => {
  const { root } = project(t);
  const before = process.env.OPENFILM_LIBRARY;
  process.env.OPENFILM_LIBRARY = join(dirname(root), 'library');
  t.after(() => { if (before === undefined) delete process.env.OPENFILM_LIBRARY; else process.env.OPENFILM_LIBRARY = before; });
  const { startStudio } = await import('openfilm/server');
  const { agentKeyOf } = await import('openfilm/kernel/server/projects');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const as = (key, path, body, method = 'POST') => fetch(`${studio.origin}${path}`, { method, headers: { 'x-studio-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const { project: made } = await (await as(studio.key, '/api/projects', { path: root })).json();
  const film = `/api/plugins/film/projects/${encodeURIComponent(made.id)}/community`;
  // A model API key alone is not a desktop sign-in. Neither caller can share as a guest.
  for (const key of [studio.key, agentKeyOf(studio.key)]) {
    assert.equal((await as(key, `${film}/share`)).status, 403);
  }
  const home = join(dirname(root), 'home');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'providers.json'), JSON.stringify({
    keys: { openfilm: 'ofk_test_key' }, accounts: { openfilm: 'maker@example.test' },
  }), { mode: 0o600 });
  for (const key of [studio.key, agentKeyOf(studio.key)]) {
    /* each reaches the share itself, which asks that the film be said to be theirs */
    const shared = await as(key, `${film}/share`);
    assert.equal(shared.status, 400);
    assert.match((await shared.json()).error, /yours to share/);
    /* and the render (asked for a project that is not here, so that nothing is rendered) */
    assert.equal((await as(key, '/api/plugins/film/projects/no-such-project/community/render')).status, 404);
  }
  /* what it is said to hold: no video exported of it yet; one put in as its render must be a video */
  const read = await (await fetch(`${studio.origin}${film}`, { headers: { 'x-studio-key': studio.key } })).json();
  assert.deepEqual([read.exported, read.render], [[], null]);
  assert.equal((await as(studio.key, `${film}/render/use`, {})).status, 400);
  assert.equal((await as(studio.key, `${film}/render/use`, { export: 'no-such-export' })).status, 404);
  /* only what OpenFilm exported of it: a video on this computer, or one sent, is not taken */
  assert.equal((await as(studio.key, `${film}/render/use`, { path: join(root, 'assets/clip.mp4') })).status, 400);
  const sent = await fetch(`${studio.origin}${film}/render?name=clip.mp4`, { method: 'PUT', headers: { 'x-studio-key': studio.key }, body: 'not a video' });
  assert.equal(sent.status, 404);
  assert.ok(!existsSync(join(root, 'Rain Night.mp4')));
  /* a key's path under a plugin is refused to the agent as Studio's own is */
  const refused = await as(agentKeyOf(studio.key), '/api/plugins/film/providers/openai/key', { key: 'sk-test-agent' }, 'PUT');
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /only the person/);
});

/* ── a film someone else shared, fetched from OpenFilm's service ─────────── */

const FILM = { 'film.html': Buffer.from('<section><video src="assets/雨 窗.mp4" at="0"></video></section>'), 'assets/雨 窗.mp4': Buffer.from('a clip'), '.openfilm/canvas.json': Buffer.from('{"nodes":[]}') };
const listed = (files = FILM) => Object.entries(files).map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes), url: `https://storage.test/${encodeURIComponent(path)}` }));
/** the service and its storage: the film's list, then each file's bytes */
const hosting = (answer, bytes = FILM) => async (url) => {
  const at = String(url);
  if (at === 'https://service.test/v1/community/films/mika/rain-night') return answer instanceof Response ? answer : Response.json({ film: answer });
  const path = decodeURIComponent(at.replace('https://storage.test/', ''));
  return bytes[path] ? new Response(bytes[path]) : new Response(null, { status: 404 });
};
const library = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-film-fetch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = process.env.OPENFILM_API_URL;
  process.env.OPENFILM_API_URL = 'https://service.test';
  t.after(() => { if (before === undefined) delete process.env.OPENFILM_API_URL; else process.env.OPENFILM_API_URL = before; });
  return dir;
};

test('a listed film\'s address is OpenFilm\'s service\'s own, with the digest its files must have', (t) => {
  library(t);
  const digest = 'a'.repeat(64);
  assert.equal(hostedAddress('mika', 'rain-night', digest), `https://service.test/v1/community/films/mika/rain-night#${digest}`);
  assert.deepEqual(parseHosted(hostedAddress('mika', 'rain-night', digest)), { owner: 'mika', name: 'rain-night', manifest: digest });
  assert.deepEqual(parseHosted('https://service.test/v1/community/films/mika/rain-night'), { owner: 'mika', name: 'rain-night', manifest: null });
  for (const not of ['https://elsewhere.test/v1/community/films/mika/rain-night', 'https://service.test/v1/community/films/mika', 'https://service.test/v1/community/films/Mika/rain-night',
    'https://service.test/v1/community/films/mika/rain-night/poster', 'https://github.com/openfilm/examples', 42]) assert.equal(parseHosted(not), null, String(not));
});

test('a listed film is fetched into a folder named after it, every file checked against what the Community lists', async (t) => {
  const lib = library(t);
  const files = listed();
  const seen = [];
  const folder = await fetchHostedProject({ owner: 'mika', name: 'rain-night', manifest: manifestOf(files) }, { library: lib, fetch: hosting({ title: '雨夜', files }), onProgress: (p) => seen.push(p.phase) });
  assert.equal(folder, join(lib, '雨夜'));
  for (const [path, bytes] of Object.entries(FILM)) assert.ok(readFileSync(join(folder, ...path.split('/'))).equals(bytes), path);
  assert.deepEqual([seen[0], seen.at(-1)], ['lookup', 'download']);
  /* a second one lands beside the first, never over it */
  assert.equal(await fetchHostedProject({ owner: 'mika', name: 'rain-night', manifest: null }, { library: lib, fetch: hosting({ title: '雨夜', files }) }), join(lib, '雨夜 2'));
});

test('a file of Studio\'s that no plugin here shares is left out of a listed film, not the film: a later OpenFilm may share more of that folder', async (t) => {
  const lib = library(t);
  const more = { ...FILM, '.openfilm/later.json': Buffer.from('{"a":1}'), '.openfilm/history/1.json': Buffer.from('{"b":2}'), '.film/later.json': Buffer.from('{"c":3}') };
  const files = listed(more);
  /* the digest is the whole list's, as the Community lists it */
  const folder = await fetchHostedProject({ owner: 'mika', name: 'rain-night', manifest: manifestOf(files) }, { library: lib, fetch: hosting({ title: '雨夜', files }, more) });
  for (const path of Object.keys(FILM)) assert.ok(existsSync(join(folder, ...path.split('/'))), path);
  for (const path of ['.openfilm/later.json', '.openfilm/history/1.json']) assert.ok(!existsSync(join(folder, ...path.split('/'))), path);
});

test('a film that is not the one listed, or not whole, is not kept: nothing is left behind', async (t) => {
  const lib = library(t);
  const files = listed();
  const film = { owner: 'mika', name: 'rain-night', manifest: manifestOf(files) };
  const failing = async (answer, bytes, why) => {
    await assert.rejects(fetchHostedProject(film, { library: lib, fetch: hosting(answer, bytes) }), why);
    assert.deepEqual(readdirSync(lib), []);
  };
  /* the service lists other files than the Community reviewed */
  await failing({ title: 'x', files: [...files, { path: 'extra.js', bytes: 3, sha256: sha(Buffer.from('abc')), url: 'https://storage.test/extra.js' }] }, FILM, /not the one the Community lists/);
  /* a file's bytes are not the ones listed: longer, or other */
  await failing({ title: 'x', files }, { ...FILM, 'film.html': Buffer.from('<film>changed and longer</film>') }, /not what the Community lists/);
  await failing({ title: 'x', files }, { ...FILM, 'film.html': Buffer.from('<film>x</film>') }, /not what the Community lists/);
  /* paths that leave the folder, or name a tool's own */
  const escaping = (path) => [...files.slice(0, 2), { ...files[2], path }];
  for (const path of ['../outside.txt', '.git/config', 'a/../../b', 'node_modules/x.js']) {
    await assert.rejects(fetchHostedProject({ ...film, manifest: null }, { library: lib, fetch: hosting({ title: 'x', files: escaping(path) }) }), /not a film/, path);
  }
  await failing({ title: 'x', files: files.slice(1) }, FILM, (e) => e.code === 'not-a-project');
  await failing(new Response(null, { status: 404 }), FILM, (e) => e.code === 'access' && /no longer in the Community/.test(e.message));
  await failing({ title: 'x', files }, {}, (e) => e.code === 'network');
  await assert.rejects(fetchHostedProject(film, { library: lib, maxBytes: 5, fetch: hosting({ title: 'x', files }) }), (e) => e.code === 'too-big');
  assert.ok(!existsSync(join(lib, '..', 'outside.txt')));
});

test('the examples index: a film shared from OpenFilm is one of the examples, under its account, fetched from OpenFilm\'s service', (t) => {
  library(t);
  const digest = 'b'.repeat(64);
  const github = { name: 'one-prompt', owner: 'openfilm', repo: 'https://github.com/openfilm/examples', path: 'one-prompt', commit: 'a'.repeat(40), title: 'One Prompt', poster: 'look.jpg', duration: '1:31' };
  const shared = { name: 'rain-night', owner: 'mika', via: 'openfilm', version: 2, title: '雨夜', description: 'Rain.', poster: { size: 9, sha256: 'c'.repeat(64) }, duration: 42.3, category: 'music-video', license: 'CC-BY-4.0', hosted: { parts: ['edit'], files: 3, bytes: 99, manifest: digest, remixable: true } };
  const examples = readExamples({ version: 1, examples: [github, shared, { ...shared, owner: 'Mika' }, { ...shared, name: 'no-digest', hosted: {} }, { ...shared, name: 'other', owner: 'noor' }] });
  /* one listed from a repository, as before the Community was OpenFilm's own, is none */
  assert.deepEqual(examples.map((e) => e.id), ['mika.rain-night', 'noor.other']);
  assert.deepEqual(examples[0], {
    id: 'mika.rain-night', title: '雨夜', description: 'Rain.', poster: 'https://service.test/v1/community/films/mika/rain-night/poster', posterSha256: 'c'.repeat(64), video: null, duration: 42.3,
    url: `https://service.test/v1/community/films/mika/rain-night#${digest}`, category: 'music-video', segments: [], owner: 'mika', shared: true,
    contents: { parts: ['edit'], files: 3, bytes: 99 },
  });
  /* the address it is fetched at is one a fetch takes as a listed film's */
  assert.deepEqual(parseHosted(examples[0].url), { owner: 'mika', name: 'rain-night', manifest: digest });
  /* what it loads from other sites, as its listing says it: each a site, maybe a library; anything else is not said */
  const network = [{ host: 'cdn.jsdelivr.net', name: 'three.js', version: '0.184.0' }, { host: 'fonts.googleapis.com', name: 'Google Fonts' }, { host: 'a b' }, { name: 'no host' }, 'x'];
  assert.deepEqual(readExamples({ version: 1, examples: [{ ...shared, network }] })[0].network, network.slice(0, 2));
  assert.equal(readExamples({ version: 1, examples: [{ ...shared, network: 'three.js' }] })[0].network, undefined);
});

test('video only requires a current export and explicit consent without any project parts', async (t) => {
  const { root } = project(t);
  const cloud = service({});
  const video = (more = {}, render) => startFilmShare(root, request({ videoOnly: true, parts: [], ...more }), { ...how(), render, fetch: cloud.get });
  for (const invalid of [{ parts: undefined }, { parts: ['edit'] }, { parts: ['media'] }, { videoOnly: 'true', parts: ['edit'] }, { agreed: false }]) {
    await assert.rejects(video(invalid), (e) => e.status === 400 && e.extra.code === 'invalid');
  }
  const missing = await done((await video()).job);
  assert.equal(missing.code, 'render');
  const failed = await done((await video({}, async () => { throw new HttpError(422, 'Render failed.', { code: 'render-memory' }); })).job);
  assert.equal(failed.code, 'render-memory');
  const file = join(root, 'Rain Night.mp4');
  writeFileSync(file, 'old export');
  utimesSync(file, 1000, 1000);
  const stale = await done((await video({}, async () => {})).job);
  assert.equal(stale.code, 'render');
  assert.deepEqual(cloud.calls, []);
});

test('video only publishes playback and poster without the edit, even when the service refuses or requests other files', { skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg here' }, async (t) => {
  const { root, files } = project(t, { more: {
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'private', src: '../../宋体-山水有弧度.html', time: [0, 3] }] }] }),
    '.openfilm/community.json': JSON.stringify({ owner: 'mika', name: 'other-film', project: 'abc' }),
  } });
  const route = 'POST /v1/community/films/video';
  const commit = 'POST /v1/community/submissions/sub-9/commit';
  const file = join(root, 'Rain Night.mp4');
  let renders = 0;
  const video = async (fetch) => done((await startFilmShare(root, request({ videoOnly: true, parts: [] }), {
    ...how(), fetch,
    check: async () => assert.fail('a playback does not need the missing HTML page'),
    render: async () => {
      renders++;
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-c:v', 'libx264', file]);
    },
  })).job);
  const cloud = service({
    [route]: ({ body }) => ({
      submission: submission('uploading'),
      uploads: [body.poster, ...body.playback.files].map(({ sha256, bytes }) => ({
        sha256, url: 'https://storage.test/' + sha256, headers: { 'content-length': String(bytes) },
      })),
    }),
    [commit]: { submission: submission('reviewing') },
  });
  const sent = await video(cloud.get);
  assert.deepEqual([sent.state, sent.error], ['done', undefined]);
  assert.deepEqual(cloud.calls.map((c) => c.what), [route, commit]);
  const { playback, ...body } = cloud.calls[0].body;
  const { parts: _parts, ...words } = request();
  assert.deepEqual(body, { ...words, videoOnly: true, durationMs: 3000, multipart: true, poster: { bytes: JPEG.length, sha256: sha(JPEG) } });
  assert.equal(playback.master, 'master.m3u8');
  assert.deepEqual(new Set(cloud.puts.keys()), new Set([sha(JPEG), ...playback.files.map((f) => f.sha256)]));
  assert.equal((await sharedFilmOf(root)).name, 'other-film');
  for (const status of [404, 405, 501, 409]) {
    const unsupported = service({ [route]: Response.json({ error: 'in_progress' }, { status }) });
    const refused = await video(unsupported.get);
    assert.equal(refused.code, status === 409 ? 'in_progress' : 'video-unavailable');
    assert.deepEqual(unsupported.calls.map((c) => c.what), [route]);
    assert.equal(unsupported.puts.size, 0);
  }
  for (const source of [files['film.html'], files['assets/clip.mp4'], readFileSync(file)]) {
    const extra = service({ [route]: { submission: submission('uploading'), uploads: [
      { sha256: sha(JPEG), url: 'https://storage.test/poster', headers: {} },
      { sha256: sha(source), url: 'https://storage.test/private', headers: {} },
    ] } });
    assert.equal((await video(extra.get)).state, 'failed');
    assert.equal(extra.puts.size, 0);
  }
  assert.equal(renders, 1, 'the current render is reused');
});

test('with its render, a film is shared with what it is played from (made here once), its render said, large files in parts', { skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg here' }, async (t) => {
  const { root } = project(t);
  /* its render: `<folder>.mp4` beside film.html, three seconds with sound */
  const render = join(root, 'Rain Night.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', render]);
  const seen = {};
  const parts = new Map();
  let completed = null;
  const cloud = service({
    'POST /v1/community/films': (call) => {
      seen.asked = call.body;
      const all = [call.body.poster, ...call.body.files, ...(call.body.playback?.files ?? [])];
      const large = call.body.files.find((f) => f.path === call.body.render);
      /* its render in two parts, the rest whole */
      return {
        submission: submission('uploading'),
        uploads: [...new Map(all.filter((f) => f !== large).map((f) => [f.sha256, f])).values()].map((f) => ({ sha256: f.sha256, url: `https://storage.test/${f.sha256}`, headers: { 'content-length': String(f.bytes) } })),
        multipart: [{ sha256: large.sha256, uploadId: 'up-1', partBytes: Math.ceil(large.bytes / 2), parts: [1, 2].map((n) => ({ n, url: `https://parts.test/${n}`, headers: { 'content-length': String(n === 1 ? Math.ceil(large.bytes / 2) : large.bytes - Math.ceil(large.bytes / 2)) } })) }],
      };
    },
    [`POST /v1/community/uploads/${sha(readFileSync(render))}/complete`]: (call) => { completed = call.body; return { sha256: 'x' }; },
    'POST /v1/community/submissions/sub-9/commit': { submission: submission('reviewing') },
  });
  const get = async (url, init = {}) => {
    if (String(url).startsWith('https://parts.test/')) {
      parts.set(Number(String(url).split('/').pop()), Buffer.from(await new Response(init.body).arrayBuffer()));
      return new Response(null, { status: 200, headers: { etag: `"etag-${String(url).split('/').pop()}"` } });
    }
    return cloud.get(url, init);
  };
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: get })).job);
  assert.deepEqual([ended.state, ended.error], ['done', undefined]);
  assert.equal(seen.asked.render, 'Rain Night.mp4');
  assert.equal(seen.asked.multipart, true);
  const preview = (id = 'sub-9') => reviewPreview('films/mika/rain-night', id, async (project) => {
    assert.equal(project, 'abc');
    return { path: root };
  });
  assert.deepEqual(await preview(), { project: 'abc', name: 'Rain Night.mp4', sha256: sha(readFileSync(render)) });
  assert.equal(await preview('sub-8'), null);
  process.env.OPENFILM_API_KEY = 'ofk_another_key';
  assert.equal(await preview(), null);
  process.env.OPENFILM_API_KEY = 'ofk_test_key';
  const played = seen.asked.playback;
  assert.deepEqual([played.master, played.preview, played.frames.path, played.frames.columns], ['master.m3u8', 'preview.mp4', 'frames.jpg', 10]);
  /* a 360p render comes in 360p alone */
  assert.deepEqual(played.files.map((f) => f.path).filter((p) => p.endsWith('.m3u8')).sort(), ['master.m3u8', 'v0/index.m3u8']);
  /* the size's init piece goes up with it: without it no player can start */
  assert.ok(played.files.some((f) => /^v0\/init(_0)?\.mp4$/.test(f.path)));
  assert.ok(played.files.every((f) => f.bytes > 0 && /^[a-f0-9]{64}$/.test(f.sha256)));
  /* each part what it is of the render, the whole said done with what the storage answered */
  assert.ok(Buffer.concat([parts.get(1), parts.get(2)]).equals(readFileSync(render)));
  assert.deepEqual(completed, { uploadId: 'up-1', parts: [{ n: 1, etag: 'etag-1' }, { n: 2, etag: 'etag-2' }] });
  /* what it is played from is kept in Studio's folder of the project, never one of its files */
  assert.ok(!seen.asked.files.some((f) => f.path.startsWith('.openfilm/community/')));
  assert.ok(existsSync(join(root, '.openfilm', 'community', 'playback')));
  writeFileSync(render, 'a newer export');
  assert.equal(await preview(), null);
  rmSync(render);
  assert.equal(await preview(), null);
});

test('a film with caption tracks is played as its render is: the video alone, no subtitles beside it', { skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg here' }, async (t) => {
  const { root } = project(t, { more: {
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [], captions: { src: 'captions/中文.vtt', srclang: 'zh-CN', label: '中文' } },
      { clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }, { id: 'c1', src: 'assets/still.png', at: 2, time: [0, 1] }] },
    ] }),
    'captions/中文.vtt': 'WEBVTT\n\nc1\n00:00:00.200 --> 00:00:01.800\nRain again\n',
  } });
  const render = join(root, 'Rain Night.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-c:v', 'libx264', render]);
  /* a note an earlier Studio left (its render made with them apart) changes nothing */
  mkdirSync(join(root, '.openfilm', 'community'), { recursive: true });
  writeFileSync(join(root, '.openfilm', 'community', 'render.json'), JSON.stringify({ render: 'Rain Night.mp4', captions: 'apart' }));
  assert.equal(Object.hasOwn((await filmShareable(root, 3)).render ?? {}, 'captions'), false);
  const seen = {};
  const cloud = service({
    'POST /v1/community/films': (call) => { seen.asked = call.body; return { submission: submission('uploading'), uploads: [] }; },
    'POST /v1/community/submissions/sub-9/commit': { submission: submission('reviewing') },
  });
  const ended = await done((await startFilmShare(root, request(), { ...how({ duration: async () => 3000 }), fetch: cloud.get })).job);
  assert.deepEqual([ended.state, ended.error], ['done', undefined]);
  assert.equal(seen.asked.playback.master, 'master.m3u8');
  assert.ok(!seen.asked.playback.files.some((f) => f.path.startsWith('subs/') || f.path === 'captioned.m3u8'), seen.asked.playback.files.map((f) => f.path).join(' '));
  assert.ok(!existsSync(join(root, '.openfilm', 'community', 'captions')));
});

test('making a film one\'s own does not fetch its render: it plays and renders again there', async (t) => {
  const { root } = project(t);
  const library = join(dirname(root), 'library');
  mkdirSync(library, { recursive: true });
  const body = (text) => Buffer.from(text);
  const files = [{ path: 'film.html', data: body(filmHtml({ tracks: [{ clips: [{ id: 'pic', src: 'assets/a.png', at: 0, time: [0, 1] }] }] })) }, { path: 'assets/a.png', data: body('a picture') }, { path: 'Rain Night.mp4', data: body('the render') }];
  const listed = files.map((f) => ({ path: f.path, bytes: f.data.length, sha256: sha(f.data), url: `https://files.test/${f.path}` }));
  const fetched = [];
  const get = async (url) => {
    if (String(url).includes('/v1/community/films/mika/rain-night')) return Response.json({ film: { title: 'Rain Night', files: listed, render: 'Rain Night.mp4' } });
    fetched.push(String(url));
    return new Response(files.find((f) => `https://files.test/${f.path}` === String(url)).data);
  };
  const folder = await fetchHostedProject({ owner: 'mika', name: 'rain-night', manifest: manifestOf(listed.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))) }, { library, fetch: get });
  assert.deepEqual(fetched.sort(), ['https://files.test/assets/a.png', 'https://files.test/film.html']);
  assert.ok(existsSync(join(folder, 'film.html')));
  assert.ok(!existsSync(join(folder, 'Rain Night.mp4')));
});

test('making a film one\'s own fetches what it lists as its render when the film plays that file: a clip shared as a render', async (t) => {
  const { root } = project(t);
  const library = join(dirname(root), 'library');
  mkdirSync(library, { recursive: true });
  const body = (text) => Buffer.from(text);
  /* as a film was listed (2026-12): its one clip, named as a render, taken for its render when it was shared */
  const files = [{ path: 'film.html', data: body('<html><body><section><video src="./liangge-women.mp4#t=0" at="0"></video></section></body></html>') }, { path: 'README.md', data: body('# 两个我们') }, { path: 'liangge-women.mp4', data: body('the film\'s only clip') }];
  const listed = files.map((f) => ({ path: f.path, bytes: f.data.length, sha256: sha(f.data), url: `https://files.test/${f.path}` }));
  const fetched = [];
  const get = async (url) => {
    if (String(url).includes('/v1/community/films/ran/liangge-women')) return Response.json({ film: { title: '两个我们', files: listed, render: 'liangge-women.mp4' } });
    fetched.push(String(url));
    return new Response(files.find((f) => `https://files.test/${f.path}` === String(url)).data);
  };
  const progress = [];
  const folder = await fetchHostedProject({ owner: 'ran', name: 'liangge-women', manifest: manifestOf(listed.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))) }, { library, fetch: get, onProgress: (p) => progress.push(p) });
  assert.deepEqual(fetched.sort(), ['https://files.test/README.md', 'https://files.test/film.html', 'https://files.test/liangge-women.mp4']);
  assert.equal(readFileSync(join(folder, 'liangge-women.mp4'), 'utf8'), 'the film\'s only clip');
  assert.equal(progress.at(-1).percent, 100);
  /* what the light copy of a film's page takes is as before: never its render */
  const light = join(dirname(root), 'light');
  mkdirSync(light, { recursive: true });
  fetched.length = 0;
  await fetchHostedProject({ owner: 'ran', name: 'liangge-women', manifest: null }, { library: light, fetch: get, only: (f) => f.path === 'README.md' });
  assert.deepEqual(fetched, ['https://files.test/README.md']);
});

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
/** A video of `seconds` at `file`, made by ffmpeg. */
const video = (/** @type {string} */ file, seconds = 2) => {
  mkdirSync(dirname(file), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=25:duration=${seconds}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
};

test('a film whose length Studio never learnt (a cover of its own, nothing drawn since an edit) is as long as its render, while that is current', { skip: !ffmpeg && 'no ffmpeg here' }, async (t) => {
  const { root } = project(t);
  assert.equal((await filmShareable(root)).duration, undefined, 'no render, nothing drawn: not known');
  video(join(root, 'Rain Night.mp4'), 3);
  const shown = await filmShareable(root);
  assert.ok(Math.abs(shown.duration - 3) < 0.2, `its render's length (${shown.duration})`);
  /* the chapters its picture track gives, to that length */
  assert.deepEqual(shown.chapters, await filmChapters(root, shown.duration));
  assert.equal(await renderLength(join(root, 'nothing.mp4')), null);
  /* the film changed after its render: the render is not how long it is */
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(root, 'film.html'), later, later);
  const changed = await filmShareable(root);
  assert.deepEqual([changed.render?.stale, changed.duration], [true, undefined]);
});

test('a video exported before becomes its render: named for its folder, the render before trashed, dated as it began; what is no video is refused', { skip: !ffmpeg && 'no ffmpeg here' }, async (t) => {
  const { root, dir } = project(t);
  const trashed = [];
  const trash = async (/** @type {string} */ at, /** @type {string} */ name) => { trashed.push(name); rmSync(join(at, name)); };
  /* an export of it made elsewhere, begun after its last edit: offered; one begun before an edit: offered as stale */
  const out = join(dir, 'Movies', 'Rain Night 2.mp4');
  video(out, 2);
  const edited = statSync(join(root, 'film.html')).mtimeMs;
  const jobs = [
    { id: 'e1', kind: 'video', status: 'done', outputs: [out], startedAt: edited + 5000, at: edited, finishedAt: edited + 9000 },
    { id: 'e2', kind: 'video', status: 'done', outputs: [out], startedAt: edited - 60_000, at: edited - 60_000, finishedAt: edited - 50_000 },
    { id: 'e3', kind: 'gif', status: 'done', outputs: [out], startedAt: edited + 5000, at: edited, finishedAt: edited + 9000 },
    { id: 'e4', kind: 'video', status: 'failed', outputs: [out], startedAt: edited + 5000, at: edited, finishedAt: null },
    { id: 'e5', kind: 'video', status: 'done', outputs: [join(dir, 'gone.mp4')], startedAt: edited + 5000, at: edited, finishedAt: edited + 9000 },
  ];
  assert.deepEqual((await exportedVideos(root, jobs)).map((x) => [x.id, x.name, x.stale]), [['e1', 'Rain Night 2.mp4', false], ['e2', 'Rain Night 2.mp4', true]]);
  /* used: copied in under its folder's name, dated as the export began, so it is the film as it is now */
  video(join(root, 'Rain Night.mov'), 1);
  const put = await putRender(root, { file: out, madeAt: jobs[0].startedAt }, trash);
  assert.deepEqual([put.name, trashed], ['Rain Night.mp4', ['Rain Night.mov']]);
  assert.ok(existsSync(out), 'the export itself is left where it is');
  const shown = await filmShareable(root);
  assert.deepEqual([shown.render?.name, shown.render?.stale], ['Rain Night.mp4', false]);
  assert.ok(Math.abs(shown.duration - 2) < 0.2);
  /* the stale one: in, but said changed since */
  await putRender(root, { file: out, madeAt: jobs[1].startedAt }, trash);
  assert.equal((await filmShareable(root)).render?.stale, true);
  /* what is no video, or not a kind a film plays from, is refused and leaves the render as it was */
  const fake = join(dir, 'fake.mp4');
  writeFileSync(fake, 'not a video at all');
  await assert.rejects(putRender(root, { file: fake }, trash), (e) => e.status === 415 && e.extra.code === 'not-video');
  writeFileSync(join(dir, 'notes.txt'), 'x');
  await assert.rejects(putRender(root, { file: join(dir, 'notes.txt') }, trash), (e) => e.status === 415);
  await assert.rejects(putRender(root, { file: join(dir, 'gone.mp4') }, trash), (e) => e.status === 404);
  assert.deepEqual(readdirSync(root).filter((f) => /^Rain Night\.|putting$/.test(f)), ['Rain Night.mp4']);
});

test('a film whose render is larger than the Community takes is shared with it made smaller, by its name; the rest too large names its largest file (#679)', { skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg here' }, async (t) => {
  const { root } = project(t, { more: { 'assets/clip.mp4': 'a clip larger than the rest of it '.repeat(400) } });
  const render = join(root, 'Rain Night.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-c:v', 'libx264', '-x264-params', 'nal-hrd=cbr:force-cfr=1', '-b:v', '20M', '-minrate', '20M', '-maxrate', '20M', '-bufsize', '10M', '-c:a', 'aac', '-shortest', render]);
  const own = readFileSync(render);
  /* a render goes as it is up to 4 GiB (River, 2026-12-19), its other files up to 4 GiB in all */
  assert.deepEqual([FILM_LIMITS.renderBytes, FILM_LIMITS.bytes, FILM_LIMITS.fileBytes], [4096 * 1024 * 1024, 4096 * 1024 * 1024, 4096 * 1024 * 1024]);
  /* what a render may be, made small enough for a test's render to be more; and more than one other file may be: still
     its render, never left out as too large */
  const limits = { ...FILM_LIMITS };
  t.after(() => Object.assign(FILM_LIMITS, limits));
  FILM_LIMITS.renderBytes = 3 * 1024 * 1024;
  FILM_LIMITS.fileBytes = 3 * 1024 * 1024;
  assert.ok(own.length > FILM_LIMITS.renderBytes);
  /* not a problem before it goes: it is made smaller as it does */
  assert.equal((await filmShareable(root)).problem, undefined);
  const seen = {};
  const cloud = sharing(seen);
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: cloud.get })).job);
  assert.deepEqual([ended.state, ended.error], ['done', undefined]);
  assert.equal(seen.asked.render, 'Rain Night.mp4');
  const sent = seen.asked.files.find((f) => f.path === 'Rain Night.mp4');
  assert.ok(sent.bytes <= FILM_LIMITS.renderBytes, `sent ${sent.bytes}`);
  assert.notEqual(sent.sha256, sha(own));
  const local = await reviewPreview('films/mika/rain-night', 'sub-9', async () => ({ path: root }));
  assert.equal(local?.sha256, sha(own), 'preview uses the original export when the upload was compressed');
  assert.equal(cloud.puts.get(sent.sha256).length, sent.bytes, 'what went up is the smaller one');
  assert.ok(readFileSync(render).equals(own), 'the project\'s own render is left as it is');
  assert.ok(!seen.asked.files.some((f) => f.path.startsWith('.openfilm/community/')));
  /* what is too large besides its render: said, with its largest file */
  FILM_LIMITS.bytes = 4000;
  const over = await filmShareable(root);
  assert.deepEqual([over.problem, over.file], ['too-big', 'assets/clip.mp4']);
});

test('with server encoding the upload has one render, no streaming files and no unrelated drafts', async (t) => {
  const { root } = project(t, { more: { 'Rain Night.mp4': 'opaque to the client', 'art/built.png': 'dynamic' } });
  const seen = {};
  const cloud = sharing(seen);
  const get = (url, init) => String(url).endsWith('/film-playback') ? Response.json({ transcode: true }) : cloud.get(url, init);
  const check = async () => ({ files: ['art/built.png'], missing: [], outside: [], failed: [], network: [], partial: [] });
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: get, check })).job);
  assert.deepEqual([ended.state, ended.error], ['done', undefined]);
  assert.equal(seen.asked.transcode, true);
  assert.equal(seen.asked.playback, undefined);
  assert.equal(seen.asked.render, 'Rain Night.mp4');
  const names = seen.asked.files.map((f) => f.path);
  assert.equal(names.filter((p) => p === 'Rain Night.mp4').length, 1);
  assert.ok(names.includes('art/built.png'));
  assert.ok(!names.includes('assets/unused.mov'));
});

test('a broken edit is stopped before the render and upload, even without the publish page', async (t) => {
  const { root } = project(t, { more: { 'assets/clip.mp4': undefined } });
  const cloud = sharing();
  let rendered = false;
  const job = await startFilmShare(root, request(), { ...how(), fetch: cloud.get, render: async () => { rendered = true; } });
  const refused = await done(job.job);
  assert.deepEqual([refused.state, refused.code, refused.item], ['failed', 'remix-missing', 'assets/clip.mp4']);
  assert.equal(rendered, false);
  assert.deepEqual(cloud.calls, []);
});

const hostedFilm = { owner: 'mika', name: 'rain-night', manifest: null };

test('legacy controls and unambiguous Unicode and case differences are repaired only in a verified copy', async (t) => {
  const lib = library(t);
  const original = '<section><video src="assets/CAFE\u0301.mp4" controls="false" at="0"></video></section>';
  const bytes = { 'film.html': Buffer.from(original), 'assets/café.mp4': Buffer.from('clip') };
  const files = listed(bytes);
  const fetch = hosting({ files }, bytes);
  const folder = await fetchHostedProject({ ...hostedFilm, manifest: manifestOf(files) }, { library: lib, fetch });
  const edited = readFileSync(join(folder, 'film.html'), 'utf8');
  assert.equal(readFilmFile(edited).value.tracks[0].clips[0].src, 'assets/café.mp4');
  assert.equal(bytes['film.html'].toString(), original);
  assert.ok(!edited.includes('controls='));
});

test('an external clip stops before media download. A separate request can use only the finished video', { skip: !ffmpeg }, async (t) => {
  const lib = library(t);
  const source = join(lib, 'source.mp4');
  video(source, 1);
  const bytes = {
    'film.html': Buffer.from('<section><video src="../../assets/absent.mp4" at="0"></video></section>'),
    'unused.mov': Buffer.from('heavy'),
    'movie.mp4': readFileSync(source),
  };
  const get = hosting({ files: listed(bytes), render: 'movie.mp4' }, bytes);
  const downloaded = [];
  const fetch = (url) => {
    if (String(url).startsWith('https://storage.test/')) downloaded.push(String(url).split('/').pop());
    return get(url);
  };
  await assert.rejects(fetchHostedProject(hostedFilm, { library: lib, fetch }), { code: 'remix-video', message: '../../assets/absent.mp4' });
  assert.deepEqual(downloaded, ['film.html']);
  assert.deepEqual(readdirSync(lib), ['source.mp4']);
  const folder = await fetchHostedProject(hostedFilm, { library: lib, fetch, videoOnly: true });
  assert.deepEqual(downloaded, ['film.html', 'movie.mp4']);
  const edit = readFilmFile(readFileSync(join(folder, 'film.html'), 'utf8')).value;
  assert.equal(edit.tracks.length, 1);
  assert.equal(edit.tracks[0].clips[0].src, 'assets/video.mp4');
  assert.deepEqual(readFileSync(join(folder, 'assets/video.mp4')), bytes['movie.mp4']);
});

test('a transient failure retries one file and the finished project appears only after verification', async (t) => {
  const lib = library(t);
  const get = hosting({ files: listed(), title: 'Rain' });
  let tries = 0;
  const fetch = (url) => {
    if (String(url).endsWith('.mp4') && !tries++) return new Response(null, { status: 503 });
    return get(url);
  };
  let verified = false;
  const preview = async (folder, check) => {
    assert.ok(!existsSync(join(lib, 'Rain')));
    assert.ok(existsSync(join(folder, 'film.html')));
    await check('http://127.0.0.1:1/');
    verified = true;
  };
  const folder = await fetchHostedProject(hostedFilm, { library: lib, fetch, preview });
  assert.equal(tries, 2);
  assert.equal(verified, true);
  assert.equal(folder, join(lib, 'Rain'));
  assert.deepEqual(readdirSync(lib), ['Rain']);
});

test('two names resolving to the same destination are refused before writing', async (t) => {
  const lib = library(t);
  for (const path of ['.film/canvas.json', 'assets/雨 窗.MP4', 'assets']) {
    const bytes = { ...FILM, [path]: Buffer.from('other') };
    const fetch = hosting({ files: listed(bytes) }, bytes);
    await assert.rejects(fetchHostedProject(hostedFilm, { library: lib, fetch }), { code: path.endsWith('.MP4') ? 'failed' : 'not-a-project' });
    assert.deepEqual(readdirSync(lib), []);
  }
});

test('editing a source during rendering stops the upload before it can mix two edits', async (t) => {
  const { root } = project(t);
  const cloud = sharing();
  const render = async () => {
    writeFileSync(join(root, 'Rain Night.mp4'), 'render');
    writeFileSync(join(root, 'assets/clip.mp4'), 'new footage');
  };
  const ended = await done((await startFilmShare(root, request(), { ...how(), fetch: cloud.get, render })).job);
  assert.deepEqual([ended.state, ended.code, ended.item], ['failed', 'project-changed', 'assets/clip.mp4']);
  assert.deepEqual(cloud.calls, []);
});

test('a failed download aborts every writer before the temporary folder is removed', async (t) => {
  const lib = library(t);
  const get = hosting({ files: listed() });
  const started = Promise.withResolvers();
  let stopped = false;
  const fetch = async (url, init) => {
    if (String(url).endsWith('.mp4')) {
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => { stopped = true; reject(init.signal.reason); }, { once: true });
        started.resolve();
      });
    }
    if (String(url).endsWith('canvas.json')) {
      await started.promise;
      return new Response('mismatching bytes');
    }
    return get(url);
  };
  await assert.rejects(fetchHostedProject(hostedFilm, { library: lib, fetch }), { code: 'failed' });
  assert.ok(stopped);
  assert.deepEqual(readdirSync(lib), []);
});

test('an unavailable edit keeps its poster and film page, and even a stale link stops before downloading media', async (t) => {
  const lib = library(t);
  const files = listed();
  const entry = { via: 'openfilm', owner: 'mika', name: 'rain-night', title: 'Rain', hosted: { manifest: manifestOf(files), remixable: false } };
  const [film] = readExamples({ examples: [entry] });
  assert.equal(film.remixable, false);
  assert.match(film.poster, /rain-night\/poster/);
  const get = hosting({ files, remixable: false });
  const fetch = (url) => {
    assert.ok(!String(url).startsWith('https://storage.test/'));
    return get(url);
  };
  await assert.rejects(fetchHostedProject(hostedFilm, { library: lib, fetch }), { code: 'remix-incomplete' });
  assert.deepEqual(readdirSync(lib), []);
});

test('an isolated publication collects only reachable assets and repairs portable paths without changing the edit', async (t) => {
  const { root } = project(t);
  const original = filmHtml({ tracks: [{ clips: [{ id: 'clip', src: 'C:\\old folder\\CLIP.mp4', at: 0 }, { id: 'still', src: 'file:///old/still.png', at: 3, time: [0, 1] }] }] });
  writeFileSync(join(root, 'film.html'), original);
  const seen = {};
  const cloud = sharing(seen);
  const { job } = await startFilmShare(root, request(), { ...how(),
    fetch: (url, init) => String(url).endsWith('/film-playback') ? Promise.resolve(Response.json({ transcode: true })) : cloud.get(url, init),
    preview: async (copy, run) => {
      assert.notEqual(root, copy);
      assert.equal(existsSync(join(copy, 'assets/unused.mov')), false);
      assert.equal(existsSync(join(copy, '.openfilm/chat/a.json')), false);
      await run('http://127.0.0.1/');
    },
    render: async (_, signal, copy) => {
      assert.notEqual(root, copy);
      assert.equal(signal.aborted, false);
      writeFileSync(join(root, 'assets/clip.mp4'), 'next version');
      writeFileSync(join(copy, 'Rain Night.mp4'), 'render');
    },
  });
  const result = await done(job);
  assert.equal(result.state, 'done', JSON.stringify(result));
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), original);
  assert.equal(seen.asked.files.find(f => f.path === 'assets/clip.mp4').sha256, sha('a clip, as far as this test goes'));
  assert.ok(!seen.asked.files.some(f => f.path === 'assets/unused.mov'));
  assert.equal(existsSync(join(root, 'Rain Night.mp4')), false);
  const preview = await reviewPreview(result.submission.film.id, result.submission.id, async () => ({ path: root }));
  assert.equal(readFileSync(preview.cached, 'utf8'), 'render');
  assert.equal(preview.sha256, seen.asked.files.find(f => f.path === seen.asked.render).sha256);
});

test('review shows a replacement exported in the background and leaves the old project movie alone', async (t) => {
  const { root } = project(t, { more: { 'Rain Night.mp4': 'old movie' } });
  const file = join(root, 'Rain Night.mp4');
  utimesSync(file, 1, 1);
  const cloud = sharing();
  const { job } = await startFilmShare(root, request(), how({
    preview: async (_, run) => run('http://127.0.0.1/'),
    fetch: (url, init) => String(url).endsWith('/film-playback') ? Promise.resolve(Response.json({ transcode: true })) : cloud.get(url, init),
    render: async (_, signal, copy) => writeFileSync(join(copy, 'Rain Night.mp4'), 'updated movie'),
  }));
  const result = await done(job);
  assert.equal(result.state, 'done', JSON.stringify(result));
  const preview = () => reviewPreview(result.submission.film.id, result.submission.id, async () => ({ path: root }));
  const { cached } = await preview();
  assert.equal(readFileSync(cached, 'utf8'), 'updated movie');
  assert.equal(readFileSync(file, 'utf8'), 'old movie');
  rmSync(cached);
  assert.equal(await preview(), null, 'an older export is never substituted after cache cleanup');
  writeFileSync(file, 'updated movie');
  assert.equal((await preview()).project, 'abc');
});

test('a file:// address written on a Mac is a path on Windows too, one with a disk or a computer as Windows reads it', async () => {
  const { fileAddress } = await import('./publication.mjs');
  assert.equal(fileAddress('file:///old/a%20still.png', true), '/old/a still.png');
  assert.equal(fileAddress('file:///C:/old/still.png', true), 'C:\\old\\still.png');
  assert.equal(fileAddress('file://nas/old/still.png', true), '\\\\nas\\old\\still.png');
  assert.equal(fileAddress('file:///old/a%20still.png', false), '/old/a still.png');
  assert.throws(() => fileAddress('file:///old%2Fstill.png', true));
});

test('publish preflight uses on-disk spellings for nested CSS, fonts, srcset and a moved image, never guesses duplicate takes', async (t) => {
  const { publicationPlan } = await import('./publication.mjs');
  const { root } = project(t, { more: {
    'film.html': '<section><iframe src="slides/title.html#t=0,3"></iframe></section>',
    'slides/Title.html': '<link href="/styles/site.css" rel="stylesheet"><img srcset="old/A.png 1x, old/B.png 2x">',
    'styles/site.css': '@import "print.css"; @font-face {src: url(../type/MAIN.woff2)}',
    'styles/print.css': 'body{background:url("../assets/still.png")}',
    'type/main.woff2': 'font', 'images/A.png': 'A', 'images/B.png': 'B', 'images/C.png': 'unused',
    'one/take.png': 'A', 'two/take.png': 'B',
  } });
  const plan = await publicationPlan(root, ['type/MAIN.woff2']);
  const files = (await filmParts(root, [], plan)).parts.edit.map(f => f.name);
  for (const n of ['slides/Title.html', 'styles/print.css', 'assets/still.png', 'images/A.png', 'images/B.png', 'type/main.woff2']) assert.ok(files.includes(n), n);
  assert.ok(!files.includes('images/C.png'));
  const checked = await filmShareable(root, 3, { state: 'done', files: ['type/MAIN.woff2'], missing: [], failed: [], network: [], partial: [] }, true);
  assert.equal(checked.problem, undefined);
  writeFileSync(join(root, 'film.html'), '<section><img src="lost/take.png#t=0,3"></section>');
  const problem = await filmShareable(root, 3, null, true);
  assert.deepEqual([problem.problem, problem.file], ['remix-missing', 'lost/take.png']);
});

test('recovery after a process restart uses the frozen bytes and only the missing part, with no signed URL in the journal', async (t) => {
  const { asking } = await import('openfilm/kernel/server/http');
  const { holdShares, resumeShares } = await import('openfilm/kernel/server/community-share');
  const { root, dir } = project(t, { more: { 'assets/clip.mp4': 'ABCDEFGH' } });
  const path = '/api/plugins/film/projects/abc/community/share';
  const sha256 = sha('ABCDEFGH');
  const large = { sha256, uploadId: 'up-1', partBytes: 4, parts: [1, 2].map((n) => ({ n, url: 'https://parts.test/secret-' + n, headers: { 'content-length': '4' } })) };
  const cloud = service({
    'POST /v1/community/films': { submission: submission('uploading'), uploads: [], multipart: [large] },
    'POST /v1/community/submissions/sub-9/resume': ({ body }) => {
      if (first) return Response.json({ error: 'stopped', message: 'Studio stopped' }, { status: 409 });
      assert.deepEqual(body, [{ sha256, uploadId: 'up-1' }]);
      return { submission: submission('uploading'), uploads: [], multipart: [{ ...large, received: [{ n: 1, etag: 'first' }] }] };
    },
    [`POST /v1/community/uploads/${sha256}/complete`]: ({ body }) => {
      assert.deepEqual(body.parts, [{ n: 1, etag: 'first' }, { n: 2, etag: 'second' }]);
      return { sha256 };
    },
    'POST /v1/community/submissions/sub-9/commit': { submission: submission('reviewing') },
  });
  let first = true;
  const sent = [];
  const get = async (url, init = {}) => {
    if (String(url).endsWith('/film-playback')) return Response.json({ transcode: true });
    if (!String(url).startsWith('https://parts.test/')) return cloud.get(url, init);
    const bytes = await new Response(init.body).text();
    if (first && bytes === 'EFGH') throw new HttpError(409, 'Studio stopped', { code: 'stopped' });
    sent.push(bytes);
    return new Response(null, { headers: { etag: first ? 'first' : 'second' } });
  };
  const start = (body) => asking.run({ method: 'POST', path, body }, () => startFilmShare(root, body, {
    fetch: get, ...how(), preview: async (_, run) => { assert.ok(first); await run('http://127.0.0.1/'); },
    render: async (_, signal, copy) => writeFileSync(join(copy, 'Rain Night.mp4'), 'frozen movie'),
  }));
  holdShares();
  t.after(() => holdShares(false));
  assert.equal((await done((await start(request())).job)).state, 'failed');
  const cache = join(dir, 'home/film-publications');
  const receipt = readFileSync(join(cache, readdirSync(cache)[0], 'receipt.json'), 'utf8');
  assert.doesNotMatch(receipt, /secret-|ofk_|https:/);
  holdShares(false);
  first = false;
  writeFileSync(join(root, 'assets/clip.mp4'), 'NEW TAKE');
  writeFileSync(join(root, 'film.html'), 'a new edit');
  let next;
  assert.equal(await resumeShares(async (_, body) => { next = (await start(body)).job; }), 1);
  const finished = await done(next);
  assert.equal(finished.state, 'done', JSON.stringify(finished));
  assert.deepEqual([finished.sent, finished.total], [8, 8]);
  assert.deepEqual(sent, ['ABCD', 'EFGH']);
  assert.equal(cloud.calls.filter(c => c.what.endsWith('/films')).length, 1);
  const preview = await reviewPreview(finished.submission.film.id, finished.submission.id, async () => ({ path: root }));
  assert.equal(readFileSync(preview.cached, 'utf8'), 'frozen movie');
});

test('when the only clip has the render name, publish from a copy and keep its companion captions', async (t) => {
  const original = '<section><video src="Rain Night.mp4"></video></section>';
  const { root } = project(t, { more: { 'film.html': original, 'Rain Night.mp4': 'only clip', 'Rain Night.en.vtt': 'WEBVTT\n\n' } });
  const seen = {};
  const cloud = sharing(seen);
  const ended = await done((await startFilmShare(root, request(), {
    ...how(), preview: async (_, run) => run('http://127.0.0.1/'),
    fetch: (url, init) => String(url).endsWith('/film-playback') ? Promise.resolve(Response.json({ transcode: true })) : cloud.get(url, init),
    render: async (_, signal, copy) => {
      assert.equal(existsSync(join(copy, 'Rain Night.mp4')), false);
      writeFileSync(join(copy, 'Rain Night.mp4'), 'final movie');
    },
  })).job);
  assert.equal(ended.state, 'done', JSON.stringify(ended));
  assert.ok(seen.asked.files.some(f => f.path === 'assets/source/Rain Night.mp4' && f.sha256 === sha('only clip')));
  assert.ok(seen.asked.files.some(f => f.path === 'assets/source/Rain Night.en.vtt'));
  assert.equal(readFileSync(join(root, 'Rain Night.mp4'), 'utf8'), 'only clip');
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), original);
  const preview = await reviewPreview(ended.submission.film.id, ended.submission.id, async () => ({ path: root }));
  assert.equal(readFileSync(preview.cached, 'utf8'), 'final movie');
});

test('a finished film is playable with no project, even if an older project is still cached locally', async (t) => {
  const { dir } = project(t);
  const playback = { master: 'https://storage.test/play/master.m3u8', preview: 'https://storage.test/play/preview.mp4' };
  const film = { name: 'rain-night', owner: 'mika', via: 'openfilm', title: 'Rain', videoOnly: true, playback, readme: { text: 'no project' } };
  const index = { examples: [film, { ...film, playback: null }, { ...film, videoOnly: false },
    { ...film, hosted: { manifest: 'a'.repeat(64), parts: ['edit'] } }, { ...film, playback: { master: 'file:///local.m3u8' } }] };
  const films = readExamples(index);
  assert.equal(films.length, 1);
  const [only] = films;
  assert.equal(only.videoOnly, true);
  assert.equal(only.url, '');
  assert.deepEqual(only.playback, playback);
  assert.equal(only.contents, undefined);
  assert.equal(only.readme, undefined);
  const source = join(dir, 'index.json');
  writeFileSync(source, JSON.stringify(index));
  const cache = join(dir, 'cache', 'examples', only.id);
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, 'film.html'), 'cached');
  await assert.rejects(exampleFolder(only.id, { home: dir, source, fetchFolder: () => assert.fail() }), /no shared project/);
});
