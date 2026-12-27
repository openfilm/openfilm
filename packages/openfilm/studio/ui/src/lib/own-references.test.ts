/**
 * Studio's own things as references (lib/own-references): a file, an example, a voice. What the agent is told of each,
 * its pill, its card, its link and its id are what the app's chat made of them itself before references were the
 * plugins'. The film's are the film library's (plugins/film/src/lib/film-references.test.ts), a board's node the
 * canvas's.
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from '../i18n/index.ts';
import { commandOfOwn, factsOf, OWN_KIND_OWNER, referenceOf, studioRefOf } from './own-references.ts';
import { clock, readReference, referenceIntoPart, referenceOutOfPart } from './references.ts';
import type { StudioRef } from './host.ts';

// These card snapshots use English regardless of the OS language.
beforeEach(t => { if (typeof navigator !== 'undefined') t.mock.getter(navigator, 'languages', () => ['en']); });


const file: StudioRef = { kind: 'file', path: 'assets/image/logo.png', fileKind: 'image', w: 1200, h: 400 };

test('a file: its link, what the agent is told of it, its pill and its card', () => {
  const r = referenceOf(file);
  assert.deepEqual([r.id, r.link, r.owner, r.kind, r.label, r.detail, r.icon], ['assets/image/logo.png', 'assets/image/logo.png', 'library', 'file', 'logo.png', '1200×400', 'paperclip']);
  assert.equal(r.facts, 'file assets/image/logo.png (image, 1200×400)');
  assert.deepEqual(r.card, { title: 'File', rows: [['Path', 'assets/image/logo.png'], ['Kind', 'image'], ['Size', '1200×400']] });
  /* each of Studio's own kinds is the library's or the examples' */
  assert.deepEqual(OWN_KIND_OWNER, { file: 'library', folder: 'library', voice: 'library', example: 'examples' });
  /* a reference of anyone else's is not taken for one of Studio's own */
  assert.equal(studioRefOf({ ...r, owner: 'local/grade' }), null);
  /* the chat's own pill of a file of the project is that file */
  assert.deepEqual(studioRefOf({ owner: '', kind: 'file', link: 'assets/a.png' }), { kind: 'file', path: 'assets/a.png', fileKind: '' });
  assert.deepEqual(studioRefOf({ owner: 'library', kind: 'file', link: 'assets/a.png', data: { kind: 'file', path: '../../assets/a.png', fileKind: 'image' } }),
    { kind: 'file', path: 'assets/a.png', fileKind: 'image' }, 'one pointed at in a timeline, shown in the project itself');
  /* in each of Studio's languages */
  for (const [language, title] of [['zh-CN', '文件'], ['ja', 'ファイル'], ['ko', '파일'], ['es', 'Archivo']]) {
    assert.equal(lookup('references.title.file', language as 'zh-CN'), title);
  }
});

test("a stretch of a file (the part marked in Cut's source viewer): its link names it, the agent is told only it is meant, its pill and card say which", () => {
  const part: StudioRef = { kind: 'file', path: 'assets/talk.mp4', fileKind: 'video', duration: 147.3, w: 1920, h: 1080, start: 114.933, end: 120 };
  const r = referenceOf(part);
  assert.equal(r.link, 'assets/talk.mp4#t=114.933,120');
  /* a pill of its own: another stretch of the same file is another pill, the whole file another still */
  assert.equal(r.id, 'assets/talk.mp4#t=114.933,120');
  assert.notEqual(r.id, referenceOf({ ...part, start: 1, end: 2 }).id);
  assert.notEqual(r.id, referenceOf({ ...part, start: undefined, end: undefined }).id);
  assert.equal(r.detail, `${clock(114.933)}–${clock(120)}`);
  assert.equal(r.facts, 'file assets/talk.mp4 (video, 1920×1080, 147.300 s) · only its 114.933–120.000 s (5.067 s long) is meant');
  assert.deepEqual(r.card?.rows.find(([key]) => key === 'Part'), ['Part', '114.9–120.0 s']);
  /* kept with its pill and given back as it was */
  const kept = studioRefOf(JSON.parse(JSON.stringify(r)));
  assert.deepEqual(kept?.kind === 'file' ? [kept.start, kept.end] : null, [114.933, 120]);
});

test('a file a service made says who made it and the words it was asked with, and keeps them', () => {
  const made: StudioRef = { ...file, kind: 'file', path: 'assets/image/fox.png', made: { prompt: 'a fox in "snow"', by: 'fal.ai', model: 'flux-2' } };
  assert.equal(referenceOf(made).facts, 'file assets/image/fox.png (image, 1200×400) · made by fal.ai flux-2 · prompt "a fox in \\"snow\\""');
  assert.equal(factsOf({ ...made, made: { prompt: 'a fox' } }), 'file assets/image/fox.png (image, 1200×400) · prompt "a fox"');
  const kept = studioRefOf(JSON.parse(JSON.stringify(referenceOf(made))));
  assert.deepEqual(kept?.kind === 'file' ? kept.made : null, { prompt: 'a fox in "snow"', by: 'fal.ai', model: 'flux-2' });
});

test('an example, or a part of it; a voice of the library: named, and how the agent goes on with them', () => {
  const part: StudioRef = { kind: 'example', id: 'openfilm-intro', title: 'OpenFilm intro', url: 'https://github.com/openfilm/examples/tree/main/openfilm-intro', folder: '/cache/examples/openfilm-intro', start: 16.12, end: 31.6, segment: 'S4-Studio' };
  const whole: StudioRef = { kind: 'example', id: 'one-prompt', title: 'One Prompt', url: 'https://github.com/openfilm/examples/tree/main/one-prompt', folder: '/cache/examples/one-prompt' };
  const r = referenceOf(part);
  assert.deepEqual([r.id, r.owner, r.label, r.detail, r.link], ['examples:example:openfilm-intro:16.12-31.6', 'examples', 'OpenFilm intro', 'S4-Studio', undefined]);
  assert.match(r.facts, /^example "OpenFilm intro" \(another OpenFilm project, not this one: read its files for how it is made, its README\.md first\) · folder \/cache\/examples\/openfilm-intro · its 16\.120–31\.600 s \("S4-Studio"\) · source https:\/\/github\.com\//);
  assert.match(referenceOf(whole).facts, / · the whole of it · source /);
  assert.match(referenceOf({ ...whole, folder: undefined }).facts, /could not be fetched: read it at its source · the whole of it · source https:/);
  const voice: StudioRef = { kind: 'voice', provider: 'cartesia', service: 'Cartesia', id: 'db6b0ed5', name: 'Skylar', via: 'openfilm', models: ['cartesia/sonic-3.6'], language: 'en-US', description: 'Friendly guide' };
  const v = referenceOf(voice);
  assert.deepEqual([v.id, v.owner, v.label, v.detail, v.card!.text], ['library:voice:cartesia/db6b0ed5', 'library', 'Skylar', 'Cartesia', ['Friendly guide']]);
  assert.match(v.facts, /^voice "Skylar" of Cartesia for voice-over, id `db6b0ed5` · speaks en-US · speak in it with `openfilm media get tts --via openfilm --model cartesia\/sonic-3\.6 --voice db6b0ed5`/);
  assert.match(referenceOf({ ...voice, id: 'Aanya', provider: 'inworld', service: 'Inworld', name: 'Aanya', via: null, models: [] }).facts, /not connected: the person connects Inworld or OpenFilm in Studio's Settings › Services first/);
});

test('a shared project folder is one reference, from any timeline, with the original path in the card and command', () => {
  const path = 'assets/外拍 #1/100%';
  const folder: StudioRef = { kind: 'folder', path };
  const ref = referenceOf(folder);
  assert.equal(ref.link, 'assets/外拍 %231/100%25');
  assert.deepEqual([ref.id, ref.owner, ref.kind, ref.label, ref.icon], [ref.link, 'library', 'folder', '100%', 'folder']);
  assert.equal(ref.facts, `folder ${path}`);
  assert.deepEqual(ref.card, { title: 'Folder', rows: [['Path', path]] });
  const read = readReference(JSON.parse(JSON.stringify(ref)), ref.owner);
  assert.deepEqual(read, { reference: ref });
  assert.deepEqual(studioRefOf(ref), folder);
  assert.deepEqual(commandOfOwn(folder), { type: 'show-folder', path });
  for (const within of ['', 'timelines/B/', 'parts/closeup/']) {
    assert.deepEqual(referenceIntoPart(ref, within), ref);
    assert.deepEqual(referenceOutOfPart(ref, within), ref);
  }
});

test('pressed, each goes where it is, as the chat sent it before', () => {
  assert.deepEqual(commandOfOwn(file), { type: 'show-file', path: 'assets/image/logo.png' });
  assert.deepEqual(commandOfOwn({ kind: 'example', id: 'e', title: 'E', url: 'https://x' }), { type: 'show-examples', open: { kind: 'example', id: 'e' } });
  assert.deepEqual(commandOfOwn({ kind: 'voice', provider: 'p', service: 'P', id: 'v', name: 'V', via: null, models: [] }), { type: 'settings', section: 'providers' });
});
