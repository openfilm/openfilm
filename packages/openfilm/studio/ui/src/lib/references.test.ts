/** References as the chat knows them (lib/references): read from a plugin, compared, and plain ones of a link. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clock,
  fileAroundPart, linkIntoPart, linkOutOfPart, plainReference, readReference, referenceId, referenceIntoPart, referenceLinkOk, referenceOutOfPart, sameReference,
} from './references.ts';

test('a plugin\'s reference is kept to its fields and sizes; its owner is who gave it', () => {
  const read = readReference({
    link: 'grades/main.cube#node-3', kind: 'node', label: 'Warm   look', facts: 'grade node `node-3` · lift +0.02 · gamma 0.98 · gain 1.05 (Rec.709)',
    owner: 'someone-else', icon: 'palette', tone: '#d4532f', detail: 'LUT', card: { title: 'Grade node', rows: [['Lift', '+0.02'], ['bad']], text: ['What the wheels do'] },
    image: { src: 'data:image/png;base64,AAAA', crop: { x: 1, y: 2, w: 3, h: 4 }, stage: { w: 10, h: 10 } }, data: { node: 3 }, extra: 'dropped',
  }, 'local/grade');
  assert.ok('reference' in read);
  const r = read.reference;
  assert.deepEqual(r, {
    id: 'grades/main.cube#node-3', link: 'grades/main.cube#node-3', owner: 'local/grade', kind: 'node', label: 'Warm look',
    facts: 'grade node `node-3` · lift +0.02 · gamma 0.98 · gain 1.05 (Rec.709)', detail: 'LUT', icon: 'palette', tone: '#d4532f',
    image: { src: 'data:image/png;base64,AAAA', crop: { x: 1, y: 2, w: 3, h: 4 }, stage: { w: 10, h: 10 } },
    card: { title: 'Grade node', rows: [['Lift', '+0.02']], text: ['What the wheels do'] }, data: { node: 3 },
  });
});

test('what is not a reference is refused, saying why', () => {
  const why = (value: unknown) => { const read = readReference(value, 'p'); return 'error' in read ? read.error : null; };
  assert.match(why(null)!, /an object/);
  assert.match(why({ kind: 'x', facts: 'f', link: 'a.txt' })!, /label/);
  assert.match(why({ kind: 'x', label: 'l', link: 'a.txt' })!, /facts/);
  assert.match(why({ kind: 'Bad Kind', label: 'l', facts: 'f', link: 'a.txt' })!, /kind/);
  assert.match(why({ kind: 'x', label: 'l', facts: 'f', link: '/etc/passwd' })!, /not a link/);
  assert.match(why({ kind: 'x', label: 'l', facts: 'f', link: 'http://example.com' })!, /not a link/);
  assert.match(why({ kind: 'x', label: 'l', facts: 'f' })!, /needs an id/);
  /* one without a link is its plugin's by its own id; an https address is a thing outside the project */
  const own = readReference({ kind: 'band', label: 'Low', facts: 'band 20–200 Hz', id: 'eq-low' }, 'local/eq');
  assert.equal('reference' in own && own.reference.id, 'local/eq:band:eq-low');
  assert.ok('reference' in readReference({ kind: 'page', label: 'Docs', facts: 'a page', link: 'https://openfilm.dev/docs' }, 'p'));
  /* a mark is a name or a picture of its own, nothing else */
  const marked = readReference({ kind: 'x', label: 'l', facts: 'f', link: 'a.txt', icon: 'javascript:alert(1)' }, 'p');
  assert.equal('reference' in marked && marked.reference.icon, undefined);
});

test('one id for what a link names, however it is written', () => {
  assert.equal(referenceId('./reel.html#t=1'), 'reel.html#t=1');
  assert.equal(referenceId('assets/a.mp4#'), 'assets/a.mp4');
  assert.ok(sameReference({ id: referenceId('reel.html#s3') }, { id: 'reel.html#s3' }));
  assert.ok(referenceLinkOk('.openfilm/board.json#n7') && !referenceLinkOk('../out.txt'));
});

test('a link no plugin describes is a plain reference: its file, its moment or stretch, its part of the picture', () => {
  assert.deepEqual(plainReference('assets/music.mp3'), { id: 'assets/music.mp3', link: 'assets/music.mp3', owner: '', kind: 'file', label: 'music.mp3', icon: 'paperclip', facts: 'assets/music.mp3' });
  const stretch = plainReference('assets/a.mp4#t=3,6')!;
  assert.deepEqual([stretch.kind, stretch.label, stretch.detail, stretch.icon, stretch.facts], ['range', 'a.mp4', '0:03.0–0:06.0', 'brackets', 'assets/a.mp4 · 3.000–6.000 s']);
  const part = plainReference('reel.html#t=12.5&xywh=640,200,320,180')!;
  assert.deepEqual([part.kind, part.icon, part.facts], ['region', 'crop', 'reel.html · at 12.500 s · part x=640 y=200 w=320 h=180']);
  assert.deepEqual([plainReference('.openfilm/board.json#n7')!.label, plainReference('.openfilm/board.json#n7')!.kind], ['n7', 'thing']);
  assert.equal(plainReference('https://example.com'), null);
});

test('a part of the project shown (a timeline, a compound clip\'s film): its links named from the project for the chat, and back', () => {
  const within = 'timelines/竖版 9-16/';
  assert.equal(linkOutOfPart('scene.html#c3', within), 'timelines/竖版 9-16/scene.html#c3');
  assert.equal(linkOutOfPart('./scene.html#t=2.5,4', 'timelines/竖版 9-16'), 'timelines/竖版 9-16/scene.html#t=2.5,4', 'with or without the slash');
  assert.equal(linkOutOfPart('../../assets/a.mp4#t=3', within), 'assets/a.mp4#t=3', 'the project\'s own media, named from it');
  assert.equal(linkOutOfPart('../../../elsewhere.mp4', within), '../../../elsewhere.mp4', 'out of the project: as it was');
  assert.equal(linkOutOfPart('https://openfilm.dev/a', within), 'https://openfilm.dev/a');
  assert.equal(linkOutOfPart('scene.html#c3', ''), 'scene.html#c3', 'the project itself shown');
  assert.equal(linkOutOfPart('scene.html', 'timelines/A#1/'), 'timelines/A%231/scene.html', 'a # in the folder written as a link writes it');
  assert.equal(linkIntoPart('timelines/A%231/scene.html#c1', 'timelines/A#1'), 'scene.html#c1');

  assert.equal(linkIntoPart('timelines/竖版 9-16/scene.html#c3', within), 'scene.html#c3');
  assert.equal(linkIntoPart('scene.html#c3', within), null, 'the main film is not in the timeline');
  assert.equal(linkIntoPart('timelines/竖版 9-16/', within), null);
  assert.equal(linkIntoPart('https://openfilm.dev/a', within), 'https://openfilm.dev/a');
  assert.equal(linkOutOfPart('.openfilm/board.json#n7', within), '.openfilm/board.json#n7', 'a board is the project\'s, in a timeline too');
  assert.equal(linkIntoPart('.openfilm/board.json#n7', within), '.openfilm/board.json#n7');
  for (const path of ['assets/a b.mp4', 'timelines/竖版 9-16/still.png', 'outputs/cut.mp4']) assert.equal(linkOutOfPart(fileAroundPart(path, within), within), path, 'a file named for the part, and back');
  assert.deepEqual([fileAroundPart('assets/a.mp4', within), fileAroundPart('timelines/竖版 9-16/still.png', within), fileAroundPart('assets/a.mp4', '')], ['../../assets/a.mp4', 'still.png', 'assets/a.mp4']);

  const clip = { id: 'scene.html#c3', link: 'scene.html#c3', owner: 'edit', kind: 'clip', label: 'Intro', facts: 'clip `c3`', data: { id: 'c3' } };
  const out = referenceOutOfPart(clip, within);
  assert.deepEqual(out, { ...clip, id: 'timelines/竖版 9-16/scene.html#c3', link: 'timelines/竖版 9-16/scene.html#c3' });
  assert.deepEqual(referenceIntoPart(out, within), clip, 'back as Studio gave it');
  assert.equal(referenceIntoPart(clip, within), null);
  const voice = { id: 'tts:voice:7', owner: 'tts', kind: 'voice', label: 'Ava', facts: 'voice 7' };
  assert.equal(referenceOutOfPart(voice, within), voice, 'what has no link is no place: as it is');
  assert.equal(referenceIntoPart(voice, within), voice);
  const named = { ...clip, id: 'edit:clip:c3' };
  assert.equal(referenceOutOfPart(named, within).id, 'edit:clip:c3', 'an id that is not its link stays');
});

test('a time just under a minute is the next minute, never 0:60.0', () => {
  assert.deepEqual([59.94, 59.96, 119.97, 3599.99].map(clock), ['0:59.9', '1:00.0', '2:00.0', '60:00.0']);
});
