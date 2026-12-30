import assert from 'node:assert/strict';
import { test } from 'node:test';
import { briefFor } from './i18n/briefs.ts';
import { eventNames } from './i18n/events.ts';
import { festivalLabels } from './i18n/labels.ts';
import { awardText } from './i18n/awards.ts';
import { participationLabels } from './i18n/participation.ts';
import { explain } from './i18n/issues.ts';
import { totalPool } from './prizes.ts';

test('each event has a title, subtitle, brief and a valid related link in both festival editions', () => {
  assert.deepEqual(Object.keys(eventNames.en), Object.keys(eventNames.zh));
  for (const [lang, events] of Object.entries(eventNames)) {
    for (const [id, [title, subtitle]] of Object.entries(events)) {
      const brief = briefFor(id, lang === 'en');
      assert.ok(title && subtitle && brief.intro && brief.instructions.length, id);
      assert.ok(Object.hasOwn(events, brief.related), id);
    }
  }
});

test('referral messages and instructions do not promise a separate model offer that can pause', () => {
  for (const en of [true, false]) {
    const draft = festivalLabels(en).inviteDraft;
    const brief = briefFor('invite', en);
    assert.match(draft, /23:59/);
    assert.doesNotMatch([draft, brief.intro, ...brief.instructions.flat(), ...brief.answer].join(' '), /DeepSeek|免费|\bfree\b|unlimited/i);
  }
});

test('edition-specific offer labels and prize totals stay paired', () => {
  assert.equal(festivalLabels(true).annualDiscount + festivalLabels(true).discountUnit, '25%OFF');
  assert.equal(festivalLabels(false).annualDiscount + festivalLabels(false).discountUnit, '75折');
  for (const copy of Object.values(awardText)) {
    assert.ok(copy.total(totalPool.count).includes(String(totalPool.count)));
  }
});

test('a reply number, reward limit and service error are shown in the selected festival language', () => {
  const en = participationLabels(true), zh = participationLabels(false);
  assert.equal(en.watchReply(2), 'Watch reply 2');
  assert.equal(zh.watchReply(2), '观看回信 2');
  assert.equal(en.replyLimit(3), ', up to 3');
  assert.equal(zh.replyLimit(3), '，最多 3 部');
  assert.equal(explain({ code: 'sign-in' }, true), 'Sign in again to continue.');
  assert.equal(explain({ code: 'sign-in' }, false), '请重新登录后继续。');
});
