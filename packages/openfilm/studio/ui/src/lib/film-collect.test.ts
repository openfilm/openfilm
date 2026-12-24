import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmCollection } from './film-collect.ts';

function pick(path: string, text = '') {
  const file = new File([text], path.split('/').at(-1)!);
  return Object.defineProperty(file, 'webkitRelativePath', { value: 'Folder/' + path });
}

test('collects a single page by name and follows only its local resources, preserving relative paths', async () => {
  const name = '宋体-山水有弧度.html';
  const entry = 'pages/' + name;
  const page = pick(entry, [
    '<link rel="stylesheet" href="../styles/a.css?v=1"><style>div {background:url(bg.jpg)}</style>',
    '<img srcset="s.webp 1x, l.webp 2x"><video poster="cover.png" src="../a%20b.mp4#t=1"></video>',
    '<div style="background:url(&quot;flower.png&quot;)"></div><iframe src="child.htm"></iframe>',
    '<script type="module" src="../js/main.js"></script><script>new Audio("bird.wav")</script>',
  ].join(''));
  const used = [
    page, pick('styles/a.css', '@import "b.css";'), pick('styles/b.css', '@import url(a.css); @font-face{src:url(../type/a.woff2)}'),
    pick('js/main.js', 'import x from "./mod.mjs"; fetch("story.json"); img.src = "a.jpg"; img.srcset = "d.jpg 1x, e.jpg 2x"; new URL("./b.jpg", import.meta.url)'),
    pick('js/mod.mjs', 'import "./main.js"; import("./next.js"); img.setAttribute("src", "c.jpg");'), pick('js/next.js'),
    pick('pages/child.htm', '<img src=../icon.svg>'), pick('icon.svg', '<image xlink:href="art.jpg"/>'),
    ...['pages/bg.jpg', 'pages/s.webp', 'pages/l.webp', 'pages/cover.png', 'a b.mp4', 'pages/flower.png', 'pages/bird.wav',
      'type/a.woff2', 'pages/story.json', 'pages/a.jpg', 'pages/d.jpg', 'pages/e.jpg', 'js/b.jpg', 'pages/c.jpg', 'art.jpg'].map(p => pick(p)),
  ];
  const result = await filmCollection([...used, pick('pages/unused.js'), pick('js/story.json'), pick('pages/b.jpg')], name);
  assert.equal(result?.entry, entry);
  assert.deepEqual(result?.files, new Map(used.map(f => [f.webkitRelativePath.slice('Folder/'.length), f])));
});

test('does not load URLs, run code, follow accidental strings or read unrelated files', async () => {
  const entry = pick('scene.html', [
    '<!-- <img src="unused.jpg"> --><a href="unused.jpg">view</a><img alt="unused.jpg">',
    '<img src="https://example.com/unused.jpg"><img src="//unused.jpg"><img src="/unused.jpg">',
    '<style>/* background:url(unused.jpg) */ a {content:"url(unused.jpg)"}</style><script>throw Error("never");',
    'const label = "fetch(\'unused.jpg\')"; // fetch("unused.jpg")\n',
    'img.src = "unused.jpg" + suffix; /* new Audio("unused.jpg") */</script>',
    '<img src="../unused.jpg"><img src="%2e%2e/unused.jpg"><img src=".git/file.svg">',
    '<script src="node_modules/foo.js"></script><script src="credentials.js"></script>',
    '<script>fetch("private/config.json"); fetch("data.json"); fetch(".env.json")</script>',
  ].join(''));
  const ignored = ['unrelated.js', '.git/file.svg', 'node_modules/foo.js', 'credentials.js', 'private/config.json', '.env.json'].map(p => pick(p));
  let reads = 0;
  for (const file of ignored) file.text = async () => { reads++; return ''; };
  const result = await filmCollection([entry, ...ignored, pick('unused.jpg'), pick('data.json', '{"password":"placeholder"}')], entry.name);
  assert.deepEqual([...result!.files.keys()], [entry.name]);
  assert.equal(reads, 0);
});

test('comments never join resource names, and attribute entities are decoded only once', async () => {
  const page = pick('index.html', [
    '<!-- <img src="ignored.png"> --><img src="first.png">',
    '<im<!-- removed -->g src="joined.png">',
    '<img src="rock&amp;roll.png"><img src="a&amp;apos;b.png">',
    '<script>const label = \'<img src="ignored.png">\';</script>',
    '<!-- unfinished <img src="ignored.png">',
  ].join(''));
  const choices = ['ignored.png', 'joined.png', 'first.png', 'rock&roll.png', "a'b.png", 'a&apos;b.png'];
  const result = await filmCollection([page, ...choices.map(name => pick(name))], page.name);
  assert.deepEqual([...result!.files.keys()], [page.name, 'first.png', 'rock&roll.png', 'a&apos;b.png']);
});

test('requires one readable HTML entry in the chosen folder and bounds text inspection', async () => {
  const name = 'test.html';
  const page = pick(name);
  for (const files of [[], [pick('other.html')], [pick('.private/' + name)], [page, pick('more/' + name)], [pick('../' + name)]]) {
    assert.equal(await filmCollection(files, name), null);
  }
  assert.equal(await filmCollection([pick('cover.png')], 'cover.png'), null);
  page.text = async () => { throw new Error('unreadable'); };
  assert.equal(await filmCollection([page], name), null);
  Object.defineProperty(page, 'size', { value: (4 << 20) + 1 });
  page.text = async () => '';
  assert.equal(await filmCollection([page], name), null);
});
