import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideCalendar } from './guide-calendar.ts';
import { beijingDate, beijingMidnight, boundaries, opensAt } from './schedule.ts';

const start = Date.parse(boundaries[0][1]);
const events = ['film', 'whale', 'share', 'promo', 'free', 'sale', 'red', 'thanks', 'contribute', 'invite', 'joint', 'ideas'];

test('the festival calendar changes year in Beijing and features each listed event once', () => {
  const days = guideCalendar(start, events);
  assert.deepEqual(days[0], { date: '2026-12-30', key: 'ideas' });
  assert.deepEqual(days[2], { date: '2027-01-01', key: 'film' });
  assert.equal(days.at(-1)?.date, '2027-01-10');
  assert.equal(days.length, 12);
  assert.deepEqual(new Set(days.map(day => day.key)), new Set(events));
  const midnight = Date.parse('2026-12-31T16:00Z');
  assert.equal(beijingDate(midnight - 1), '2026-12-31');
  assert.equal(beijingDate(midnight), '2027-01-01');
  assert.equal(beijingMidnight(midnight + 1), midnight);
});

test('a late launch keeps the original daily picks, release date and end date', () => {
  const late = Date.parse('2026-12-31T10:17:00+08:00');
  const days = guideCalendar(late, events);
  assert.equal(days.length, 11);
  assert.deepEqual(days[0], { date: '2026-12-31', key: 'sale' });
  assert.equal(opensAt('sale', late), late);
  assert.equal(opensAt('joint', late), Date.parse(boundaries[1][1]));
  assert.equal(opensAt('red', late), Date.parse(boundaries[1][1]));
  assert.equal(opensAt('film', late), Date.parse(boundaries[1][1]));
  assert.equal(opensAt('debut', late), late);
  assert.equal(opensAt('beta', late), Date.parse(boundaries[1][1]));
  assert.deepEqual(guideCalendar(Date.parse(boundaries[2][1]), events), []);
});

test('paused events are never featured, and early dates cannot feature unopened contests', () => {
  const listed = ['film', 'ideas'];
  const days = guideCalendar(start, listed);
  assert.deepEqual(days.slice(0, 3).map(day => day.key), ['ideas', 'ideas', 'film']);
  assert.ok(days.every(day => listed.includes(day.key)));
  assert.deepEqual(guideCalendar(start, []), []);
});
