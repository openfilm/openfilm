import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COLOR_NOTICE_IDLE_MS,
  COLOR_NOTICE_MERGE_MS,
  buildColorNoticeMessage,
  colorNoticeDisplay,
  shouldAutoReplyColorNotice,
} from '../chat/src/lib/color-notice.ts';

const ready = { projectIdMatches: true, hasConversation: true, hasActiveTurn: false, idleMs: 1000, online: true };

test('the notice waits 15 minutes of quiet and merges deletions over 4 seconds', () => {
  assert.equal(COLOR_NOTICE_IDLE_MS, 15 * 60 * 1000);
  assert.equal(COLOR_NOTICE_MERGE_MS, 4000);
});

test('a colour notice auto-replies when the project, conversation, quiet and connection all allow it', () => {
  assert.equal(shouldAutoReplyColorNotice(ready), true, 'positive control');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, online: undefined }), true, 'online unknown counts as online');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, idleMs: 0 }), true, 'the person was just active');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, idleMs: COLOR_NOTICE_IDLE_MS }), true, 'exactly 15 minutes is still inside');
});

test('every negative control keeps the notice quiet', () => {
  assert.equal(shouldAutoReplyColorNotice({ ...ready, projectIdMatches: false }), false, 'notice for another project');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, hasConversation: false }), false, 'no conversation shown');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, hasActiveTurn: true }), false, 'a reply is already running in this conversation');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, idleMs: COLOR_NOTICE_IDLE_MS + 1 }), false, 'idle past 15 minutes');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, idleMs: -1 }), false, 'idle time in the future');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, idleMs: Number.NaN }), false, 'unknown idle time');
  assert.equal(shouldAutoReplyColorNotice({ ...ready, online: false }), false, 'offline');
});

test('the display line names merged filters once, says the AI was already told and stays within 140 characters', () => {
  const { displayText } = buildColorNoticeMessage({
    titles: ['青橙胶片', '青橙胶片', ' 青橙胶片 ', '赛博紫'],
    summaries: ['已删除「青橙胶片」（片段 c1）', '已删除「赛博紫」（片段 c2）'],
  });
  assert.match(displayText, /🎨 Studio 调色通知/);
  assert.ok(displayText.includes('已自动告知当前 AI'));
  assert.equal(displayText.split('青橙胶片').length - 1, 1, 'duplicate title merged into one');
  assert.ok(displayText.includes('青橙胶片') && displayText.includes('赛博紫'));
  assert.ok(displayText.length <= 140, `length ${displayText.length}`);
});

test('the display line stays within 140 characters however many filters are deleted', () => {
  const titles = Array.from({ length: 40 }, (_, i) => `AI 滤镜 ${i} 号很长的名字`);
  const { displayText } = buildColorNoticeMessage({ titles, summaries: [] });
  assert.ok(displayText.length <= 140, `length ${displayText.length}`);
  assert.ok(displayText.startsWith('🎨 Studio 调色通知'));
  assert.ok(displayText.endsWith('已自动告知当前 AI'));
});

test('the instruction carries the deduped summaries and ends with the guard rails', () => {
  const { instruction } = buildColorNoticeMessage({
    titles: ['青橙胶片', '赛博紫'],
    summaries: ['已删除「青橙胶片」（片段 c1）', '已删除「青橙胶片」（片段 c1）', ' 已删除「赛博紫」（片段 c2） '],
  });
  assert.equal(instruction.split('已删除「青橙胶片」（片段 c1）').length - 1, 1, 'duplicate summary merged once');
  assert.ok(instruction.includes('已删除「赛博紫」（片段 c2）'));
  assert.ok(instruction.includes('知悉用户删除了这些效果（详细账本见附带的 <color_events>）'));
  assert.ok(instruction.includes('不要自动加回'));
  assert.ok(instruction.includes('不要擅自改其它滤镜'));
  assert.ok(instruction.includes('一两句简短确认'));
  assert.ok(instruction.includes('不要调用写入工具'));
  assert.ok(instruction.endsWith('不要调用写入工具。'), 'guard rails stay at the end');
  assert.ok(!new RegExp('请把.*加回来|重新创建|自动恢复全部').test(instruction), 'no wording that invites writes');
});

test('with no summaries the instruction is built from the titles, and the composer line keeps the guard rails out', () => {
  const { displayText, instruction } = buildColorNoticeMessage({ titles: ['青橙胶片', '青橙胶片'], summaries: ['', '  '] });
  assert.ok(instruction.includes('已删除的 AI 滤镜：青橙胶片。'));
  assert.equal(instruction.split('青橙胶片').length - 1, 1, 'titles deduplicated in the fallback sentence');
  assert.ok(!displayText.includes('不要调用写入工具'), 'the composer line is a notice, not the instruction');
  assert.ok(!displayText.includes('<color_events>'), 'no ledger tag leaks into the composer line');
});


test('the bubble promptDisplay is always a concrete object (never buildPromptDisplay undefined fallback)', () => {
  const { displayText, instruction } = buildColorNoticeMessage({ titles: ['青橙胶片'], summaries: [] });
  const d = colorNoticeDisplay(displayText);
  assert.ok(d, 'promptDisplay must not be undefined: undefined makes the bubble show the raw internal instruction');
  assert.equal(d.text, displayText);
  assert.deepEqual(d.references, []);
  assert.notEqual(d.text, instruction);
  assert.ok(!d.text.includes('不要调用写入工具'));
});
