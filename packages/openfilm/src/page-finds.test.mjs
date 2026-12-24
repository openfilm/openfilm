import test from 'node:test';
import assert from 'node:assert/strict';
import { findsOf, largerOf, largestOf, lasting, pageAsSeen, plainAddress, titleOf, togetherOf, videoAddress } from './page-finds.mjs';

/** @param {Partial<import('./page-finds.mjs').PageSeen>} [over] */
const page = (over = {}) => ({ url: 'https://studio.example/night', title: 'Night walks', meta: {}, data: [], pictures: [], videos: [], ...over });

test('a page of pictures gives each once, as large as it has it, without its marks and faces', () => {
  const { video, pictures, title, site } = findsOf(page({
    title: 'Night walks | studio.example',
    pictures: [
      { at: 'https://studio.example/logo.png', w: 200, h: 200 },
      { at: 'https://cdn.example/a-640.jpg', set: 'https://cdn.example/a-640.jpg 640w, https://cdn.example/a-1920.jpg 1920w', w: 640, h: 360, name: 'Wet street' },
      { at: 'https://cdn.example/b.jpg?w=400', w: 400, h: 300 },
      { at: 'https://cdn.example/b.jpg?w=1600', w: 1600, h: 1200, name: 'IMG_2031.jpg' },
      { at: 'https://cdn.example/avatars/me.jpg', w: 300, h: 300 },
      { at: 'https://cdn.example/dot.gif', w: 60, h: 60 },
      { at: 'data:image/gif;base64,AAAA' },
      { at: '/c.webp', name: 'photo' },
    ],
  }));
  assert.equal(video, undefined);
  assert.equal(title, 'Night walks');
  assert.equal(site, 'studio.example');
  assert.deepEqual(pictures.map(({ url }) => url), ['https://cdn.example/a-1920.jpg', 'https://cdn.example/b.jpg?w=1600', 'https://studio.example/c.webp']);
  assert.deepEqual(pictures[0], { url: 'https://cdn.example/a-1920.jpg', thumb: 'https://cdn.example/a-640.jpg', w: 1920, h: 1080, name: 'Wet street' });
  /* neither a file's name nor the word for any picture is what a person would call it */
  assert.equal(pictures[1].name, undefined);
  assert.equal(pictures[2].name, undefined);
});

test('a small picture that leads to the large one is the large one', () => {
  const [one] = findsOf(page({ pictures: [{ at: 'https://forum.example/thumbs/7.jpg', w: 180, h: 135, link: 'https://forum.example/full/7.jpg' }] })).pictures;
  assert.equal(one.url, 'https://forum.example/full/7.jpg');
  assert.equal(one.thumb, 'https://forum.example/thumbs/7.jpg');
});

test('where a site has the large picture is asked first, and the one on the page is kept beside it', () => {
  const [one] = findsOf(page({ pictures: [{ at: 'https://i.pinimg.com/236x/aa/bb/cc/x.jpg', w: 236, h: 354 }] })).pictures;
  assert.equal(one.url, 'https://i.pinimg.com/originals/aa/bb/cc/x.jpg');
  assert.equal(one.or, 'https://i.pinimg.com/236x/aa/bb/cc/x.jpg');
  for (const [small, large] of [
    ['https://pbs.twimg.com/media/Fabc?format=jpg&name=small', 'https://pbs.twimg.com/media/Fabc?format=jpg&name=orig'],
    ['https://i0.hdslb.com/bfs/archive/x.jpg@672w_378h_1c.webp', 'https://i0.hdslb.com/bfs/archive/x.jpg'],
    ['https://wx1.sinaimg.cn/orj360/00a.jpg', 'https://wx1.sinaimg.cn/large/00a.jpg'],
    ['https://mmbiz.qpic.cn/mmbiz_jpg/abc/640?wx_fmt=jpeg', 'https://mmbiz.qpic.cn/mmbiz_jpg/abc/0?wx_fmt=jpeg'],
    ['https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/330px-X.jpg', 'https://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg'],
    ['https://blog.example/wp-content/uploads/2026/01/tea-300x200.jpg', 'https://blog.example/wp-content/uploads/2026/01/tea.jpg'],
    ['https://shop.example/_next/image?url=%2Fpics%2Fa.jpg&w=640&q=75', 'https://shop.example/pics/a.jpg'],
    ['https://a.example/x.jpg?x-oss-process=image/resize,w_400', 'https://a.example/x.jpg'],
    ['https://plain.example/x.jpg?v=3', 'https://plain.example/x.jpg?v=3'],
  ]) assert.equal(largerOf(small), large);
  assert.equal(largerOf('not an address'), 'not an address');
});

test('the largest of the addresses a picture has', () => {
  assert.deepEqual(largestOf('a.jpg 320w, b.jpg 1280w, c.jpg 640w'), { at: 'b.jpg', w: 1280 });
  assert.deepEqual(largestOf('a.jpg, b.jpg 2x'), { at: 'b.jpg' });
  assert.deepEqual(largestOf('https://x.example/w_400,h_300/a.jpg 400w, https://x.example/w_800,h_600/a.jpg 800w'), { at: 'https://x.example/w_800,h_600/a.jpg', w: 800 });
  assert.equal(largestOf(undefined), undefined);
});

test('a video’s page is that video: its name, cover, length and who made it, and none of what is beside it', () => {
  const { video, pictures, url } = findsOf(page({
    url: 'https://www.youtube.com/watch?v=abc123&si=who-sent-it&feature=share', title: 'Rain on the window - YouTube',
    meta: { 'og:title': 'Rain on the window', 'og:image': 'https://i.ytimg.com/vi/abc123/hqdefault.jpg', 'og:site_name': 'YouTube' },
    data: [JSON.stringify({ '@type': 'VideoObject', name: 'Rain on the window', duration: 'PT3M25S', author: { '@type': 'Person', name: 'Mika' } })],
    pictures: [{ at: 'https://i.ytimg.com/vi/other/hqdefault.jpg', w: 480, h: 360 }], videos: [{ length: 15_000, box: 1280 }],
  }));
  assert.equal(url, 'https://www.youtube.com/watch?v=abc123');
  assert.deepEqual(pictures, []);
  assert.deepEqual(video, { title: 'Rain on the window', cover: 'https://i.ytimg.com/vi/abc123/maxresdefault.jpg', orCover: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg', length: 205_000, by: 'Mika' });
});

test('a video is known by the address, by what the page says it is, and not for a clip in an article', () => {
  for (const yes of ['https://youtu.be/abc123', 'https://www.youtube.com/shorts/abc', 'https://www.bilibili.com/video/BV1xx', 'https://b23.tv/abc']) assert.equal(videoAddress(yes), true, yes);
  for (const yes of ['https://www.douyin.com/video/7300', 'https://www.douyin.com/discover?modal_id=7300', 'https://vm.tiktok.com/ZM1/', 'https://vimeo.com/7654321', 'https://www.instagram.com/reel/Cx/']) assert.equal(videoAddress(yes), true, yes);
  for (const no of ['https://www.youtube.com/@mika', 'https://www.bilibili.com/', 'https://vimeo.com/mika', 'https://notyoutube.com/watch?v=1', 'nonsense']) assert.equal(videoAddress(no), false, no);
  const clip = JSON.stringify({ '@type': 'NewsArticle', video: { '@type': 'VideoObject', name: 'A clip' } });
  const pictures = [{ at: 'https://cdn.example/a.jpg', w: 1200, h: 800 }];
  assert.equal(findsOf(page({ data: [clip], pictures, videos: [{ box: 600 }] })).video, undefined);
  assert.equal(findsOf(page({ meta: { 'og:type': 'video.other', 'og:image': '/cover.jpg' }, pictures })).video?.cover, 'https://studio.example/cover.jpg');
  assert.ok(findsOf(page({ meta: { 'og:type': 'website', 'og:video': 'https://x.example/a.mp4' }, pictures })).video);
  assert.equal(findsOf(page({ meta: { 'og:type': 'article', 'og:video': 'https://x.example/a.mp4' }, pictures })).video, undefined);
});

test('an address keeps what says where it is, and loses who passed it on', () => {
  assert.equal(plainAddress('https://www.xiaohongshu.com/explore/66?xsec_token=AB&xsec_source=pc&share_id=9&utm_source=x'), 'https://www.xiaohongshu.com/explore/66?xsec_token=AB&xsec_source=pc');
  assert.equal(plainAddress('https://a.example/p?id=1&q=a%20b#comments'), 'https://a.example/p?id=1&q=a%20b');
  assert.equal(plainAddress('https://a.example/#/p/1'), 'https://a.example/#/p/1');
  assert.equal(plainAddress('nonsense'), 'nonsense');
});

test('a title loses the site’s name and the tags behind it', () => {
  assert.equal(titleOf('雨夜东京_哔哩哔哩_bilibili', 'bilibili.com', 'bilibili.com'), '雨夜东京');
  assert.equal(titleOf('在京都散步 #vlog #京都 - 抖音', 'douyin.com', 'douyin.com'), '在京都散步');
  assert.equal(titleOf('Coast – light and salt - Behance', 'Behance', 'behance.net'), 'Coast – light and salt');
  assert.equal(titleOf('A - B', 'studio.example', 'studio.example'), 'A - B');
  assert.equal(titleOf('#one #two', 'x.com', 'x.com'), '#one #two');
});

test('how long it lasts, as schema.org writes it', () => {
  assert.equal(lasting('PT3M25S'), 205_000);
  assert.equal(lasting('PT1H'), 3_600_000);
  assert.equal(lasting('P0D'), undefined);
  assert.equal(lasting('soon'), undefined);
  assert.equal(lasting(undefined), undefined);
});

test('several looks at one page are one', () => {
  const a = page({ pictures: [{ at: 'https://c.example/1.jpg', w: 800, h: 600 }] });
  const b = page({ title: 'Later', pictures: [{ at: 'https://c.example/1.jpg', w: 800, h: 600 }, { at: 'https://c.example/2.jpg', w: 800, h: 600 }] });
  const both = findsOf(togetherOf([a, b]));
  assert.equal(both.title, 'Later');
  assert.equal(both.pictures.length, 2);
  assert.equal(togetherOf([a]), a);
});

test('a page however it is written is read in one go', () => {
  const began = performance.now();
  const spaces = ' '.repeat(100_000);
  largestOf(`${'a,'.repeat(50_000)}${spaces}x`);
  titleOf(`${'a - '.repeat(75)}${spaces}`, 'x', 'x');
  largerOf(`https://a.example/${'x'.repeat(50_000)}`);
  assert.ok(performance.now() - began < 1500, `${performance.now() - began} ms`);
});

test('what runs in the page uses nothing from outside itself', () => {
  const source = pageAsSeen.toString();
  /* as text it is a whole function: none of this file's names in it */
  for (const name of ['COUNTED', 'LARGER', 'findsOf', 'wordsOf', 'plainAddress', 'LEAST']) assert.ok(!source.includes(name), name);
  assert.doesNotThrow(() => new Function(`return (${source})`)());
});
