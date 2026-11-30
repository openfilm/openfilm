import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentRefPill, refOfLink } from '../chat/src/lib/agent-refs.ts';
import { linkOfRef, refFromPill } from '../chat/src/studio-refs.ts';

test('a link to the project an agent writes is a plain reference until Studio describes it; one out of the project is a link', () => {
  const stretch = refOfLink('film.html#t=12,16');
  assert.deepEqual([stretch.id, stretch.link, stretch.kind, stretch.icon], ['film.html#t=12,16', 'film.html#t=12,16', 'range', 'brackets']);
  assert.equal(refOfLink('assets/music.mp3').kind, 'file');
  assert.equal(refOfLink('.openfilm/canvas.json#n7').label, 'n7');
  assert.equal(refOfLink('https://example.com/a'), null);
  assert.equal(refOfLink('../outside.txt'), null);
});

test('the agent\'s pill is named by its words, and keeps the reference to show it and light it', () => {
  const described = { id: 'film.html#s3', link: 'film.html#s3', owner: 'edit', kind: 'clip', label: 's3', icon: 'video', tone: 'var(--clip-video)', facts: 'clip `s3`' };
  const pill = agentRefPill(described, '  the intro  ');
  assert.deepEqual([pill.id, pill.kind, pill.label, pill.icon, pill.tone], ['agent:film.html#s3', 'thing', 'the intro', 'video', 'var(--clip-video)']);
  assert.deepEqual(refFromPill(JSON.parse(JSON.stringify(pill))), described);
  assert.equal(agentRefPill(described).label, 's3', 'without words, the reference\'s own');
});

test('a link a person\'s reference reaches the agent as is the link the agent writes back', () => {
  for (const link of ['film.html#s3', 'film.html#t=12.5', 'film.html#t=3,6', 'film.html#t=12.5&xywh=640,200,320,180', 'assets/a b(1).png']) {
    const written = linkOfRef({ link });
    assert.equal(refOfLink(decodeURIComponent(written)).id, refOfLink(link).id);
  }
  assert.equal(linkOfRef({ link: 'assets/a b(1).png' }), 'assets/a%20b%281%29.png', 'written as a Markdown link takes it');
  assert.equal(linkOfRef({}), null);
});
