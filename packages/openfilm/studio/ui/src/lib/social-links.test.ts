import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEBSITE, contactId, linkOf, linkWords, platformById, platformIn, platformOf, platformsFor, typedOf } from './social-links.ts';

test('an email address comes first, then Chinese speakers see China\'s platforms, everyone else the world\'s', () => {
  assert.deepEqual(platformsFor('zh-CN').map((p) => p.id), ['email', 'wechat', 'bilibili', 'xiaohongshu', 'douyin', 'channels', 'github', 'x', 'youtube', 'tiktok', 'instagram', 'reel', 'linkedin', 'pinterest', 'reddit']);
  assert.equal(platformsFor('en')[0]!.id, 'email');
  assert.equal(platformsFor('en')[1]!.id, 'github');
  assert.equal(platformsFor('ja')[1]!.id, 'github');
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
  assert.equal(linkOf(platformById('bilibili'), 'http://space.bilibili.com/1'), 'https://space.bilibili.com/1');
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

test('WeChat and 视频号 are ids, kept under OpenFilm\'s address and shown as they are', () => {
  const wechat = linkOf(platformById('wechat'), 'river_film');
  assert.equal(wechat, 'https://openfilm.dev/wechat/river_film');
  assert.equal(platformOf(wechat!).id, 'wechat');
  assert.equal(contactId(wechat!), 'river_film');
  assert.equal(linkWords(wechat!), 'river_film');
  assert.equal(linkOf(platformById('wechat'), wechat!), wechat, 'one kept already stays as it is');
  const channels = linkOf(platformById('channels'), '河流在做片');
  assert.equal(platformOf(channels!).id, 'channels');
  assert.equal(contactId(channels!), '河流在做片');
  assert.equal(linkOf(platformById('wechat'), 'two words'), null);
  assert.equal(contactId('https://river.studio/'), null);
});

test('an email address is an id too, kept under OpenFilm\'s address and shown as it is', () => {
  const email = platformById('email');
  const kept = linkOf(email, 'river@openfilm.dev');
  assert.equal(kept, 'https://openfilm.dev/email/river@openfilm.dev');
  assert.equal(platformOf(kept!).id, 'email');
  assert.equal(contactId(kept!), 'river@openfilm.dev');
  assert.equal(linkWords(kept!), 'river@openfilm.dev');
  assert.equal(typedOf(email, kept!), 'river@openfilm.dev');
  assert.equal(linkOf(email, kept!), kept, 'one kept already stays as it is');
  assert.equal(linkOf(email, 'mailto:river.chen+film@mail.example.co'), 'https://openfilm.dev/email/river.chen+film@mail.example.co');
  assert.equal(linkOf(email, '邮箱：river@openfilm.dev'), 'https://openfilm.dev/email/river@openfilm.dev');
  assert.equal(linkOf(email, 'river'), null);
  assert.equal(linkOf(email, 'river@openfilm'), null, 'a domain has a dot');
  assert.equal(linkOf(email, 'two words@openfilm.dev'), null);
  assert.equal(linkOf(email, 'river@open/film.dev'), null);
  assert.equal(linkOf(email, `${'r'.repeat(170)}@openfilm.dev`), null, 'kept in the Community\'s 200 characters');
  assert.equal(platformIn('river@openfilm.dev')?.id, 'email', 'an address pasted in another row moves it to Email');
  assert.equal(platformIn('mailto:river@openfilm.dev')?.id, 'email');
  assert.equal(platformIn('river'), null);
});

test('a reel is a Vimeo page, or any address chosen as the reel', () => {
  assert.equal(platformOf('https://vimeo.com/123456').id, 'reel');
  const reel = linkOf(platformById('reel'), 'river.studio/reel');
  assert.equal(reel, 'https://river.studio/reel#reel');
  assert.equal(platformOf(reel!).id, 'reel');
  assert.equal(linkWords(reel!), 'river.studio/reel');
  assert.equal(linkOf(platformById('reel'), 'https://vimeo.com/123456?share=copy'), 'https://vimeo.com/123456');
  assert.equal(platformOf('https://river.studio/reel').id, 'website', 'the same address not chosen as the reel is a website');
});

test('each platform takes its own names and pages only', () => {
  const p = platformById;
  assert.equal(linkOf(p('github'), 'https://x.com/river'), null, 'another site\'s page is not GitHub\'s');
  assert.equal(linkOf(p('github'), 'river studio'), null);
  assert.equal(linkOf(p('github'), '-river'), null, 'GitHub names start with a letter or a digit');
  assert.equal(linkOf(p('github'), 'github.com/openfilm'), 'https://github.com/openfilm');
  assert.equal(linkOf(p('x'), 'a_name_longer_than_15'), null);
  assert.equal(linkOf(p('youtube'), 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv'), 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv', 'a channel page is kept whole');
  assert.equal(linkOf(p('tiktok'), '@openfilm'), 'https://www.tiktok.com/@openfilm');
  assert.equal(linkOf(p('linkedin'), 'https://www.linkedin.com/in/river-chen/?trk=x'), 'https://www.linkedin.com/in/river-chen');
  assert.equal(linkOf(p('reddit'), 'https://www.reddit.com/u/openfilm'), 'https://www.reddit.com/user/openfilm');
  assert.equal(linkOf(p('bilibili'), '12345678'), 'https://space.bilibili.com/12345678');
  assert.equal(linkOf(p('bilibili'), 'openfilm'), null, 'a Bilibili page is named by its number');
  assert.equal(linkOf(p('bilibili'), 'https://b23.tv/AbCdEf'), 'https://b23.tv/AbCdEf', 'a short link is kept');
  assert.equal(linkOf(p('xiaohongshu'), 'not-an-id'), null);
  assert.equal(linkOf(p('douyin'), 'https://v.douyin.com/iAbCdEf/'), 'https://v.douyin.com/iAbCdEf');
  assert.equal(linkOf(p('douyin'), 'https://www.douyin.com/user/self?from_tab_name=main'), null, 'one\'s own page on the web shows whoever opens it their own');
  assert.equal(linkOf(p('wechat'), '12345'), null, 'a WeChat id starts with a letter, six characters at least');
  assert.equal(linkOf(p('wechat'), 'river_2026'), 'https://openfilm.dev/wechat/river_2026');
  assert.equal(linkOf(WEBSITE, 'https://x.com/river'), 'https://x.com/river', 'a website may be anywhere');
});

test('a kept link shows in its field as what was typed for it', () => {
  assert.equal(typedOf(platformById('github'), 'https://github.com/openfilm'), 'openfilm');
  assert.equal(typedOf(platformById('youtube'), 'https://www.youtube.com/@river'), 'river');
  assert.equal(typedOf(platformById('bilibili'), 'https://b23.tv/AbCdEf'), 'https://b23.tv/AbCdEf');
  assert.equal(typedOf(platformById('wechat'), 'https://openfilm.dev/wechat/river_2026'), 'river_2026');
  assert.equal(typedOf(WEBSITE, 'https://river.studio/'), 'river.studio/');
});

test('what an app\'s "copy link" gives is taken: its words around the link are left out', () => {
  const p = platformById;
  assert.equal(linkOf(p('douyin'), '7- 长按复制此条消息，打开抖音搜索，查看TA的更多作品。 https://v.douyin.com/iAbCdEf/ 8@5.com :0pm'), 'https://v.douyin.com/iAbCdEf');
  assert.equal(linkOf(p('xiaohongshu'), '【小河的个人主页】😆 小红书号：95123456 https://xhslink.com/m/AbCdEf 复制此链接，打开【小红书】App查看精彩内容！'), 'https://xhslink.com/m/AbCdEf');
  assert.equal(linkOf(p('bilibili'), '【小河的个人空间-哔哩哔哩】 https://b23.tv/AbCdEf'), 'https://b23.tv/AbCdEf');
  assert.equal(linkOf(p('douyin'), '长按复制此条消息，打开小红书 https://xhslink.com/m/AbCdEf'), null, 'another platform\'s link in the words is not this one\'s');
  assert.equal(linkOf(p('douyin'), '打开抖音搜索 river'), null, 'words with no link are not a page');
});

test('a page of the site\'s own names no one: refused, or read for the name it is about', () => {
  const p = platformById;
  assert.equal(linkOf(p('github'), 'https://github.com/settings/profile'), null, 'whoever opens it sees their own settings');
  assert.equal(linkOf(p('github'), 'https://github.com/orgs/openfilm/repositories'), 'https://github.com/openfilm');
  assert.equal(linkOf(p('x'), 'https://x.com/home'), null);
  assert.equal(linkOf(p('x'), 'https://twitter.com/i/user/123'), 'https://twitter.com/i/user/123', 'one\'s page by its number, kept as it is');
  assert.equal(linkOf(p('instagram'), 'https://www.instagram.com/p/C1abcDEF/'), 'https://www.instagram.com/p/C1abcDEF', 'a post is no @p');
  assert.equal(linkOf(p('instagram'), 'https://www.instagram.com/stories/river.film/3300/'), 'https://www.instagram.com/river.film');
  assert.equal(linkOf(p('instagram'), 'https://www.instagram.com/explore/'), null);
  assert.equal(linkOf(p('pinterest'), 'https://pin.it/3xYz1AbC'), 'https://pin.it/3xYz1AbC', 'a short link\'s code is no name');
  assert.equal(linkOf(p('pinterest'), 'https://www.pinterest.com/pin/123456789/'), 'https://www.pinterest.com/pin/123456789');
  assert.equal(linkOf(p('linkedin'), 'https://www.linkedin.com/in/me/'), null, 'linkedin.com/in/me is whoever opens it');
  assert.equal(linkOf(p('xiaohongshu'), 'https://www.xiaohongshu.com/explore'), null);
  assert.equal(linkOf(p('douyin'), 'https://www.douyin.com/jingxuan'), null);
  assert.equal(linkOf(p('tiktok'), 'https://www.tiktok.com/foryou'), null);
});

test('a page\'s other addresses are made its own; what people write before a name is left out', () => {
  const p = platformById;
  assert.equal(linkOf(p('bilibili'), 'https://m.bilibili.com/space/12345678'), 'https://space.bilibili.com/12345678');
  assert.equal(linkOf(p('bilibili'), 'UID：12345678'), 'https://space.bilibili.com/12345678');
  assert.equal(linkOf(p('douyin'), 'https://www.iesdouyin.com/share/user/MS4wLjABAAAAv7iSuuXDJVDvJIPA0VUe3nE4hx9n9VFKqo4tYqkdOX0?u_code=1'), 'https://www.douyin.com/user/MS4wLjABAAAAv7iSuuXDJVDvJIPA0VUe3nE4hx9n9VFKqo4tYqkdOX0');
  assert.equal(linkOf(p('reddit'), 'u/river_film'), 'https://www.reddit.com/user/river_film');
  assert.equal(linkOf(p('reddit'), '/u/river_film'), 'https://www.reddit.com/user/river_film');
  assert.equal(linkOf(p('wechat'), '微信号：river_2026'), 'https://openfilm.dev/wechat/river_2026');
  assert.equal(linkOf(p('x'), '＠river'), 'https://x.com/river', 'a Chinese keyboard\'s ＠');
});

test('a name in any language\'s letters is kept as it is, short enough for the Community', () => {
  const youtube = linkOf(platformById('youtube'), '@小河拍电影');
  assert.equal(youtube, 'https://www.youtube.com/@小河拍电影');
  assert.equal(linkOf(platformById('youtube'), 'https://www.youtube.com/@%E5%B0%8F%E6%B2%B3%E6%8B%8D%E7%94%B5%E5%BD%B1'), youtube);
  assert.equal(typedOf(platformById('youtube'), youtube!), '小河拍电影');
  assert.equal(linkWords(youtube!), '@小河拍电影');
  const channels = linkOf(platformById('channels'), '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十');
  assert.ok(channels && channels.length <= 'https://'.length + 200, 'a 视频号 name of 30 characters fits the Community\'s 200');
  assert.equal(contactId(linkOf(platformById('channels'), '小河·拍电影🎬')!), '小河·拍电影🎬');
  assert.equal(contactId('https://openfilm.dev/channels/%E6%B2%B3%E6%B5%81'), '河流', 'one kept made %XX still reads');
});

test('a link shows an @name only for a name one chose', () => {
  assert.equal(linkWords('https://v.douyin.com/iAbCdEf'), 'v.douyin.com/iAbCdEf', 'a short link\'s code is no @name');
  assert.equal(linkWords('https://space.bilibili.com/12345678'), 'space.bilibili.com/12345678');
  assert.equal(linkWords('https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv'), 'youtube.com');
  assert.equal(linkWords('https://www.linkedin.com/in/river-chen'), '@river-chen');
});

test('an address pasted in a row of another platform moves the row to its platform', () => {
  assert.equal(platformIn('长按复制此条消息，打开抖音搜索，查看TA的更多作品。 https://v.douyin.com/iAbCdEf/')?.id, 'douyin');
  assert.equal(platformIn('https://github.com/openfilm')?.id, 'github');
  assert.equal(platformIn('https://river.studio'), null, 'a site is no platform\'s');
  assert.equal(platformIn('river'), null);
});
