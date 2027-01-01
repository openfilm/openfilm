import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOOKMARKS_KEPT, bookmarkable, iconSize, manifestIcons, pageIcons, withBookmarkIcon, downloadName, isLocalHost, navigation, permission, permissionKeys, plainUserAgent, popupGate, readAnswers, readBookmarks, request, riskyDownload, shownAddress, siteOf, typedAddress, withBookmark } from './browser-policy.mjs';

const hostOf = (address) => new URL(address).hostname;

test('this computer and its network are told from the web, however the address is written', () => {
  for (const local of ['http://localhost/', 'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://0.0.0.0/',
    'http://10.1.2.3/', 'http://172.16.0.1/', 'http://172.31.255.255/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://100.64.0.1/',
    'http://[::1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:c0a8:101]/', 'http://[fd00::1]/', 'http://[fe80::1]/',
    'http://app.localhost/', 'http://printer.local/', 'http://nas.lan/', 'http://router/', 'http://LOCALHOST./']) {
    assert.equal(isLocalHost(hostOf(local)), true, local);
  }
  for (const web of ['https://example.com/', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://100.128.0.1/', 'http://[2606:4700::1111]/', 'https://localhost.example.com/', 'https://local/x'.replace('local/', 'local.example/')]) {
    assert.equal(isLocalHost(hostOf(web)), false, web);
  }
});

test('a tab loads the web, hands other apps\' links to the person, and refuses the rest', () => {
  assert.equal(navigation('https://example.com/a?b#c'), 'load');
  assert.equal(navigation('http://localhost:5173/'), 'load');
  assert.equal(navigation('about:blank'), 'load');
  assert.equal(navigation('mailto:someone@example.com'), 'outside');
  assert.equal(navigation('tel:+15550100'), 'outside');
  for (const refused of ['file:///etc/passwd', 'openfilm://community/x', 'javascript:alert(1)', 'data:text/html,<script>1</script>', 'chrome://settings', 'devtools://devtools/x',
    'view-source:https://example.com', 'blob:https://example.com/1', 'about:config', 'ftp://example.com/', 'smb://server/share', 'x-apple.systempreferences:', 'not an address']) {
    assert.equal(navigation(refused), 'refuse', refused);
  }
});

test('typed text is an address, a host, or a search', () => {
  assert.equal(typedAddress('https://example.com/a b'), 'https://example.com/a%20b');
  assert.equal(typedAddress('example.com'), 'https://example.com/');
  assert.equal(typedAddress('  example.com/path?q=1  '), 'https://example.com/path?q=1');
  assert.equal(typedAddress('localhost:3000'), 'http://localhost:3000/');
  assert.equal(typedAddress('127.0.0.1:8080/x'), 'http://127.0.0.1:8080/x');
  assert.equal(typedAddress('192.168.1.10'), 'http://192.168.1.10/');
  assert.equal(typedAddress('how to color grade'), 'https://www.bing.com/search?q=how%20to%20color%20grade');
  assert.equal(typedAddress('what is 3.5mm'), 'https://www.bing.com/search?q=what%20is%203.5mm');
  assert.equal(typedAddress('file:///etc/passwd'), null);
  assert.equal(typedAddress('javascript://example.com/%0aalert(1)'), null);
  assert.equal(typedAddress(''), null);
  /* a name in look-alike letters goes to its encoded host, which the address field then shows */
  assert.equal(typedAddress('аpple.com'), 'https://xn--pple-43d.com/');
});

test('the address shown is the tab\'s own, its host encoded and any name and password left out', () => {
  assert.deepEqual(shownAddress('https://bank.example@evil.example/login'), { text: 'https://evil.example/login', host: 'evil.example', state: 'secure' });
  assert.equal(shownAddress('https://аpple.com/').host, 'xn--pple-43d.com');
  assert.equal(shownAddress('http://example.com/').state, 'insecure');
  assert.equal(shownAddress('http://localhost:3000/').state, 'local');
  assert.deepEqual(shownAddress('about:blank'), { text: '', host: '', state: 'none' });
});

test('the app\'s own servers are never reached; this computer and its network only by going there', () => {
  const own = ['http://127.0.0.1:4848', 'http://127.0.0.1:51234'];
  /* Studio and the agents\' doors: not as a page, not from a page, by no name for this computer */
  for (const address of ['http://127.0.0.1:4848/', 'http://localhost:4848/api/projects', 'http://[::1]:4848/', 'http://0.0.0.0:51234/secret/notion', 'ws://127.0.0.1:4848/live', 'http://anything.localhost:4848/']) {
    assert.equal(request({ url: address, type: 'mainFrame', top: null, own }), 'block', address);
    assert.equal(request({ url: address, type: 'xhr', top: 'http://localhost:3000/', own }), 'block', address);
  }
  /* a dev server the person goes to, and what its page asks of this computer */
  assert.equal(request({ url: 'http://localhost:3000/', type: 'mainFrame', own }), 'allow');
  assert.equal(request({ url: 'http://localhost:3000/api', type: 'xhr', top: 'http://localhost:3000/', own }), 'allow');
  assert.equal(request({ url: 'ws://localhost:3000/hmr', type: 'webSocket', top: 'http://localhost:3000/', own }), 'allow');
  /* a page of the web asking this computer or its network: a script, a picture, a frame, a socket */
  for (const type of ['xhr', 'image', 'script', 'subFrame', 'webSocket', 'ping', 'other']) {
    assert.equal(request({ url: 'http://192.168.1.1/admin', type, top: 'https://evil.example/', own }), 'block', type);
    assert.equal(request({ url: 'http://localhost:3000/', type, top: 'https://evil.example/', own }), 'block', type);
  }
  assert.equal(request({ url: 'http://localhost:3000/', type: 'xhr', top: null, own }), 'block');
  /* the web itself */
  assert.equal(request({ url: 'https://cdn.example/x.js', type: 'script', top: 'https://example.com/', own }), 'allow');
  assert.equal(request({ url: 'https://example.com:4848/', type: 'mainFrame', own }), 'allow');
  assert.equal(request({ url: 'data:image/png;base64,AA==', type: 'image', top: 'https://example.com/', own }), 'allow');
  assert.equal(request({ url: 'file:///etc/passwd', type: 'xhr', top: 'https://example.com/', own }), 'block');
});

test('a permission is refused unless listed; what reaches the person is asked, of a page that came safely', () => {
  const page = { site: 'https://example.com', mainFrame: true, secure: true };
  assert.equal(permission('clipboard-sanitized-write', page), 'allow');
  for (const asked of ['media', 'notifications', 'clipboard-read']) assert.equal(permission(asked, page), 'ask', asked);
  for (const refused of ['openExternal', 'geolocation', 'fullscreen', 'display-capture', 'midi', 'midiSysex', 'hid', 'serial', 'usb', 'fileSystem', 'idle-detection', 'window-management', 'keyboardLock', 'storage-access', 'top-level-storage-access', 'unknown', 'something-new']) {
    assert.equal(permission(refused, page), 'deny', refused);
  }
  assert.equal(permission('media', { ...page, mainFrame: false }), 'deny');
  assert.equal(permission('media', { ...page, secure: false }), 'deny');
  assert.equal(permission('clipboard-sanitized-write', { ...page, site: null }), 'deny');
  assert.deepEqual(permissionKeys('media', { mediaTypes: ['video', 'audio'] }), ['camera', 'microphone']);
  assert.deepEqual(permissionKeys('media', { mediaTypes: ['audio'] }), ['microphone']);
  assert.deepEqual(permissionKeys('media', { mediaType: 'video' }), ['camera']);
  assert.deepEqual(permissionKeys('media', {}), ['camera', 'microphone']);
  assert.deepEqual(permissionKeys('notifications'), ['notifications']);
});

test('answers kept on disk are read back only where they are answers', () => {
  assert.deepEqual(readAnswers({
    'https://example.com': { camera: 'allow', microphone: 'deny', usb: 'allow', geolocation: 'allow', notifications: 'maybe' },
    'https://example.com/path': { camera: 'allow' },
    'file:///x': { camera: 'allow' },
    'http://localhost:3000': { notifications: 'allow' },
  }), { 'https://example.com': { camera: 'allow', microphone: 'deny' }, 'http://localhost:3000': { notifications: 'allow' } });
  assert.deepEqual(readAnswers(null), {});
  assert.deepEqual(readAnswers([1, 2]), {});
  assert.equal(siteOf('https://example.com:8443/a?b'), 'https://example.com:8443');
  assert.equal(siteOf('about:blank'), null);
});

test('a download keeps a plain file name, and one that can run is known', () => {
  assert.equal(downloadName('../../.ssh/authorized_keys'), '_.._.ssh_authorized_keys');
  assert.equal(downloadName('.bashrc'), 'bashrc');
  assert.equal(downloadName('report.pdf. . .'), 'report.pdf');
  assert.equal(downloadName('a‮fdp.exe'), 'a_fdp.exe');
  assert.equal(downloadName(''), 'download');
  assert.equal(downloadName(`${'x'.repeat(300)}.mp4`).length, 200);
  assert.ok(downloadName(`${'x'.repeat(300)}.mp4`).endsWith('.mp4'));
  for (const runs of ['setup.exe', 'Tool.dmg', 'install.pkg', 'run.command', 'a.SH', 'x.jar', 'photo.jpg.scr']) assert.equal(riskyDownload(runs), true, runs);
  for (const plain of ['clip.mp4', 'photo.jpg', 'notes.pdf', 'archive.zip', 'font.woff2', 'noext']) assert.equal(riskyDownload(plain), false, plain);
});

test('a page opens a few tabs, not a flood', () => {
  let at = 0;
  const may = popupGate({ burst: 2, withinMs: 1000, most: 5, now: () => at });
  assert.equal(may(1), true);
  assert.equal(may(2), true);
  assert.equal(may(3), false);
  at = 1500;
  assert.equal(may(3), true);
  assert.equal(may(5), false);
});

test('ordinary sites see neither the app name nor Electron in the browser identity', () => {
  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) OpenFilm/0.4.1 Chrome/152.0.0.0 Electron/44.9.3 Safari/537.36';
  assert.equal(plainUserAgent(ua), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36');
  assert.equal(plainUserAgent(ua.replace('OpenFilm/0.4.1', 'OpenFilmDev/0.4.1-beta.2')), plainUserAgent(ua));
});

test('bookmarks are read as kept: web pages only, each address once, an icon only when it is an image', () => {
  const icon = 'data:image/png;base64,iVBORw0KGgo=';
  const read = readBookmarks([
    { url: 'https://example.com/', title: 'Example', icon },
    { url: 'https://example.com/', title: 'Again' },
    { url: 'file:///etc/passwd', title: 'A file' },
    { url: 'javascript:alert(1)', title: 'Code' },
    { url: 'http://localhost:3000/', title: 'Here', icon: 'data:text/html;base64,PGgxPg==' },
    { url: 'https://a.example/', title: 'x'.repeat(400), icon: `data:image/png;base64,${'A'.repeat(70_000)}` },
    'not one',
  ]);
  assert.deepEqual(read.map((b) => b.url), ['https://example.com/', 'http://localhost:3000/', 'https://a.example/']);
  assert.equal(read[0].icon, icon);
  assert.equal(read[1].icon, null);
  assert.equal(read[2].icon, null);
  assert.equal(read[2].title.length, 300);
  assert.deepEqual(readBookmarks({ url: 'https://example.com/' }), []);
  assert.equal(readBookmarks(Array.from({ length: BOOKMARKS_KEPT + 5 }, (_, i) => ({ url: `https://e.example/${i}` }))).length, BOOKMARKS_KEPT);
});

test('a page bookmarked goes first, once; taken out, it is gone; a page that is not the web is never kept', () => {
  let list = withBookmark([], { url: 'https://a.example/', title: 'A' }, true);
  list = withBookmark(list, { url: 'https://b.example/', title: 'B', icon: null }, true);
  list = withBookmark(list, { url: 'https://a.example/', title: 'A again' }, true);
  assert.deepEqual(list.map((b) => [b.url, b.title]), [['https://a.example/', 'A again'], ['https://b.example/', 'B']]);
  assert.deepEqual(withBookmark(list, { url: 'https://a.example/' }, false).map((b) => b.url), ['https://b.example/']);
  assert.deepEqual(withBookmark(list, { url: 'about:blank', title: 'Blank' }, true).map((b) => b.url), list.map((b) => b.url));
  assert.equal(bookmarkable('https://example.com/'), true);
  assert.equal(bookmarkable('chrome://settings'), false);
});

test('a bookmark gets its site\'s icon once it is found: only an image, and only where it changes', () => {
  const list = [{ url: 'https://a.example/', title: 'A', icon: null }, { url: 'https://b.example/', title: 'B', icon: null }];
  const icon = 'data:image/png;base64,iVBORw0KGgo=';
  const next = withBookmarkIcon(list, 'https://a.example/', icon);
  assert.deepEqual(next.map((b) => b.icon), [icon, null]);
  assert.equal(withBookmarkIcon(next, 'https://a.example/', icon), next, 'the same: nothing changed');
  assert.equal(withBookmarkIcon(list, 'https://a.example/', 'data:text/html;base64,PGgxPg=='), list, 'not an image');
  assert.equal(withBookmarkIcon(list, 'https://c.example/', icon), list, 'no such bookmark');
});

test('an icon\'s size is read from the file: PNG, ICO (its largest), GIF, JPEG, WebP, SVG', () => {
  const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47], 0); png.set([0, 0, 0, 180], 16); png.set([0, 0, 0, 180], 20);
  assert.equal(iconSize(png), 180);
  const ico = new Uint8Array(6 + 16 * 3); ico.set([0, 0, 1, 0, 3, 0], 0); ico[6] = 16; ico[7] = 16; ico[22] = 32; ico[23] = 32; ico[38] = 0; ico[39] = 0;
  assert.equal(iconSize(ico), 256, '0 is 256');
  const gif = new Uint8Array(10); gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 48, 0, 48, 0], 0);
  assert.equal(iconSize(gif), 48);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 64, 0, 120, 3, 0, 0, 0]);
  assert.equal(iconSize(jpeg), 120);
  const webp = new Uint8Array(30); webp.set([0x52, 0x49, 0x46, 0x46], 0); webp.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8); webp.set([191, 0, 0, 191, 0, 0], 24);
  assert.equal(iconSize(webp), 192);
  assert.equal(iconSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), Infinity);
  assert.equal(iconSize(new TextEncoder().encode('<html>')), 0);
});


test('the icons a page names, best first for a tile: one just larger than the tile, an SVG, then the largest smaller', () => {
  /* as YouTube's, Figma's and OpenAI's pages name theirs */
  const html = `<html><head><link rel="shortcut icon" href="https://www.youtube.com/img/favicon.ico" type="image/x-icon">
    <link rel="icon" href="/img/favicon_32x32.png" sizes="32x32"><link rel=icon href='/img/favicon_144x144.png' sizes=144x144>
    <link rel="icon" href="/img/favicon_96x96.png?a=1&amp;b=2" sizes="96x96"><link rel="mask-icon" href="/mask.svg">
    <link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/touch.png">
    <link rel="manifest" href="/manifest.json?v=1"><link rel="icon" href="javascript:alert(1)">
    <meta content="/images/logo_128dp.png" itemprop="image"></head><body><link rel="icon" href="/late.png"></body></html>`;
  const { icons, manifest } = pageIcons(html, 'https://www.youtube.com/');
  assert.deepEqual(icons.map((i) => [i.url.replace('https://www.youtube.com', ''), i.size]), [
    ['/img/favicon_144x144.png', 144], ['/touch.png', 180], ['/favicon.svg', Infinity], ['/img/favicon_96x96.png?a=1&b=2', 96],
    ['/img/favicon_32x32.png', 32], ['/img/favicon.ico', 0], ['/images/logo_128dp.png', 0],
  ], 'no mask icon, nothing but the web, nothing after the head; the home page\'s own picture last');
  assert.equal(icons.at(-1).square, true);
  assert.equal(manifest, 'https://www.youtube.com/manifest.json?v=1');
  assert.deepEqual(pageIcons(html, 'https://www.youtube.com/watch?v=x').icons.filter((i) => i.square), [], 'a page not the home page: its picture is no icon');
  assert.deepEqual(pageIcons('<p>no head', 'not an address'), { icons: [], manifest: null });
  assert.deepEqual(manifestIcons({ icons: [{ src: 'icon-512.png', sizes: '512x512' }, { src: 'mask.png', sizes: '192x192', purpose: 'maskable' }, { src: 'mono.png', sizes: '192x192', purpose: 'monochrome' }, { src: 'any.png', sizes: '192x192', purpose: 'any maskable' }, { src: 'data:x' }, null] }, 'https://www.figma.com/manifest.json')
    .map((i) => [i.url, i.size]), [['https://www.figma.com/any.png', 192], ['https://www.figma.com/icon-512.png', 512]]);
  assert.deepEqual(manifestIcons('nope', 'https://a.example/'), []);
});
