import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_SECTIONS, assetSection } from './asset-sections.ts';
import { LIBRARY_KINDS, spotNamed } from './library-kinds.ts';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';

test('the desktop sidebar has three stable asset destinations', () => {
  assert.deepEqual(ASSET_SECTIONS.map(({ id }) => id), ['files', 'subjects', 'materials']);
  assert.deepEqual(ASSET_SECTIONS.map(({ kind }) => kind), ['files', 'role', 'template']);
  for (const { id, kind } of ASSET_SECTIONS) assert.equal(assetSection(kind), id);
});

test('deep links, folders and saved categories resolve to a single parent', () => {
  for (const kind of LIBRARY_KINDS) {
    const section = assetSection(kind);
    assert.equal(ASSET_SECTIONS.filter(({ id }) => id === section).length, 1);
  }
  for (const file of ['saved/Travel', 'ref', 'duplicates', 'stock']) assert.equal(assetSection(spotNamed(file).kind), 'files');
  for (const subject of ['role', 'brand']) assert.equal(assetSection(spotNamed(subject).kind), 'subjects');
  for (const item of ['starred', 'music', 'caption', 'sticker', 'sound', 'effect', 'filter', 'transition']) {
    assert.equal(assetSection(spotNamed(item).kind), 'materials');
  }
});

test('the former library name remains searchable and subject types have distinct labels', () => {
  for (const table of [en, es, ja, ko, zhCN]) {
    const { desktopNavigation: nav, libraryKinds: kinds, libraryPage: page } = table;
    const entries = [nav.library, kinds.files, kinds.role, nav.materials];
    assert.ok(entries.every(word => word?.trim()));
    assert.equal(new Set(entries).size, 4);
    assert.ok(nav.libraryAlias?.trim() && nav.libraryAlias !== nav.library);
    assert.notEqual(kinds.role, page.role_person);
    if (table === zhCN) {
      assert.deepEqual(entries, ['资产', '文件', '主体', '素材']);
      assert.equal(nav.libraryAlias, '资源库');
      assert.deepEqual([page.role_person, page.role_place, page.role_object], ['角色', '场景', '道具']);
    }
  }
});
