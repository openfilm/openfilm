import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressesIn, ELSEWHERE_MOST, elsewhereOf, elsewhereShown, withElsewhere } from './film-elsewhere.ts';

const of = (address: string) => { const one = elsewhereOf(address); return typeof one === 'string' ? one : [one.platform.id, one.href]; };

test('a film elsewhere: known by its address, kept as short as it still opens', () => {
  for (const [address, platform, href] of [
    ['https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333.1007&vd_source=abc', 'bilibili', 'https://www.bilibili.com/video/BV1xx411c7mD'],
    ['https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=12', 'bilibili', 'https://www.bilibili.com/video/BV1xx411c7mD?p=2'],
    ['https://b23.tv/aBcDeF1', 'bilibili', 'https://b23.tv/aBcDeF1'],
    ['https://www.xiaohongshu.com/explore/66f0a1b2000000001e01abcd?xsec_token=ABx_1=&xsec_source=pc_share&share_from_user_hidden=true', 'xiaohongshu', 'https://www.xiaohongshu.com/explore/66f0a1b2000000001e01abcd?xsec_token=ABx_1%3D&xsec_source=pc_share'],
    ['http://xhslink.com/a/AbC123', 'xiaohongshu', 'https://xhslink.com/a/AbC123'],
    ['https://www.douyin.com/user/MS4wLjABAAAAxyz?modal_id=7301234567890123456', 'douyin', 'https://www.douyin.com/video/7301234567890123456'],
    ['https://v.douyin.com/iABCdef/', 'douyin', 'https://v.douyin.com/iABCdef'],
    ['https://weixin.qq.com/sph/AbCdEf', 'channels', 'https://weixin.qq.com/sph/AbCdEf'],
    ['https://mp.weixin.qq.com/s/AbCdEf_123?scene=1', 'wechat', 'https://mp.weixin.qq.com/s/AbCdEf_123'],
    ['https://v.kuaishou.com/AbCdE', 'kuaishou', 'https://v.kuaishou.com/AbCdE'],
    ['https://video.weibo.com/show?fid=1034:4987654321&from=share', 'weibo', 'https://video.weibo.com/show?fid=1034%3A4987654321'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&t=10s', 'youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'youtube', 'https://youtu.be/dQw4w9WgXcQ'],
    ['https://www.tiktok.com/@river/video/7301234567890123456?is_from_webapp=1', 'tiktok', 'https://www.tiktok.com/@river/video/7301234567890123456'],
    ['https://x.com/river/status/1234567890?s=20', 'x', 'https://x.com/river/status/1234567890'],
    ['https://www.instagram.com/reel/AbC_123/?igsh=1', 'instagram', 'https://www.instagram.com/reel/AbC_123'],
    ['https://fb.watch/AbCdEf/', 'facebook', 'https://fb.watch/AbCdEf'],
    ['https://vimeo.com/123456789?share=copy', 'vimeo', 'https://vimeo.com/123456789'],
  ] as const) assert.deepEqual(of(address), [platform, href], address);
});

test('a film elsewhere: someone\'s page, a platform\'s own and a site of no platform are no film', () => {
  for (const address of ['https://space.bilibili.com/123456/video', 'https://www.bilibili.com/', 'https://www.xiaohongshu.com/user/profile/5f0a1b2c0000000001001234?xhsshare=CopyLink', 'https://www.douyin.com/user/MS4wLjABAAAAxyz',
    'https://www.youtube.com/@river', 'https://www.youtube.com/watch', 'https://www.youtube.com/playlist?list=PL1', 'https://www.tiktok.com/@river', 'https://x.com/river', 'https://www.instagram.com/river/', 'https://vimeo.com/river']) {
    assert.equal(of(address), 'page', address);
  }
  for (const address of ['https://example.com/video/1', 'https://youtube.com.example.com/watch?v=1', 'https://river@www.youtube.com/watch?v=1', 'javascript:alert(1)', 'youtube']) assert.equal(of(address), 'unknown', address);
});

test('a film elsewhere: what an app copies is read, several at once, each once, up to the most', () => {
  assert.deepEqual(addressesIn('7.99 复制打开抖音，看看【River的作品】 https://v.douyin.com/iABCdef/ 08/12 A@b.cd'), ['https://v.douyin.com/iABCdef/']);
  assert.deepEqual(addressesIn('youtube.com/watch?v=dQw4w9WgXcQ'), ['https://youtube.com/watch?v=dQw4w9WgXcQ']);
  const two = withElsewhere([], 'https://youtu.be/one https://b23.tv/two\nhttps://youtu.be/one');
  assert.deepEqual(two, { list: ['https://youtu.be/one', 'https://b23.tv/two'], why: null });
  assert.deepEqual(withElsewhere(two.list, 'https://x.com/river'), { list: two.list, why: 'page' });
  assert.deepEqual(withElsewhere(two.list, 'my film'), { list: two.list, why: 'unknown' });
  const many = withElsewhere([], Array.from({ length: 12 }, (_, i) => `https://youtu.be/film${i}`).join(' '));
  assert.equal(many.list.length, ELSEWHERE_MOST);
  assert.deepEqual(elsewhereShown(['https://youtu.be/one', 'https://example.com/1', 3, 'https://youtu.be/one']).map((one) => one.href), ['https://youtu.be/one']);
  assert.deepEqual(elsewhereShown(undefined), []);
});
