import test from 'node:test';
import assert from 'node:assert/strict';
import { fromWeb, pastedLink, pictureIn, typedLink } from './web-links.ts';

test('a link is pasted by itself or in the line an app shares it with; a text with one in it is a text', () => {
  assert.equal(pastedLink(' https://a.example/x?y=1 '), 'https://a.example/x?y=1');
  assert.equal(pastedLink('3.07 复制打开抖音，看看【小满的作品】雨夜 https://v.douyin.com/abc123/ 02/14 q@E.hB'), 'https://v.douyin.com/abc123/');
  assert.equal(pastedLink(`${'words '.repeat(60)} https://a.example/x`), '');
  assert.equal(pastedLink('a.example/x'), '');
  assert.equal(pastedLink('hello there'), '');
  assert.equal(pastedLink('file:///etc/passwd'), '');
});

test('typed, an address needs nothing before it', () => {
  assert.equal(typedLink('a.example/x'), 'https://a.example/x');
  assert.equal(typedLink('b23.tv/abc'), 'https://b23.tv/abc');
  assert.equal(typedLink('雨夜'), '');
  assert.equal(typedLink('v1.2'), '');
  assert.equal(typedLink('https://a.example'), 'https://a.example/');
});

test('a picture dragged out of a page, by how a browser says it', () => {
  const html = "<meta charset='utf-8'><img src=\"https://cdn.example/a.jpg?w=400&amp;h=300\" srcset=\"https://cdn.example/a.jpg?w=1600 1600w\" alt=\"Wet street\"/>";
  assert.deepEqual(pictureIn(html), { at: 'https://cdn.example/a.jpg?w=400&h=300', set: 'https://cdn.example/a.jpg?w=1600 1600w', name: 'Wet street' });
  assert.deepEqual(fromWeb({ html, uris: 'https://a.example/walk', text: '' }), { picture: { at: 'https://cdn.example/a.jpg?w=400&h=300', set: 'https://cdn.example/a.jpg?w=1600 1600w', name: 'Wet street', link: 'https://a.example/walk' } });
  assert.deepEqual(fromWeb({ html: '<a href="https://a.example/walk"><img src="https://cdn.example/b.png"></a>', uris: 'https://cdn.example/b.png', text: '' }), { picture: { at: 'https://cdn.example/b.png' } });
});

test('a piece of an article, a picture written into it and one of the app’s own are none', () => {
  assert.equal(pictureIn('<p>Rain <img src="https://cdn.example/a.jpg"></p>'), null);
  assert.equal(pictureIn('<img src="https://cdn.example/a.jpg"><img src="https://cdn.example/b.jpg">'), null);
  assert.equal(pictureIn('<img src="data:image/png;base64,AAAA">'), null);
  assert.equal(fromWeb({ html: '<img src="http://127.0.0.1:4000/api/x.jpg">', uris: '', text: '' }, 'http://127.0.0.1:4000/'), null);
  assert.equal(fromWeb({ html: '', uris: '', text: 'hello' }), null);
});

test('a link dragged is a link', () => {
  assert.deepEqual(fromWeb({ html: '<a href="https://a.example/walk">A walk</a>', uris: '# a walk\r\nhttps://a.example/walk', text: 'https://a.example/walk' }), { link: 'https://a.example/walk' });
  assert.deepEqual(fromWeb({ html: '', uris: '', text: 'https://a.example/walk' }), { link: 'https://a.example/walk' });
});
