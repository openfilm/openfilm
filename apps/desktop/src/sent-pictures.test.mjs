import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { PICTURE_NAME, piecesOf, sentPictures } from './sent-pictures.mjs';

const BASE = 'https://service.example/v1/agent';
const picture = (size = 20_000) => { const bytes = randomBytes(size); return { bytes, id: createHash('sha256').update(bytes).digest('hex'), url: `data:image/png;base64,${bytes.toString('base64')}` }; };
const bodyOf = (...pictures) => JSON.stringify({ model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }, ...pictures.map((p) => ({ type: 'image_url', image_url: { url: p.url } }))] }] });
const namesIn = (body) => JSON.parse(body).messages[0].content.slice(1).map((b) => b.image_url.url);

/** A service that keeps pictures, and what it was asked. `lose`: how many of its next PUTs the line loses. */
function service({ takes = true, refuse = null } = {}) {
  const kept = new Set(), asked = [], got = [];
  const s = { kept, asked, got, lose: 0, forget: () => kept.clear(),
    fetch: async (url, init) => {
      const path = url.slice(`${BASE}/pictures/`.length);
      asked.push(`${init.method} ${path === 'missing' ? path : 'picture'}`);
      assert.equal(init.headers.authorization, 'Bearer k');
      if (!takes) return new Response('{}', { status: 404 });
      if (path === 'missing') return Response.json({ missing: JSON.parse(init.body).pictures.filter((id) => !kept.has(id)) });
      if (s.lose > 0) { s.lose -= 1; throw new TypeError('fetch failed'); }
      if (path === refuse) return new Response('{}', { status: 400 });
      assert.equal(createHash('sha256').update(init.body).digest('hex'), path);
      kept.add(path);
      return Response.json({ held: path });
    },
    send: async (body) => {
      got.push(body);
      const missing = namesIn(body).filter((u) => u.startsWith(PICTURE_NAME)).map((u) => u.slice(PICTURE_NAME.length)).filter((id) => !kept.has(id));
      return missing.length ? Response.json({ error: { code: 'pictures_missing', metadata: { missing } } }, { status: 409 }) : new Response('ok');
    } };
  return s;
}
const from = { authorization: 'Bearer k' };

test('a conversation\'s pictures go up once: each step after sends only the new ones, and names the rest', async () => {
  const s = service(), send = sentPictures(BASE, s.fetch);
  const [a, b, c] = [picture(), picture(), picture()];
  assert.equal(await (await send(bodyOf(a, b), from, s.send)).text(), 'ok');
  assert.deepEqual(s.asked, ['PUT picture', 'PUT picture']);
  await send(bodyOf(a, b, c), from, s.send);
  await send(bodyOf(a, b, c), from, s.send);
  assert.equal(s.asked.length, 3, 'one more for the new one, none for the step after');
  assert.deepEqual(namesIn(s.got.at(-1)), [a, b, c].map((p) => PICTURE_NAME + p.id));
  assert.ok(s.got.at(-1).length < 1000);
});

test('a line that fails half-way: the next try sends the rest, not all of them again', async () => {
  const s = service(), send = sentPictures(BASE, s.fetch);
  const pictures = Array.from({ length: 12 }, () => picture());
  s.lose = 1;
  await assert.rejects(send(bodyOf(...pictures), from, s.send), /fetch failed/, 'said as any lost request is');
  assert.equal(s.got.length, 0);
  const first = s.kept.size;
  assert.ok(first >= 3, `${first} were there already`);
  s.asked.length = 0;
  assert.equal(await (await send(bodyOf(...pictures), from, s.send)).text(), 'ok');
  assert.equal(s.asked.filter((x) => x === 'PUT picture').length, 12 - first);
});

test('a service that let go of them gets them again, and a conversation taken up again asks first', async () => {
  const s = service(), pictures = Array.from({ length: 5 }, () => picture());
  let send = sentPictures(BASE, s.fetch);
  await send(bodyOf(...pictures), from, s.send);
  s.forget(); s.asked.length = 0;
  assert.equal(await (await send(bodyOf(...pictures), from, s.send)).text(), 'ok');
  assert.deepEqual(s.asked, ['POST missing', ...Array(5).fill('PUT picture')], 'told they are gone, it sent them');
  s.asked.length = 0;
  send = sentPictures(BASE, s.fetch);
  await send(bodyOf(...pictures), from, s.send);
  assert.deepEqual(s.asked, ['POST missing'], 'the app started again: they are still there');
});

test('a service that takes none by themselves gets them in the request, and is not asked again for a while', async () => {
  let now = 0;
  const s = service({ takes: false }), send = sentPictures(BASE, s.fetch, () => now);
  const p = picture();
  await send(bodyOf(p), from, s.send);
  await send(bodyOf(p), from, s.send);
  assert.deepEqual(s.got, [bodyOf(p), bodyOf(p)]);
  assert.equal(s.asked.length, 1);
  now += 11 * 60_000;
  await send(bodyOf(p), from, s.send);
  assert.equal(s.asked.length, 2, 'then tried once more');
});

test('one the service refuses goes in the request, beside those it has', async () => {
  const [a, b] = [picture(), picture()];
  const s = service({ refuse: a.id }), send = sentPictures(BASE, s.fetch);
  await send(bodyOf(a, b), from, s.send);
  assert.deepEqual(namesIn(s.got[0]), [a.url, PICTURE_NAME + b.id]);
});

test('only a message\'s own large pictures are named: never words that look like one, nor a small one', () => {
  const small = picture(200), large = picture();
  const body = JSON.stringify({ messages: [
    { role: 'tool', content: `{"image_url":{"url":"${large.url}"}}` },
    { role: 'user', content: [{ type: 'text', text: large.url }, { type: 'image_url', image_url: { url: small.url } }, { type: 'image_url', image_url: { url: large.url, detail: 'high' } }] }] });
  const { pieces, pictures } = piecesOf(body);
  assert.deepEqual([...pictures.keys()], [large.id]);
  assert.equal(pieces.map((p) => p.text ?? p.url).join(''), body, 'nothing else touched');
  const named = JSON.parse(pieces.map((p) => p.text ?? PICTURE_NAME + p.id).join(''));
  assert.deepEqual(named.messages[1].content.at(-1), { type: 'image_url', image_url: { url: PICTURE_NAME + large.id, detail: 'high' } });
  assert.equal(named.messages[1].content[0].text, large.url);
});
