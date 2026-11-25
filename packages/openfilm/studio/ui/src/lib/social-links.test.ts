import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEBSITE, linkOf, linkWords, platformById, platformOf, platformsFor } from './social-links.ts';

test('Chinese speakers see China\'s platforms first, everyone else the world\'s', () => {
  assert.equal(platformsFor('zh-CN')[0]!.id, 'xiaohongshu');
  assert.equal(platformsFor('en')[0]!.id, 'youtube');
  assert.equal(platformsFor('ja')[0]!.id, 'youtube');
  assert.equal(platformsFor('zh-CN').length, platformsFor('en').length);
});

test('a link is known by its host', () => {
  assert.equal(platformOf('https://space.bilibili.com/12345').id, 'bilibili');
  assert.equal(platformOf('https://twitter.com/river').id, 'x');
  assert.equal(platformOf('https://www.xiaohongshu.com/user/profile/abc').id, 'xiaohongshu');
  assert.equal(platformOf('https://river.studio'), WEBSITE);
});

test('a name there or an address becomes a page\'s https address', () => {
  assert.equal(linkOf(platformById('youtube'), '@riverisbuilding'), 'https://www.youtube.com/@riverisbuilding');
  assert.equal(linkOf(platformById('github'), 'openfilm'), 'https://github.com/openfilm');
  assert.equal(linkOf(platformById('weibo'), 'http://weibo.com/u/1'), 'https://weibo.com/u/1');
  assert.equal(linkOf(platformById('x'), 'x.com/river'), 'https://x.com/river');
  assert.equal(linkOf(WEBSITE, 'river.studio'), 'https://river.studio');
  assert.equal(linkOf(WEBSITE, 'not a site'), null);
  /* a platform's page without what a share adds after it; a site's address as it is */
  assert.equal(linkOf(platformById('xiaohongshu'), 'https://www.xiaohongshu.com/user/profile/5da7a2560000000001005c37?xsec_token=ABabcdef&xsec_source=pc_search'), 'https://www.xiaohongshu.com/user/profile/5da7a2560000000001005c37');
  assert.equal(linkOf(platformById('youtube'), 'https://www.youtube.com/@river?si=abc#top'), 'https://www.youtube.com/@river');
  assert.equal(linkOf(WEBSITE, 'https://river.studio/?ref=bio'), 'https://river.studio/?ref=bio');
  assert.equal(linkOf(platformById('x'), 'two words'), null);
  assert.equal(linkOf(platformById('x'), '   '), null);
});

test('a link shows one\'s name there, or a site its host', () => {
  assert.equal(linkWords('https://x.com/river'), '@river');
  assert.equal(linkWords('https://www.youtube.com/@river'), '@river');
  assert.equal(linkWords('https://river.studio/'), 'river.studio');
});
