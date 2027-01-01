/** The badges' own rules in the window: what a card may show, what the notice says, how the medal is drawn and turned. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { bindBadgeInput, collectionOf } from './gallery.js';
import { words } from './i18n/words.js';
import { inboxItems, noticeText } from './inbox.js';
import { kindFor, revealPose } from './light.js';
import { mountBadge } from './viewer.js';

const languages = ['en-US', 'zh-CN', 'ja-JP', 'ko-KR', 'es-ES'];
const grades = [1, 2, 3, 4, 5, 6, 7, 8];
// Made up here, three of each grade: the real ones come from the service, each only to who may see it.
const cards = grades.flatMap(grade => [0, 1, 2].map(n => ({
  id:'g' + grade + 'n' + n, grade, source:0,
  ...Object.fromEntries(['en', 'zh', 'ja', 'ko', 'es'].map(lang => [lang, [lang + ' name ' + grade + n, lang + ' caption']])),
})));
const badges = cards.map(({ id }) => ({ id, earnedAt:'2026-12-28T03:00:00Z', unrevealed:true }));
const secrets = cards.filter(card => card.grade === 6);

const medals = ['beta', 'debut', 'invite', 'contribute'];
const asset = async name => new Response(gunzipSync(await readFile(new URL('../../festival/art/relief/' + name + '.glb.gz', import.meta.url))));

test('a notice names a new badge in five languages, and never a surprise', () => {
  const batch = inboxItems({ badges, cards });
  assert.equal(batch.length, cards.length);
  assert.equal(batch[0].card.grade, 6);
  for (const lang of ['en', 'zh', 'ja', 'ko', 'es']) for (const item of batch) {
    const { grade, title, thumbnail } = noticeText(item, batch.length, lang);
    assert.match(grade, new RegExp(String(cards.length)));
    assert.equal(title, item.card.grade === 6 ? words(lang).sealed : item.card[lang][0]);
    assert.equal(thumbnail, item.card.grade === 6 ? null : item.card.id + '-sm.webp');
  }
});

test('only joined receipts are told of once; malformed paths and counts cannot produce artwork', () => {
  const [a, b] = badges;
  assert.equal(inboxItems({ cards, badges:[a, a, { ...b, earnedAt:null }] }).length, 1);
  assert.equal(inboxItems({ cards:[], badges }).length, 0);
  assert.equal(inboxItems({ cards:[{ ...cards[0], id:'../x' }], badges:[{ ...a, id:'../x' }] }).length, 0);
  assert.throws(() => inboxItems({ count:42 }));
});

test('a sealed surprise is not in the collection before its reveal, and is a count until it is earned', () => {
  const t = words('en');
  const owner = collectionOf({ badges, cards, pinned:[] }, true, t);
  assert.deepEqual([...owner.sealed].sort(), secrets.map(card => card.id));
  assert.equal(owner.order.length, cards.length - secrets.length);
  const seen = collectionOf({ badges:badges.map(b => ({ ...b, unrevealed:undefined })), cards, pinned:[] }, true, t);
  assert.equal(seen.sealed.length, 0);
  assert.equal(seen.order.length, cards.length);
  const none = { cards, pinned:[], badges:[], hiddenRemaining:24 };
  assert.equal(collectionOf(none, true, t).hiddenRemaining, 24);
  assert.deepEqual(collectionOf(none, true, t).order, []);
  assert.equal(collectionOf(none, false, t).hiddenRemaining, 0);
  for (const n of [undefined, null, '1', 1.5, -1, 25]) assert.equal(collectionOf({ ...none, hiddenRemaining:n }, true, t).hiddenRemaining, 0);
});

test('a visitor sees what is shown, without its date, its progress or how a surprise is earned', () => {
  const [surprise] = secrets, ordinary = cards[0];
  const data = {
    pinned:[surprise.id, ordinary.id], badges:badges.filter(b => [surprise.id, ordinary.id].includes(b.id)),
    cards:[surprise, ordinary].map(card => ({ ...card, reason:{ en:'editing steps', zh:'具体操作' } })),
  };
  assert.equal(collectionOf(data, true, words('zh-CN')).cards.get(surprise.id).reason, '具体操作');
  const visit = collectionOf(data, false, words('en'));
  assert.equal(visit.cards.get(surprise.id).reason, null);
  assert.equal(visit.cards.get(ordinary.id).reason, 'editing steps');
  assert.equal(visit.cards.get(ordinary.id).date, undefined);
  assert.equal(visit.cards.get(ordinary.id).next, null);
  assert.deepEqual(collectionOf({ pinned:[ordinary.id], cards, badges }, false, words('en')).order, [ordinary.id]);
  assert.throws(() => collectionOf({ pinned:[ordinary.id], cards, badges:[] }, true, words('en')));
});

test('every medal shipped packs into finite vertices and valid triangles', async t => {
  t.mock.method(globalThis, 'fetch', asset);
  // Stop at the GL upload boundary. No browser or GPU needed on CI.
  for (const file of medals) {
    const stop = new Error('End of upload');
    let vertices, triangles;
    const gl = new Proxy({
      getProgramParameter: () => true,
      bufferData(_, data) {
        if (data instanceof Float32Array) vertices = data;
        if (data instanceof Uint32Array) { triangles = data; throw stop; }
      },
    }, { get: (target, name) => target[name] ?? (() => {}) });
    await assert.rejects(mountBadge({ getContext: () => gl }, file, { reducedMotion: true }), error => error === stop);
    assert.ok(vertices.length && vertices.length % 16 === 0 && vertices.every(Number.isFinite), file);
    assert.ok(triangles.length && triangles.length % 3 === 0, file);
    assert.ok(triangles.every(i => i < vertices.length / 16), file);
  }
});

test('bad exports, unsupported browsers and cancellation let the caller use its poster', async t => {
  const canvas = { getContext: () => null }, options = { reducedMotion: true };
  const { mock } = t.mock.method(globalThis, 'fetch', asset);
  mock.mockImplementationOnce(() => new Response('', { status: 404 }));
  mock.mockImplementationOnce(() => new Response(new Uint8Array(128)), 1);
  await assert.rejects(mountBadge(canvas, '', options), /could not be loaded/);
  await assert.rejects(mountBadge(canvas, '', options), /Invalid badge GLB/);
  await assert.rejects(mountBadge(canvas, 'beta', options), /WebGL2 unavailable/);
  const signal = AbortSignal.abort();
  await assert.rejects(mountBadge(canvas, 'beta', { ...options, signal }), { name: 'AbortError' });
});

function viewerCanvas(t, capture = {}) {
  for (const [key, value] of Object.entries({
    ResizeObserver: class { observe() {} disconnect() {} },
    devicePixelRatio: 1, requestAnimationFrame: fn => fn(0), cancelAnimationFrame: () => {},
  })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else delete globalThis[key]; });
  }
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 320, clientHeight: 320, style: {},
    setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {},
  });
  const gl = new Proxy({
    canvas, getProgramParameter: () => true, FRAMEBUFFER_COMPLETE: 1, checkFramebufferStatus: () => 1,
    getError: () => 0, NO_ERROR: 0, ...capture,
  }, { get: (target, name) => target[name] ?? (() => {}) });
  canvas.getContext = () => gl;
  return canvas;
}

test('Makers keep the enamel gradient and their straight-on portraits', async t => {
  let vertices, framing, exposure, opacity;
  const canvas = viewerCanvas(t, {
    bufferData(_, data) { if (data instanceof Float32Array) vertices = data; },
    getUniformLocation: (_, name) => name,
    uniform2fv(name, value) { if (name === 'framing') framing = value; },
    uniform2f(name, value) { if (name === 'pose') opacity = value; },
    uniformMatrix3fv(name, _, value) { if (name === 'exposure') exposure = value; },
  });
  for (const [badgeId, file] of [['makers','contribute'], ['premiere','debut']]) {
    const viewer = await mountBadge(canvas, await (await asset(file)).blob(), { badgeId, reducedMotion:true });
    if (badgeId === 'makers') {
      assert.deepEqual(framing, [210 / (36 * 6.16), 1 / 6.16]);
      assert.equal(exposure[8], 1);
      viewer.present(Math.PI/3);
      assert.ok(opacity > 0 && opacity < 1);
      viewer.present(Math.PI/2);
      assert.ok(opacity < 1e-6);
      viewer.present();
      viewer.flip();
      assert.equal(exposure[8], -1);
    } else {
      assert.equal(framing[1], 1 / Math.hypot(1.55, 5.88, .84));
      assert.ok(exposure[8] < 1);
    }
    const enamel = new Set();
    for (let i = 6; i < vertices.length; i += 16) {
      const r = vertices[i], g = vertices[i+1], b = vertices[i+2];
      if (r > 2.35 * g && r > 2.35 * b && b < .055) enamel.add(r);
    }
    if (badgeId === 'makers') {
      assert.ok(enamel.size > 20, 'the desert sunset is shaded per vertex');
      assert.ok(Math.min(...enamel) < .2 && Math.max(...enamel) > .99, 'the sky runs from deep red to glowing orange');
    }
    viewer.destroy();
  }
});

test('a late model starts on the side the owner has already turned to', async t => {
  const canvas = viewerCanvas(t);
  const sides = [];
  const model = await (await asset('beta')).blob();
  let back = false;
  const pending = mountBadge(canvas, model, { reducedMotion:true, isBack:() => back, onSide:side => sides.push(side) });
  back = true;
  const viewer = await pending;
  assert.deepEqual(sides, [true]);
  viewer.flip();
  assert.deepEqual(sides, [true, false]);
  viewer.destroy();
});

test('a tap flips once, a held press keeps the portrait, and a drag never flips on release', async t => {
  t.mock.method(globalThis, 'fetch', asset);
  const canvas = viewerCanvas(t);
  const timeline = [], signal = new AbortController();
  const model = await (await asset('beta')).blob();
  const viewer = await mountBadge(canvas, model, {
    reducedMotion:true, signal:signal.signal,
    onMotion:() => timeline.push('3d'), onRest:back => timeline.push(back ? 'back' : 'front'),
  });
  const pose = revealPose(.4,'gold');
  viewer.present(pose.yaw,pose.pitch,pose.size,pose.sweep);
  viewer.present();
  bindBadgeInput(canvas,{ ...viewer,signal:signal.signal });
  const pointer = (name,x) => canvas.dispatchEvent(Object.assign(new Event('pointer'+name),
    { pointerId:1, button:0, clientX:x, clientY:100 }));
  const click = (detail = 1) => canvas.dispatchEvent(Object.assign(new Event('click'),{ detail }));
  pointer('down',20);
  pointer('move',24);
  assert.deepEqual(timeline,[]);
  pointer('up',24);
  click();
  assert.deepEqual(timeline,['3d','back']);
  pointer('down',20);
  pointer('move',64);
  pointer('move',20);
  pointer('up',20);
  click();
  assert.deepEqual(timeline,['3d','back','3d']);
  pointer('down',20);
  pointer('cancel',20);
  click();
  assert.equal(timeline.length,3);
  click(0);
  assert.deepEqual(timeline,['3d','back','3d','3d','front']);
  signal.abort();
  click();
  assert.equal(timeline.length,5);
});

test('drag prevention also works with still images and without a 3D viewer', () => {
  const surface = Object.assign(new EventTarget(),{setPointerCapture() {}});
  let flips = 0;
  bindBadgeInput(surface, { flip:() => flips++,startDrag:() => undefined });
  const send = (type,y) => surface.dispatchEvent(Object.assign(new Event(type),
    { pointerId:1,button:0,clientX:5,clientY:y,detail:1 }));
  send('pointerdown',8);
  send('pointerup',41);
  send('click',41);
  assert.equal(flips,0);
  send('pointerdown',8);
  send('pointerup',8);
  send('click',8);
  assert.equal(flips,1);
});

test('every grade has a localized reveal that settles on the same portrait as the collection', () => {
  const kinds = new Set(grades.map(kindFor));
  assert.equal(kinds.size,8);
  for (const locale of languages) {
    const t = words(locale);
    assert.ok(t.ceremonyHidden && t.ceremonyReplay && t.ceremonyLoading && t.ceremonyRank.includes('{grade}'));
    for (const grade of grades) assert.ok(t.grades[grade]);
  }
  for (const kind of kinds) {
    const start = revealPose(0,kind);
    assert.equal(start.title,0);
    assert.equal(start.presence,0);
    assert.equal(start.sealed,kind === 'secret');
    const final = revealPose(4.2,kind);
    assert.ok(final.settled && !final.sealed);
    assert.ok(Math.abs(final.yaw) + Math.abs(final.pitch) + Math.abs(final.y) < 1e-6);
    for (const key of ['size','title','caption','actions','presence']) assert.equal(final[key],1);
  }
  assert.equal(revealPose(.48,'secret').presence,0);
  assert.ok(revealPose(.48,'secret').sealed);
  assert.ok(revealPose(.95,'bronze').settled);
  assert.equal(revealPose(.95,'gold').settled,false);
  assert.ok(Math.abs(revealPose(.4,'gold').yaw) > Math.abs(revealPose(.4,'silver').yaw));
});
