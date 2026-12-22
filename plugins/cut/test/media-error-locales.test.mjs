import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const locales = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const load = (loc) => JSON.parse(readFileSync(new URL(`../i18n/${loc}.json`, import.meta.url), 'utf8')).exportTray.mediaError;

test('all cut locales define probeStart and probeParse with {probeDetail} alongside unchanged existing keys', () => {
  const expected = ['location', 'missing', 'noAudio', 'probeParse', 'probeStart', 'trimPastEnd', 'unreadable'];
  for (const loc of locales) {
    const media = load(loc);
    assert.deepEqual(Object.keys(media).sort(), expected.slice().sort(), loc);
    assert.ok(media.probeStart.includes('{probeDetail}') && media.probeStart.includes('{clip}') && media.probeStart.includes('{source}'), loc);
    assert.ok(media.probeParse.includes('{probeDetail}') && media.probeParse.includes('{clip}') && media.probeParse.includes('{source}'), loc);
  }
});

test('zh-CN probeParse prompt says 解析失败 (with tail), distinct from probeStart and unchanged unreadable', () => {
  const zh = load('zh-CN');
  assert.equal(zh.unreadable, '片段「{clip}」的素材「{source}」无法读取。请检查文件、读取权限及媒体格式后再导出。');
  const render = (tpl, probeDetail) => tpl.replace('{clip}', '12月21日').replace('{source}', 'assets/12月21日.mp4').replace('{probeDetail}', probeDetail);
  const parseText = render(zh.probeParse, '[0x7FFBEA50E6A4] ANOMALY');
  const startText = render(zh.probeStart, 'spawn ffprobe ENOENT');
  const unreadableText = render(zh.unreadable, '');
  assert.ok(parseText.includes('解析失败') && !parseText.includes('无法读取'), parseText);
  assert.ok(parseText.includes('[0x7FFBEA50E6A4] ANOMALY'), parseText);
  assert.equal(new Set([parseText, startText, unreadableText]).size, 3);
});
