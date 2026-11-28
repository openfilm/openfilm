/** References as the chat knows them (lib/references): read from a plugin, compared, and plain ones of a link. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainReference, readReference, referenceId, referenceLinkOk, sameReference } from './references.ts';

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
  assert.equal(referenceId('./film.html#t=1'), 'film.html#t=1');
  assert.equal(referenceId('assets/a.mp4#'), 'assets/a.mp4');
  assert.ok(sameReference({ id: referenceId('film.html#s3') }, { id: 'film.html#s3' }));
  assert.ok(referenceLinkOk('.openfilm/canvas.json#n7') && !referenceLinkOk('../out.txt'));
});

test('a link no plugin describes is a plain reference: its file, its moment or stretch, its part of the picture', () => {
  assert.deepEqual(plainReference('assets/music.mp3'), { id: 'assets/music.mp3', link: 'assets/music.mp3', owner: '', kind: 'file', label: 'music.mp3', icon: 'paperclip', facts: 'assets/music.mp3' });
  const stretch = plainReference('assets/a.mp4#t=3,6')!;
  assert.deepEqual([stretch.kind, stretch.label, stretch.detail, stretch.icon, stretch.facts], ['range', 'a.mp4', '0:03.0–0:06.0', 'brackets', 'assets/a.mp4 · 3.000–6.000 s']);
  const part = plainReference('film.html#t=12.5&xywh=640,200,320,180')!;
  assert.deepEqual([part.kind, part.icon, part.facts], ['region', 'crop', 'film.html · at 12.500 s · part x=640 y=200 w=320 h=180']);
  assert.deepEqual([plainReference('.openfilm/canvas.json#n7')!.label, plainReference('.openfilm/canvas.json#n7')!.kind], ['n7', 'thing']);
  assert.equal(plainReference('https://example.com'), null);
});
