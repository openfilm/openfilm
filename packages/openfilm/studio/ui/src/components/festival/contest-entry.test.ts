import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contributionWorks, entryDraft, clearDrafts, initialDraft, pickWork } from './contest-entry.ts';
import { explain } from './i18n/issues.ts';

const a = { id:'pack:mint/flowers', kind:'pack', state:'listed', title:'Winter Flowers' };
const b = { id:'skill:mint/cut', kind:'skill', state:'listed', title:'Cut' };
const entry = {
  id:'submission-A', work:a.id, title:'Custom', author:'Mint', description:'Example', state:'returned',
  proof:null, link:null, showcase:false, note:null, credits:0, tier:null, card:null, gift:null, delivered:false, timecode:null,
} as const;

test('each contribution edits its own slot even when work order changes or a work disappears', () => {
  assert.deepEqual(contributionWorks([b, a], [entry], entry), [a]);
  assert.deepEqual(contributionWorks([b], [entry], entry), []);
  assert.deepEqual(contributionWorks([b, a], [entry], null), [b]);
  assert.deepEqual(contributionWorks([b, a], [], null), [b, a]);
});

test('drafts survive publishing navigation but never cross account, contest or entry boundaries', () => {
  const draft = entryDraft('author', 'contribute', entry);
  draft.save({...draft.read(), description:'Updated instructions'});
  assert.equal(entryDraft('author', 'contribute', entry).read().description, 'Updated instructions');
  assert.equal(entryDraft('other', 'contribute', entry).read().description, 'Example');
  assert.equal(entryDraft('author', 'contribute', null).read().description, '');
  assert.equal(entryDraft('author', 'promo', entry).read().description, 'Example');
  const film = entryDraft('author', 'film', null);
  film.save({...film.read(), description:'A private draft'});
  draft.discard();
  assert.equal(draft.read().description, 'Example');
  assert.equal(film.read().description, 'A private draft');
  clearDrafts();
  assert.equal(film.read().description, '');
});

test('work selection updates only the automatically filled title and private media never populates the Community picker', () => {
  const film = initialDraft('film', {...entry, work:'https://example.org/movie'});
  assert.equal(film.private, true);
  assert.equal(film.choice, '');
  assert.ok(!JSON.stringify(film).includes('https://'));
  const stored = initialDraft('joint', {...entry,work:'private:mp4:123:example'});
  assert.equal(stored.private,true);
  assert.equal(stored.choice,'');
  const draft = initialDraft('contribute', null);
  assert.equal(draft.private, false);
  const chosen = {...draft, ...pickWork(draft, a.id, [a,b])};
  assert.equal(chosen.title, a.title);
  assert.equal(pickWork(chosen, b.id, [a,b]).title, b.title);
  assert.equal(pickWork({...chosen, title:'My title'}, b.id, [a,b]).title, 'My title');
});

test('participant errors are actionable in both festival languages', () => {
  for (const code of ['invalid_card','invalid_fields','inactive_account','invalid_proof','invalid_link','invalid_author']) {
    for (const en of [true,false]) assert.notEqual(explain({code}, en), explain({}, en));
  }
  assert.match(explain({code:'invalid_link'}, false), /OpenFilm 以外/);
  assert.match(explain({code:'invalid_proof'}, true), /separate/);
});
