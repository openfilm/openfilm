import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSETS, SECTIONS, WORK_TYPES, localAssetKey, matchesState, matchesType, subtypeForFocus, withPackOwner, workFilterForFocus, workFocus, workType } from './my-works.ts';
import type { Work } from '@/lib/community-share';

test('each entry has one top-level category, and each asset has one subcategory', () => {
  const all = [
    { kind: 'pack', category: 'media', key: 'packs/mika-dawn' },
    { kind: 'pack', category: 'subject', key: 'packs/mika-subject-mei' },
    { kind: 'pack', category: 'music', key: 'packs/mika-strings' },
    { kind: 'media', category: 'sticker', key: 'sticker/mika-heart' },
    { kind: 'workbench', key: 'skill:mika/editor' },
    { kind: 'skill', key: 'skill:mika/contrast' },
    { kind: 'connector', key: 'skill:mika/data' },
    { kind: 'film', key: 'films/mika/dawn' },
    { kind: 'tutorial', key: 'tutorials/mika/dawn' },
    { kind: 'pack', category: 'media', key: 'openfilm.share-draft:media-pack:[]' },
  ] as const;
  assert.deepEqual(SECTIONS, ['all', 'assets', 'tools', 'film', 'tutorial']);
  assert.deepEqual(ASSETS, ['pack', 'subject', 'material']);
  assert.deepEqual(SECTIONS.map(type => all.filter(work => matchesType(work, type)).length), [10, 5, 3, 1, 1]);
  assert.deepEqual(ASSETS.map(type => all.filter(work => matchesType(work, type)).length), [2, 1, 2]);
  assert.equal(workType({ kind: 'pack', category: 'media', key: 'packs/mika-subject-study' }), 'pack');
  for (const work of all) {
    assert.equal(SECTIONS.slice(1).filter(type => matchesType(work, type)).length, 1);
    assert.equal(ASSETS.filter(type => matchesType(work, type)).length, matchesType(work, 'assets') ? 1 : 0);
  }
});

test('only a compatible child opens a filter and every leaf round-trips through navigation', () => {
  for (const parent of [...ASSETS, 'tools'] as const) {
    for (const sub of WORK_TYPES[parent]) {
      const key = workFocus(parent, sub);
      assert.equal(workFilterForFocus(key), parent);
      assert.equal(subtypeForFocus(key), sub);
    }
  }
  for (const key of ['assets:plugin', 'subjects:sound', 'tools:music', 'packs:place', 'materials:template/one']) {
    assert.equal(workFilterForFocus(key), undefined);
  }
});

test('a mixed pack matches each of its media types without classifying subjects as pictures', () => {
  const pack = { key: 'packs/mix', kind: 'pack', category: 'media', mediaKinds: ['audio', 'image'] } satisfies Partial<Work>;
  assert.deepEqual(WORK_TYPES.pack.filter(k => matchesType(pack, 'pack', k)), ['image', 'audio']);
  for (const subjectKind of WORK_TYPES.subject) {
    const subject = { ...pack, category: 'subject', subjectKind };
    assert.deepEqual(WORK_TYPES.subject.filter(k => matchesType(subject, 'subject', k)), [subjectKind]);
    assert.equal(matchesType(subject, 'pack', 'image'), false);
  }
  for (const category of WORK_TYPES.material) {
    assert.deepEqual(WORK_TYPES.material.filter(k => matchesType({ ...pack, category }, 'material', k)), [category]);
    assert.ok(matchesType({ key: category + '/one', kind: 'media' }, 'material', category));
  }
  for (const kind of ['workbench', 'connector', 'skill'] as const) {
    const work = { kind, key: 'skill:one' };
    assert.deepEqual(WORK_TYPES.tools.filter(k => matchesType(work, 'tools', k)), [kind === 'workbench' ? 'plugin' : kind]);
    assert.equal(matchesType(work, 'assets'), false);
  }
});

test('old cached works retain their categories where known, and legacy file drafts remain available', () => {
  assert.equal(workType({ kind: 'pack', key: 'packs/mika-dawn' }), 'pack');
  assert.equal(workType({ kind: 'pack', key: 'packs/mika-subject-mei' }), 'subject');
  assert.equal(workType({ kind: 'pack', key: 'packs/mika-studio-subject-mei' }), 'subject');
  assert.equal(workType({ kind: 'media', key: 'subject/mika-mei' }), 'subject');
  assert.equal(workType({ kind: 'media', key: 'media/mika-waves' }), 'pack');
  assert.equal(workType({ kind: 'media', key: 'sound/mika-waves' }), 'material');
  assert.equal(workType({ kind: 'pack', key: 'openfilm.share-draft:media:saved/photo.png' }), 'pack');
});

test('subjects and materials recover their stable local names, including renamed accounts', () => {
  const owners = new Set(['mika', 'mika_studio', 'original_mika']);
  assert.equal(localAssetKey('packs/mika-studio-subject-mei', owners), 'packs/subject-mei');
  assert.equal(localAssetKey('music/mika-studio-dawn', owners), 'music/dawn');
  assert.equal(localAssetKey('sound/original-mika-dawn', owners), 'sound/dawn');
  assert.equal(localAssetKey('music/mika-studio-dawn', owners, 'mika'), 'music/studio-dawn');
  assert.equal(localAssetKey('sticker/another-dawn', owners), 'sticker/another-dawn');
  const draft = 'openfilm.material-draft:f:saved/own/mika-sound/chime.wav';
  assert.equal(localAssetKey(draft, owners), draft);
  const old = { kind: 'pack', key: 'packs/mika-studio-dawn', entry: 'pack:mika/mika-studio-dawn' } as Work;
  assert.equal(withPackOwner(old, owners).entry, 'pack:mika_studio/mika-studio-dawn');
  assert.equal(withPackOwner({ ...old, by: 'mika' }, owners).entry, old.entry);
  assert.equal(withPackOwner({ ...old, entry: null }, owners).entry, null);
});

test('the file library opens its pack list, while existing links still open the requested detail', () => {
  assert.equal(workFilterForFocus('packs'), 'pack');
  for (const kind of [...SECTIONS, ...ASSETS]) assert.equal(workFilterForFocus(workFocus(kind)), kind);
  for (const key of ['pack:mika/mika-dawn', 'packs/mika-dawn', 'media/mika-photo', 'asset:sound/mika-waves', 'skill:mika/brush', 'tutorial:mika/art', 'example:mika/dawn']) {
    assert.equal(workFilterForFocus(key), undefined);
  }
});

test('edits to listed works appear in the corresponding review, upload and recovery lists', () => {
  for (const pending of ['reviewing', 'uploading', 'changes', 'interrupted', 'rejected'] as const) {
    const work = { state: 'listed', pending } as const;
    assert.ok(matchesState(work, 'all'));
    assert.ok(matchesState(work, 'listed'));
    assert.ok(matchesState(work, pending));
    assert.ok(!matchesState(work, 'drafts'));
    assert.ok(!matchesState(work, 'withdrawn'));
    assert.ok(matchesState({ state: pending, pending: null }, pending));
  }
});
