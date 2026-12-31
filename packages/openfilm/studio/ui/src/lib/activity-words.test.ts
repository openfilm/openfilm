import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityDeadline, editionOf, letteredOf } from './activity-words.ts';

test('a New Year deadline shows Beijing time in Chinese and the local zone in English', () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const closes = '2027-01-01T00:00:00.000Z';
    assert.equal(activityDeadline(closes, 'zh-CN'), '1月1日 08:00 截止 · 北京时间');
    assert.match(activityDeadline(closes, 'en'), /^Closes Dec 31, 7:00\sPM EST$/);
    assert.equal(activityDeadline('2026-12-31T16:00:00Z', 'zh-CN'), '1月1日 00:00 截止 · 北京时间');
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("an activity's edition is told from its name by the number its id ends with", () => {
  const of = (id: string, title: string) => { const { name, edition } = editionOf(id, title); return [name, edition]; };
  assert.deepEqual(of('2026-12-25-film-of-the-week-1', '每周好片 第 1 期'), ['每周好片', '第 1 期']);
  assert.deepEqual(of('2026-12-25-film-of-the-week-1', '今週の一本 第 1 回'), ['今週の一本', '第 1 回']);
  assert.deepEqual(of('2026-12-25-film-of-the-week-1', '이주의 영상 1회'), ['이주의 영상', '1회']);
  assert.deepEqual(of('2027-03-05-film-of-the-week-12', 'Film of the Week 12'), ['Film of the Week', '12']);
  /* any other number is of the name */
  assert.deepEqual(of('2026-12-25-top-films', 'Top 10'), ['Top 10', '']);
  assert.deepEqual(of('2026-12-25-films-2', 'Films of 2026'), ['Films of 2026', '']);
});

test('a poster has the edition on a line of its own, and a number alone beside the name', () => {
  const of = (title: string, id = 'one-1') => letteredOf(id, title).lines;
  assert.deepEqual(of('每周好片 第 1 期'), ['每周好片', '第 1 期']);
  assert.deepEqual(of('OpenFilm 宣传官 第 1 期'), ['OpenFilm 宣传官', '第 1 期']);
  assert.deepEqual(of('이주의 영상 1회'), ['이주의 영상', '1회']);
  assert.deepEqual(of('Película de la semana 1'), ['Película de la semana 1']);
  assert.deepEqual(of('春节短片大赛', 'spring'), ['春节短片大赛']);
  assert.deepEqual([letteredOf('a', '春节短片大赛').long, letteredOf('a', 'A very long name for an event that goes on and on for ever').long], [false, true]);
});
