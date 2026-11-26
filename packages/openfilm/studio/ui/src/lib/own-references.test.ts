/**
 * OpenFilm's own things as references (lib/own-references): what the agent is told of each, its pill, its card, its
 * link and its id are what the app's chat made of them itself before references were the plugins' (its
 * studio-refs.test.mjs then), but for the stage's size, which goes with each box instead of on the block.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from '../i18n/index.ts';
import { commandOfOwn, factsOf, filmRefOfLink, OWN_KIND_OWNER, referenceOf, studioRefOf } from './own-references.ts';
import type { StudioRef } from './host.ts';


const stage = { w: 1920, h: 1080 };
const frame = (ms: number) => ({ src: `/api/projects/p1/media?what=frame&path=film.html&ms=${ms}&w=1280`, stage });
const clip: StudioRef = { kind: 'clip', id: 's3', loc: 'film.html#0.2', label: 'Title', clipKind: 'mg', src: 's3.html', start: 13.6, end: 18.2, track: 0, in: 2, speed: 1 };
const region: StudioRef = { kind: 'region', time: 15.4, box: { x: 576, y: 216, w: 730.4, h: 594 }, clipIds: ['s3'], texts: ['OpenFilm'], image: { ...frame(15400), crop: { x: 576, y: 216, w: 730, h: 594 } } };
const moment: StudioRef = { kind: 'time', time: 15.4, image: frame(15400) };
const range: StudioRef = { kind: 'range', start: 12.6, end: 17.2, clipIds: ['s3', 's3-logo', 'l3'], image: frame(12600) };
const layer: StudioRef = { kind: 'layer', label: 'h1', loc: 'film.html#0.2', clipId: 's3', text: 'Open\n  Film', tag: 'h1', time: 15.4, box: { x: 600, y: 300, w: 700, h: 120 }, source: 's3.html:42' };
const track: StudioRef = { kind: 'track', track: 1, label: 'V1', clipIds: ['v1', 'v2'] };
const file: StudioRef = { kind: 'file', path: 'assets/image/logo.png', fileKind: 'image', w: 1200, h: 400 };

test('what the agent is told of each, and its link, as the chat told it', () => {
  const lines = [clip, region, moment, range, layer, track, file].map((ref) => {
    const r = referenceOf(ref, stage);
    return `${r.link ? `(${r.link}) ` : ''}${r.facts}`;
  });
  assert.deepEqual(lines, [
    '(film.html#s3) clip `s3` (s3.html) · track 0 · 13.600–18.200 s of the film · in 2.000 s · speed 1 · film.html#0.2',
    '(film.html#t=15.4&xywh=576,216,730.4,594) region of the picture at 15.400 s in the 1920x1080 stage · clips s3 · words: "OpenFilm"',
    '(film.html#t=15.4) moment 15.400 s',
    '(film.html#t=12.6,17.2) range 12.600–17.200 s · clips s3, s3-logo, l3',
    '(film.html#t=15.4&xywh=600,300,700,120) layer <h1> "Open Film" in clip `s3` at 15.400 s · x=600 y=300 w=700 h=120 in the 1920x1080 stage · source s3.html:42 · film.html#0.2',
    'track 1 "V1" · clips v1, v2',
    '(assets/image/logo.png) file assets/image/logo.png (image, 1200×400)',
  ]);
  /* a box's stage comes from its picture when none is given */
  assert.match(referenceOf(region).facts, /at 15\.400 s in the 1920x1080 stage/);
  assert.equal(factsOf({ kind: 'clip', id: null, loc: null, label: 'Intro "a"', clipKind: 'video', src: null, start: 0, end: 2 }), 'clip "Intro \\"a\\"" · 0.000–2.000 s of the film');
});

test('a file a service made says who made it and the words it was asked with, and keeps them', () => {
  const made: StudioRef = { ...file, kind: 'file', path: 'assets/image/fox.png', made: { prompt: 'a fox in "snow"', by: 'fal.ai', model: 'flux-2' } };
  assert.equal(referenceOf(made).facts, 'file assets/image/fox.png (image, 1200×400) · made by fal.ai flux-2 · prompt "a fox in \\"snow\\""');
  assert.equal(factsOf({ ...made, made: { prompt: 'a fox' } }), 'file assets/image/fox.png (image, 1200×400) · prompt "a fox"');
  const kept = studioRefOf(JSON.parse(JSON.stringify(referenceOf(made))));
  assert.deepEqual(kept?.kind === 'file' ? kept.made : null, { prompt: 'a fox in "snow"', by: 'fal.ai', model: 'flux-2' });
});

test('its pill: the words, the mark and colour of what it is, its picture; its own thing rides along without the picture', () => {
  const r = referenceOf(region);
  assert.deepEqual([r.owner, r.kind, r.label, r.detail, r.icon, r.tone], ['edit', 'region', 'OpenFilm', undefined, 'crop', '#0fa596']);
  assert.deepEqual(r.image, region.image);
  assert.deepEqual(studioRefOf(JSON.parse(JSON.stringify(r))), { kind: 'region', time: 15.4, box: region.kind === 'region' ? region.box : null, clipIds: ['s3'], texts: ['OpenFilm'] });
  assert.equal(referenceOf(range).label, '12.6–17.2 s');
  assert.deepEqual([referenceOf(clip).detail, referenceOf(clip).icon, referenceOf(clip).tone], [undefined, 'shapes', 'var(--clip-page)']);
  assert.deepEqual([referenceOf({ ...clip, clipKind: 'video' }).icon, referenceOf({ ...clip, clipKind: 'music' }).tone], ['video', 'var(--clip-audio)']);
  assert.equal(referenceOf(track).icon, 'rows');
  assert.equal(referenceOf(file).detail, '1200×400');
  assert.equal(referenceOf(moment).label, '0:15.4');
  /* each of OpenFilm's own kinds is a workbench's */
  assert.deepEqual(Object.entries(OWN_KIND_OWNER).filter(([, owner]) => owner === 'edit').map(([kind]) => kind), ['clip', 'layer', 'region', 'time', 'range', 'track', 'subtitle']);
  /* a reference of anyone else's is not taken for one of OpenFilm's own */
  assert.equal(studioRefOf({ ...referenceOf(clip), owner: 'local/grade' }), null);
  /* the chat's own pill of a file of the project is that file */
  assert.deepEqual(studioRefOf({ owner: '', kind: 'file', link: 'assets/a.png' }), { kind: 'file', path: 'assets/a.png', fileKind: '' });
});

test('its card lists its facts, in the person\'s language', () => {
  const card = referenceOf(layer).card!;
  assert.equal(card.title, 'Layer');
  assert.deepEqual(card.rows, [['Element', '<h1>'], ['Words', '“Open Film”'], ['Clip', 's3'], ['At', '0:15.4'], ['Box', 'x=600 y=300 w=700 h=120'], ['Source', 's3.html:42']]);
  const node: StudioRef = { kind: 'node', id: 'n7', nodeKind: 'image', label: 'fox', prompt: 'a fox', versions: 2, maker: { via: 'fal', model: 'flux-2' } };
  assert.deepEqual(referenceOf(node).card!.rows.at(-1), ['Model', 'fal · flux-2']);
  /* in each of Studio's languages */
  for (const [language, title, model] of [['zh-CN', '图层', '模型'], ['ja', 'レイヤー', 'モデル'], ['ko', '레이어', '모델'], ['es', 'Capa', 'Modelo']]) {
    assert.deepEqual([lookup('references.title.layer', language as 'zh-CN'), lookup('references.model', language as 'zh-CN')], [title, model]);
  }
});

test('a subtitle line, or words picked in it: its span, words, language and number; another thing than a range of its span', () => {
  const line: StudioRef = { kind: 'subtitle', start: 12.4, end: 15.1, text: 'the quick brown fox', index: 7, image: frame(13750) };
  const words: StudioRef = { kind: 'subtitle', start: 12.7, end: 13.7, text: '敏捷的棕色', lang: 'zh', words: [{ text: 'quick', start: 12.7, end: 13.1 }] };
  assert.deepEqual([referenceOf(line).link, referenceOf(line).facts], ['film.html#t=12.4,15.1', 'subtitle 12.400–15.100 s "the quick brown fox" · line 7']);
  assert.equal(referenceOf(words).facts, 'subtitle 12.700–13.700 s "敏捷的棕色" (zh)');
  assert.equal(referenceOf({ kind: 'subtitle', start: 12.4, end: 15.1, text: 'a line far longer than any pill has room for, said slowly' }).label, 'a line far longer than any pill has roo…');
  assert.notEqual(referenceOf(words).id, referenceOf(line).id);
  assert.notEqual(referenceOf(line).id, referenceOf({ kind: 'range', start: 12.4, end: 15.1, clipIds: [] }).id);
  assert.deepEqual(referenceOf(words).card!.rows, [['Words', '“敏捷的棕色”'], ['Span', '12.70–13.70 s'], ['Language', 'zh']]);
});

test('one pill for one thing: the same thing pointed at again has the same id, another has another', () => {
  const same = (a: StudioRef, b: StudioRef) => referenceOf(a).id === referenceOf(b).id;
  assert.equal(same(clip, { ...clip, loc: 'film.html#1.0', image: frame(0) }), true, 'a clip by its id, wherever it is now');
  assert.equal(same(clip, { ...clip, id: 's4' }), false);
  assert.equal(same({ ...clip, id: null, loc: null }, { ...clip, id: null, loc: null, start: 20, end: 21 }), false);
  assert.equal(same(layer, { ...layer, time: 16, box: undefined }), true, 'a layer by its clip and its place in the page');
  assert.equal(same(layer, { ...layer, loc: 'film.html#0.3' }), false);
  assert.equal(same(layer, { ...layer, clipId: 's4' }), false);
  assert.equal(same(region, { ...region, box: { x: 576.2, y: 216, w: 730.4, h: 594 } }), true, 'a region drawn again a hair apart');
  assert.equal(same(region, { ...region, time: 15.5 }), false);
  assert.equal(same(moment, { kind: 'time', time: 15.4 }), true);
  assert.equal(same(range, { ...range, end: 17.3 }), false);
  assert.equal(same(track, { ...track, label: 'other' }), true);
  assert.equal(same(file, { ...file, path: 'assets/image/other.png' }), false);
  const line: StudioRef = { kind: 'subtitle', start: 1, end: 2.5, text: 'Hello' };
  assert.equal(same(line, { ...line, text: 'Hel' }), true);
  assert.equal(same(line, { ...line, lang: 'ja' }), false);
  assert.equal(same(clip, layer), false, 'a clip and a layer of it are two things');
});

test('an example, or a part of it; a voice of the library: named, and how the agent goes on with them', () => {
  const part: StudioRef = { kind: 'example', id: 'openfilm-intro', title: 'OpenFilm intro', url: 'https://github.com/openfilm/examples/tree/main/openfilm-intro', folder: '/cache/examples/openfilm-intro', start: 16.12, end: 31.6, segment: 'S4-Studio' };
  const whole: StudioRef = { kind: 'example', id: 'one-prompt', title: 'One Prompt', url: 'https://github.com/openfilm/examples/tree/main/one-prompt', folder: '/cache/examples/one-prompt' };
  const r = referenceOf(part);
  assert.deepEqual([r.id, r.owner, r.label, r.detail, r.link], ['examples:example:openfilm-intro:16.12-31.6', 'examples', 'OpenFilm intro', 'S4-Studio', undefined]);
  assert.match(r.facts, /^example film "OpenFilm intro" \(another OpenFilm film, not this one: read its film\.html and pages for how it is made\) · folder \/cache\/examples\/openfilm-intro · its 16\.120–31\.600 s \("S4-Studio"\) · source https:\/\/github\.com\//);
  assert.match(referenceOf(whole).facts, / · the whole film · source /);
  assert.match(referenceOf({ ...whole, folder: undefined }).facts, /could not be fetched: read it at its source · the whole film · source https:/);
  const voice: StudioRef = { kind: 'voice', provider: 'cartesia', service: 'Cartesia', id: 'db6b0ed5', name: 'Skylar', via: 'openfilm', models: ['cartesia/sonic-3.6'], language: 'en-US', description: 'Friendly guide' };
  const v = referenceOf(voice);
  assert.deepEqual([v.id, v.owner, v.label, v.detail, v.card!.text], ['library:voice:cartesia/db6b0ed5', 'library', 'Skylar', 'Cartesia', ['Friendly guide']]);
  assert.match(v.facts, /^voice "Skylar" of Cartesia for voice-over, id `db6b0ed5` · speaks en-US · speak in it with `openfilm get tts --via openfilm --model cartesia\/sonic-3\.6 --voice db6b0ed5`/);
  assert.match(referenceOf({ ...voice, id: 'Aanya', provider: 'inworld', service: 'Inworld', name: 'Aanya', via: null, models: [] }).facts, /not connected: the person connects Inworld or OpenFilm in Studio's Settings › Services first/);
});

test('a canvas node: what it is, its words and file, and the model it makes with', () => {
  const node: StudioRef = { kind: 'node', id: 'n7', nodeKind: 'image', label: 'fox', prompt: 'a fox', path: 'assets/fox-v2.png', versions: 2, maker: { via: 'fal', model: 'flux-2', opts: { ratio: '16:9' } } };
  const r = referenceOf(node);
  assert.deepEqual([r.link, r.owner, r.icon], ['.film/canvas.json#n7', 'canvas', 'frame']);
  assert.equal(r.facts, 'canvas node `n7` (image maker) · prompt "a fox" · shows assets/fox-v2.png · 2 versions · makes with --via fal --model flux-2 (opts ratio 16:9)');
});

test('pressed, each goes where it is, as the chat sent it before', () => {
  assert.deepEqual(commandOfOwn(clip), { type: 'select-clip', id: 's3', loc: 'film.html#0.2', seek: true });
  assert.deepEqual(commandOfOwn({ ...layer, box: undefined }), { type: 'select-clip', id: 's3', loc: 'film.html#0.2', seek: true });
  assert.deepEqual(commandOfOwn(track), { type: 'show-track', track: 1 });
  assert.deepEqual(commandOfOwn({ kind: 'subtitle', start: 1, end: 2, text: 'a' }), { type: 'show-subtitle', start: 1, end: 2 });
  assert.deepEqual(commandOfOwn({ kind: 'voice', provider: 'p', service: 'P', id: 'v', name: 'V', via: null, models: [] }), { type: 'settings', section: 'providers' });
});

test('what a link to the film names, as the agent points back at it', () => {
  assert.deepEqual(filmRefOfLink('film.html#t=12.5'), { kind: 'time', time: 12.5 });
  assert.deepEqual(filmRefOfLink('film.html#t=12,16'), { kind: 'range', start: 12, end: 16, clipIds: [] });
  assert.deepEqual(filmRefOfLink('film.html#t=12.5&xywh=640,200,320,180'), { kind: 'region', time: 12.5, box: { x: 640, y: 200, w: 320, h: 180 }, clipIds: [], texts: [] });
  assert.equal((filmRefOfLink('film.html#s3', (id) => (id === 's3' ? clip : null)) as { label?: string })?.label, 'Title');
  assert.deepEqual(filmRefOfLink('film.html#s9'), { kind: 'clip', id: 's9', loc: null, label: 's9', clipKind: 'mg', src: null, start: 0, end: 0 });
  assert.equal(filmRefOfLink('film.html'), null);
  assert.equal(filmRefOfLink('assets/a.mp4#t=1'), null);
});
