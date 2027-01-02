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

test('referral messages and instructions explain attribution without promising a model offer that can pause', () => {
  for (const en of [true, false]) {
    const draft = festivalLabels(en).inviteDraft;
    const brief = briefFor('invite', en);
    for (const text of [draft, brief.instructions[0][1]]) {
      assert.match(text, en ? /same browser/i : /同一浏览器/);
      assert.match(text, en ? /1 hour/ : /1 小时/);
      assert.match(text, en ? /primary email/ : /主邮箱/);
      assert.match(text, en ? /invitation check/ : /邀请确认/);
    }
    assert.match(draft, en ? /Jan 10 at 23:59 \(UTC\+8\)/ : /北京时间 1 月 10 日 23:59/);
    assert.doesNotMatch([draft, brief.intro, ...brief.instructions.flat(), ...brief.answer].join(' '), /DeepSeek|免费|\bfree\b|unlimited/i);
  }
});

test('DeepSeek promotes free chat and explains usage limits and separately billed services', () => {
  assert.equal(eventNames.zh.free[0], 'DeepSeek 畅享创作');
  assert.equal(festivalLabels(false).freeDeepSeekShort, 'DeepSeek 尽情对话免费不限量');
  assert.equal(eventNames.en.free[0], 'Create Freely with DeepSeek');
  for (const en of [false, true]) {
    const [, subtitle] = (en ? eventNames.en : eventNames.zh).free;
    const labels = festivalLabels(en);
    if (!en) assert.equal(labels.freeDeepSeek, 'DeepSeek 畅享创作，尽情对话免费不限量');
    for (const offer of [subtitle, labels.freeDeepSeek]) {
      assert.match(offer, en ? /unlimited free chat/i : /尽情对话免费不限量/);
    }
    const details = briefFor('free', en).instructions.flat().join(' ');
    assert.match(details, en ? /sign in.*built-in DeepSeek/i : /登录.*内置 DeepSeek/);
    assert.match(details, en ? /image, video, and voice.*rates/i : /图片、视频生成与配音.*收费/);
    assert.match(details, en ? /hourly or 24-hour usage limit/ : /每小时或 24 小时用量上限/);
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

test('the sale says what a renewal really gets and promises no price for the time left', () => {
  for (const en of [false, true]) {
    const brief = briefFor('sale', en), text = [brief.intro, ...brief.instructions.flat(), ...brief.answer].join(' ');
    assert.doesNotMatch(text, en ? /prorat|subscribe, renew/i : /折算|新订、续费/);
    assert.match(text, en ? /renews by itself on a date during the event/ : /续费日在活动期内.*活动价/);
    assert.match(text, en ? /any other date is at the regular price/ : /不在活动期内.*原价/);
    assert.match(text, en ? /can’t be bought again early/ : /不能提前重复购买/);
  }
});

test('both editions separate the 1.0 celebration from the entry and beta eligibility dates', () => {
  for (const en of [false, true]) {
    const t = festivalLabels(en);
    assert.match(t.launchTitle, /OpenFilm 1\.0/);
    assert.match(t.earlyEntry, en ? /Jan 1 at 00:00/ : /1 月 1 日零点/);
    assert.match(briefFor('debut', en).answer[1], en ? /before Jan 1/ : /元旦前/);
    for (const id of ['beta', 'thanks']) {
      assert.match(briefFor(id, en).instructions[0][1], en ? /before Jan 1, 2027 at 00:00/ : /2027 年 1 月 1 日零点前/);
    }
  }
});
