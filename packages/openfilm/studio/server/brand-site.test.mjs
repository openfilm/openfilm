/* A brand read from its web site (brand-site.mjs): its name, its logo, its colors and letters. Nothing is asked of the
   web: the pages here are written out, and the one that is fetched is served by this machine. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { colorOf, nameFrom, pictureKind, readSite, readStyles, siteAddress, siteBrand, svgFile, tagsOf } from './brand-site.mjs';
import { reading } from './providers/web.mjs';

const MARK = '<svg viewBox="0 0 120 40"><path fill="currentColor" d="M0 0h120v40H0z"/></svg>';

test('the tags of a page, however it is written', () => {
  const page = '<!doctype html><!-- <a> --><A HREF=/ class=\'x "y"\' disabled>Hi</A><script>if (a < b) "<p>"</script><img alt="a > b" src=a.png/><p';
  assert.deepEqual([...tagsOf(page)].map((tag) => `${tag.closing ? '/' : ''}${tag.name}`), ['a', '/a', 'script', 'img', 'p']);
  const [link, , script, img] = tagsOf(page);
  assert.deepEqual(link.attrs, { href: '/', class: 'x "y"', disabled: '' });
  assert.equal(script.inside, 'if (a < b) "<p>"');
  assert.deepEqual([img.attrs.alt, img.attrs.src], ['a > b', 'a.png/']);
  /* one never closed is read to the end once, not from each start again */
  const began = Date.now();
  assert.equal([...tagsOf('<a "'.repeat(200_000))].length <= 1, true);
  assert.equal([...tagsOf('<script>'.repeat(200_000))].length, 0);
  assert.ok(Date.now() - began < 1500);
});

test('the name is the site\'s own, or the part of the title that is one', () => {
  assert.equal(readSite('<title>Home</title><meta property="og:site_name" content="Northpeak &amp; Co">', 'https://northpeak.com/').name, 'Northpeak & Co');
  assert.equal(readSite('<title>首页 - 山野咖啡</title><script type="application/ld+json">{"@graph":[{"@type":"WebPage","name":"首页"},{"@type":["LocalBusiness"],"name":"山野咖啡","logo":{"url":"/l.png"}}]}</script>', 'https://shanye.cn/').name, '山野咖啡');
  assert.equal(nameFrom('Tents for bad weather | Northpeak', 'www.northpeak.com'), 'Northpeak');
  assert.equal(nameFrom('一家开在永康路的咖啡馆 - 山野咖啡', 'shanye.cn'), '山野咖啡');
  assert.equal(nameFrom('山野咖啡', 'shanye.cn'), '山野咖啡');
  assert.equal(nameFrom('宜家家居官网-家 给生活更多-提供客厅，卧室- IKEA', 'ikea.cn'), 'IKEA');
  assert.equal(nameFrom('山野咖啡官网', 'shanye.cn'), '山野咖啡');
  assert.equal(nameFrom('Home | Coca-Cola', 'coke.example'), 'Coca-Cola');
  assert.equal(readSite('<p>nothing</p>', 'https://www.northpeak.com/').name, 'northpeak.com');
});

test('the logo: the one that leads home first, and nobody else\'s', () => {
  const page = `<link rel="apple-touch-icon" sizes="180x180" href="/touch.png"><link rel="icon" href="/favicon.ico">
    <header><button><svg viewBox="0 0 9 9"><path d="M0 0"/></svg></button><a href="/" aria-label="Northpeak">${MARK}</a><img src="/hero.jpg"></header>
    <section class="customers"><img alt="Acme logo" src="/acme-logo.png"></section><footer><img class="site-logo" src="/foot.png"></footer>`;
  const { marks } = readSite(page, 'https://northpeak.com/');
  assert.deepEqual(marks, [{ svg: MARK }, { url: 'https://northpeak.com/foot.png' }, { url: 'https://northpeak.com/touch.png' }]);
  assert.deepEqual(readSite('<a class="navbar-brand" href="/en"><img src="data:image/gif;base64,R0lGOD" data-src="//cdn.x.com/a.png"></a>', 'https://x.com.cn/en/').marks, [{ url: 'https://cdn.x.com/a.png' }]);
  /* somebody's channel: their picture, their name, and no address for the ending */
  const channel = readSite('<title>小满的厨房 - YouTube</title><meta property="og:title" content="小满的厨房"><meta property="og:image" content="https://yt3.com/a.jpg"><a href="/"><svg></svg></a>', 'https://www.youtube.com/@xiaoman');
  assert.deepEqual([channel.name, channel.marks[0], channel.line], ['小满的厨房', { url: 'https://yt3.com/a.jpg' }, '']);
});

test('a drawn logo is a file of its own, with nothing in it that runs or is fetched', () => {
  const file = svgFile('<svg class="h-6" width="60" height="20" onload="x()"><title>Logo</title><style>.a{fill:currentColor;background:url(https://x/y)}@import "z";</style><script>alert(1)</script><a href="javascript:x"><g class="a"><path d="M0 0h9" onclick="x()"/></g></a><linearGradient id="g"/><rect fill="url(#g)" width="3" height="3"></rect><foreignObject><b>x</b></foreignObject><image href="https://x/y.png"/><text x="1">A &amp; B</text></svg>') ?? '';
  assert.match(file, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 60 20" width="720" height="240">/);
  assert.doesNotMatch(file, /script|onload|onclick|javascript|https:\/\/x|foreignObject|<b>|@import|currentColor|<title/i);
  assert.match(file, /<g class="a"><path d="M0 0h9"\/><\/g><linearGradient id="g"\/><rect fill="url\(#g\)" width="3" height="3"><\/rect>/);
  assert.match(file, /<text x="1">A &amp; B<\/text><\/svg>$/);
  assert.equal(svgFile('<svg viewBox="0 0 9 9"><use href="#logo"/></svg>'), null, 'made of another part of the page');
  assert.match(svgFile('<svg viewBox="0 0 9 9"><defs><path id="p" d="M0 0"/></defs><use xlink:href="#p"/></svg>') ?? '', /<use href="#p"\/>/);
  /* a tag begun in a style and never ended is none in the file; a style in a wrapper keeps its colors, and one that names a part of the logo keeps the name */
  const styled = (/** @type {string} */ css) => /<style>(.*)<\/style>/s.exec(svgFile(`<svg viewBox="0 0 9 9"><style>${css}</style><path class="a" d="M0 0"/></svg>`) ?? '')?.[1];
  assert.equal(styled('.a{fill:red}<script href="//x/y.js" '), '.a{fill:red}script href="//x/y.js" ');
  assert.equal(styled('<![CDATA[.a{fill:#f00}.b>g{fill:currentColor}]]>'), '.a{fill:#f00}.b>g{fill:#111111}');
  assert.equal(styled('.a{fill:url("#g");mask:url( #m );background:url( "https://x/y" )}'), '.a{fill:url("#g");mask:url( #m );background:}');
  assert.equal(svgFile('<svg viewBox="0 0 9 9"></svg>'), null);
  assert.equal(svgFile('<svg><path d="M0 0"/></svg>'), null, 'no size to it');
  assert.equal(pictureKind(Buffer.from('<?xml version="1.0"?>\n<!-- x --><svg viewBox="0 0 1 1"/>')), '.svg');
  assert.equal(pictureKind(Buffer.from('<!doctype html><html><svg></svg></html>')), null, 'a page that says nothing was found');
});

test('colors as CSS writes them', () => {
  assert.deepEqual(['#1F3b2d', '#abc', '#1f3b2dff', '#1f3b2d40', 'rgb(31, 59, 45)', 'rgb(31 59 45 / .5)', 'rgba(31,59,45,1)', 'hsl(150 31% 18%)', 'hsl(0, 100%, 50%)', 'oklch(0.627 0.258 29.2)', 'red', 'var(--x)'].map((v) => colorOf(v)),
    ['#1f3b2d', '#aabbcc', '#1f3b2d', null, '#1f3b2d', null, '#1f3b2d', '#203c2e', '#ff0000', '#ff0000', null, null]);
  assert.equal(colorOf('0 100% 50%', true), '#ff0000');
  assert.equal(colorOf('0 100% 50%'), null);
});

test('its styles say its colors and its letters', () => {
  const css = `/* { } */ :root { --primary: 222 47% 11%; --primary-foreground: #fff; --brand: #ff5a1f; --brand-100: #ffeee6; --font-head: "Söhne Breit", sans-serif; --ink: #14140f; }
    @font-face { font-family: X; src: url(x) } @media (min-width: 1px) { body { font: 400 16px/1.5 '__Inter_3f2a1c', '__Inter_Fallback_3f2a1c', sans-serif; color: var(--ink); background: #f6f4ef } }
    h1, h2 { font-family: var(--font-head); font-weight: 700 } .a { color: #0a7 } .b { background-color: #00aa77 } .c { border-color: #123456 } .d { fill: var(--brand) } .e { color: var(--brand) } .f { background: #00aa77 }`;
  assert.deepEqual(readStyles(css), { said: ['#ff5a1f', '#0f1729'], often: ['#00aa77', '#ff5a1f'], ground: '#f6f4ef', words: '#14140f', title: { family: 'Söhne Breit', weight: 700 }, text: { family: 'Inter', weight: 400 } });
  assert.deepEqual(readStyles('body { font-family: -apple-system, "PingFang SC", sans-serif } h1 { font-weight: 800 }'), { said: [], often: [] }, 'what stands in for a font is no choice');
  const began = Date.now();
  readStyles('/*'.repeat(300_000));
  readStyles('a{'.repeat(300_000));
  assert.ok(Date.now() - began < 1500);
});

test('an address as one types it, or in a line copied out of an app', () => {
  assert.deepEqual(['northpeak.com', ' https://a.cn/x ', '山野咖啡 https://v.douyin.com/abc/ 复制此链接', 'hello', 'file:///etc/passwd'].map(siteAddress), ['https://northpeak.com/', 'https://a.cn/x', 'https://v.douyin.com/abc/', null, null]);
});

test('a site is asked for its page, its styles and its logo; this machine is not a site', async () => {
  const png = Buffer.alloc(40);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(180, 16);
  png.writeUInt32BE(180, 20);
  /** @type {Record<string, [string, string | Buffer]>} */
  const files = {
    '/': ['text/html; charset=utf-8', '<title>山野咖啡 | 永康路</title><meta name="theme-color" content="#1f3b2d"><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/gone.css"><a href="/"><img src="/logo-gone.png"></a><link rel="apple-touch-icon" href="/t.png">'],
    '/a.css': ['text/css', 'h1 { font-family: "Source Han Serif" } :root { --brand: #c8643b }'], '/t.png': ['image/png', png], '/notes': ['application/pdf', 'x'],
  };
  const server = createServer((req, res) => { const file = files[req.url ?? '']; res.writeHead(file ? 200 : 404, { 'content-type': file?.[0] ?? 'text/plain' }); res.end(file?.[1] ?? ''); });
  await new Promise((go) => server.listen(0, '127.0.0.1', () => go(undefined)));
  after(() => { reading.publicOnly = true; server.close(); });
  const at = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  await assert.rejects(siteBrand(at), /only public web pages/);
  reading.publicOnly = false;
  const brand = await siteBrand(at);
  assert.deepEqual([brand.name, brand.said, brand.title, brand.mark?.ext, brand.mark?.bytes.length], ['永康路', ['#c8643b', '#1f3b2d'], { family: 'Source Han Serif' }, '.png', 40]);
  await assert.rejects(siteBrand(`${at}/notes`), /not a web page/);
  await assert.rejects(siteBrand(`${at}/no`), /404/);
});
