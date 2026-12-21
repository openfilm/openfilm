import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicationDay } from './community-date.ts';

test('publication dates include the full year and the local day in each Community language', () => {
  const year = new Date().getFullYear();
  const at = new Date(year, 10, 29, 0, 5).toISOString();
  for (const language of ['zh-CN', 'en', 'es', 'ja', 'ko']) {
    const day = publicationDay(at, language);
    assert.ok(day?.includes(String(year)), language);
    assert.ok(day.includes('29'), language);
  }
  assert.equal(publicationDay(at, 'zh-CN'), `${year}年11月29日`);
  assert.equal(publicationDay(at, 'en'), `Nov 29, ${year}`);
});

test('publication dates follow the viewer’s time zone and omit missing or invalid timestamps', () => {
  const midnight = new Date(2025, 0, 1).getTime();
  assert.equal(publicationDay(new Date(midnight - 1).toISOString(), 'zh-CN'), '2024年12月31日');
  assert.equal(publicationDay(new Date(midnight).toISOString(), 'zh-CN'), '2025年1月1日');
  for (const unknown of [undefined, '', 'unknown']) assert.equal(publicationDay(unknown, 'en'), null);
});
