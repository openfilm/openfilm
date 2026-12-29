import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editionOf, letteredOf } from './activity-words.ts';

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
