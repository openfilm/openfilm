import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { videoLinkOf, videoTag } from '../chat/src/lib/watched-links.ts';

const WORDS = { site: 'Site', by: 'By', length: 'Length', shots: 'Shots', coming: 'coming', here: 'here', none: 'none' };
const LINK = 'https://www.youtube.com/watch?v=abc';
const WATCHED = { id: '0123456789abcdef0123', title: 'Three days by the sea', page: LINK, site: 'YouTube', length: 23_200, w: 720, h: 1280, sound: true, shots: [{ at: 0, for: 2600 }, { at: 2600, for: 20_600 }], stills: 2, colors: ['#104030'], file: '/cache/film.mp4', until: Date.UTC(2026, 11, 25, 9, 30) };
const going = (more) => ({ of: LINK, state: 'playing', at: 3000, length: 23_000, stills: [], awaited: false, seen: { url: LINK, title: 'Three days by the sea', site: 'YouTube', by: 'Someone', cover: 'https://i.test/1.jpg', length: 23_200 }, ...more });

test('a link alone that is a video’s, or what an app shares of one; any other text stays as it is', () => {
  for (const link of [LINK, 'https://youtu.be/abc?si=1', 'https://m.youtube.com/shorts/abc', 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2', 'https://b23.tv/abc', 'https://v.douyin.com/abc/', 'https://www.douyin.com/video/712', 'https://www.douyin.com/discover?modal_id=712',
    'https://www.tiktok.com/@a.b/video/7', 'https://vm.tiktok.com/abc/', 'https://www.xiaohongshu.com/explore/66?xsec_token=1', 'https://xhslink.com/a/b', 'https://www.instagram.com/reel/abc/', 'https://www.instagram.com/someone/p/abc/', 'https://vimeo.com/12345']) assert.equal(videoLinkOf(` ${link}\n`), link);
  assert.equal(videoLinkOf('7.99 复制打开抖音，看看【小满的作品】# 海边  https://v.douyin.com/iABC/ 02/14 q@E.hB'), 'https://v.douyin.com/iABC/');
  assert.equal(videoLinkOf('http://xhslink.com/a/b'), 'https://xhslink.com/a/b');
  for (const text of ['', 'our bakery', 'https://www.youtube.com/', 'https://www.youtube.com/@someone', 'https://example.com/video/1', 'https://www.bilibili.com/', `like this ${LINK}`, `${LINK}\n${LINK}`, 'https://notyoutube.com/watch?v=1', `https://www.youtube.com/watch?v=${'a'.repeat(600)}`]) assert.equal(videoLinkOf(text), '', text.slice(0, 40));
});

test('its tag says what is known of the video by then, and the agent where it is or will be', () => {
  const plain = videoTag(LINK, null, '', WORDS);
  assert.deepEqual([plain.id, plain.link, plain.label, plain.kind, plain.card.text], [LINK, LINK, 'youtube.com', 'watched', ['coming']]);
  const now = videoTag(LINK, going(), '/cache/x/about.json', WORDS);
  assert.deepEqual([now.label, now.card.rows, now.image.src], ['Three days by the sea', [['Site', 'YouTube'], ['By', 'Someone'], ['Length', '0:23']], `/api/saved/web/picture?at=${encodeURIComponent('https://i.test/1.jpg')}&page=${encodeURIComponent(LINK)}`]);
  assert.match(now.facts, /ready in about 36 s\. \/cache\/x\/about\.json is written then.+at most 96 s.+do not download.+ask the person for the file.+neither it nor any picture/);
  const known = videoTag(LINK, going({ state: 'known', watched: WATCHED }), '/cache/x/about.json', WORDS);
  assert.deepEqual([known.id, known.label, known.card.rows.at(-1), known.card.text, known.image.src], [LINK, 'Three days by the sea', ['Shots', '2'], ['here'], '/api/watched/0123456789abcdef0123/0.jpg']);
  assert.match(known.facts, /at \/cache\/film\.mp4 until 2026-12-25T09:30Z/);
  const long = videoTag(LINK, going({ seen: { url: LINK, title: '在海边住三天，什么都没做，只是看着潮水来了又走' } }), '', WORDS);
  assert.deepEqual([long.label, long.card.title], ['在海边住三天，什么都没做…', '在海边住三天，什么都没做，只是看着潮水来了又走'], 'beside the question there is not much room');
  const failed = videoTag(LINK, going({ state: 'failed', why: 'locked' }), '/cache/x/about.json', WORDS);
  assert.deepEqual(failed.card.text, ['none']);
  assert.match(failed.facts, /could not be had for you \(it is copy protected\).+ask the person for the file/);
  for (const tag of [plain, now, known, failed]) assert.ok(tag.facts.length <= 2000 && !tag.facts.includes('\n'));
});

test('its words are there in every language', () => {
  for (const file of ['en-US.ts', 'zh-CN.ts', 'ja.ts', 'ko.ts', 'es.ts']) {
    const words = readFileSync(new URL(`../chat/src/i18n/locales/${file}`, import.meta.url), 'utf8');
    for (const key of ['site', 'by', 'length', 'shots']) assert.match(words, new RegExp(`^ {4}${key}: '[^']+',$`, 'm'), `${file}: ${key}`);
    for (const key of ['watchedComing', 'watchedHere', 'watchedNone']) assert.match(words, new RegExp(`^ {4}${key}: "[^"]+",$`, 'm'), `${file}: ${key}`);
  }
});
