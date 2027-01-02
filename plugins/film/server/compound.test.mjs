import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipSpan, filmHtml, playedAt, readFilmFile } from '../lib/film-doc.mjs';
import { curveAverage } from '../lib/speed-curve.mjs';
import { applyOps } from './ops.mjs';
import { compoundFolder, compoundOf, dissolvedOf, reverseTrimSource, srcInto, srcOutOf } from './compound.mjs';

const film = () => ({
  stage: { w: 1920, h: 1080 },
  tracks: [
    { clips: [{ id: 'title', src: 'title.html', at: 2, time: [0, 3], style: 'animation: title--scale 1s linear both' }] },
    { clips: [{ id: 'a', src: 'assets/a.mp4', at: 1, time: [0, 4] }, { id: 'b', src: 'assets/b.mp4', at: 6, time: [0, 2] }] },
    { clips: [{ id: 'hum', src: 'https://example.com/hum.mp3', time: [0, 9] }] },
  ],
  keyframes: { 'title--scale': '0% { scale: 1 } 100% { scale: 1.2 }', other: '0% { opacity: 0 }' },
});
const ends = { title: 5, a: 5, b: 8, hum: 9 };

test('a file named from a film in a folder, and back', () => {
  assert.equal(srcInto('assets/a.mp4', 'parts/intro'), '../../assets/a.mp4');
  assert.equal(srcOutOf('../../assets/a.mp4', 'parts/intro'), 'assets/a.mp4');
  assert.equal(srcOutOf('shot.png', 'parts/intro'), 'parts/intro/shot.png');
  assert.equal(srcInto('https://example.com/a.mp4', 'parts/intro'), 'https://example.com/a.mp4');
});

test('clips made one compound clip: their own film in its folder, one clip where they were', () => {
  const value = film();
  const made = compoundOf(value, ['title', 'a'], ends, 'parts/compound-1');
  assert.ok(made);
  assert.equal(made.at, 1);
  assert.equal(made.end, 5);
  /* its film: a track for each, times from the first one's start, files named from its folder, keyframes with them */
  assert.deepEqual(made.film.tracks, [
    { clips: [{ id: 'title', src: '../../title.html', at: 1, time: [0, 3], style: 'animation: title--scale 1s linear both' }] },
    { clips: [{ id: 'a', src: '../../assets/a.mp4', time: [0, 4] }] },
  ]);
  assert.deepEqual(made.film.keyframes, { 'title--scale': value.keyframes['title--scale'] });
  /* the film: them gone, their keyframes too, the clip on the first one's track */
  const after = applyOps(value, made.ops);
  assert.deepEqual(after.tracks.map((t) => t.clips.map((c) => c.id)), [['compound-1'], ['b'], ['hum']]);
  assert.deepEqual(after.tracks[0].clips[0], { id: 'compound-1', src: 'parts/compound-1/film.html', at: 1 });
  assert.deepEqual(Object.keys(after.keyframes), ['other']);
});

test('a clip in the way on that track: the compound clip goes on a new track above it', () => {
  const made = compoundOf(film(), ['a', 'hum'], ends, 'parts/compound-1');
  /* b (6–8) is on a's track, within the compound's 0–9 (the track hum leaves empty goes) */
  const after = applyOps(film(), made.ops);
  assert.deepEqual(after.tracks.map((t) => t.clips.map((c) => c.id)), [['title'], ['compound-1'], ['b']]);
});

test('a compound clip taken apart: its clips back where it plays them, cut to its part', () => {
  const value = film();
  const made = compoundOf(value, ['title', 'a'], ends, 'parts/compound-1');
  const held = applyOps(value, made.ops);
  /* untrimmed: everything back where it was, its keyframes too */
  const back = applyOps(structuredClone(held), dissolvedOf(held, 'compound-1', made.film, 'parts/compound-1'));
  assert.deepEqual(back.tracks.map((t) => t.clips.map((c) => [c.id, c.at ?? 0, c.time])), [
    [['title', 2, [0, 3]]], [['a', 1, [0, 4]]], [['b', 6, [0, 2]]], [['hum', 0, [0, 9]]],
  ]);
  assert.equal(back.tracks[0].clips[0].src, 'title.html');
  assert.equal(back.keyframes['title--scale'], film().keyframes['title--scale']);
  /* trimmed to 1.5–3.5 of it (from 1): a cut at both ends, title (1–4 of it) from its 0.5, a from its 1.5 */
  held.tracks[0].clips[0].time = [1.5, 3.5];
  const cut = applyOps(held, dissolvedOf(held, 'compound-1', made.film, 'parts/compound-1'));
  assert.deepEqual(cut.tracks.slice(0, 2).map((t) => t.clips.map((c) => [c.id, c.at ?? 0, c.time])), [
    [['title', 1, [0.5, 2.5]]], [['a', 1, [1.5, 3.5]]],
  ]);
});

test('hidden and muted tracks: their clips stay so in a compound clip, and out of it', () => {
  const clip = (id) => ({ id, src: `assets/${id}.mp4`, time: [0, 4] });
  const shown = (value) => value.tracks.map((t) => [t.clips.map((c) => c.id).join(), Boolean(t.hidden), Boolean(t.muted)]);
  const all = { a: 4, b: 4, c: 4 };
  const grouped = (tracks, ids) => {
    const value = { stage: { w: 1920, h: 1080 }, tracks };
    const made = compoundOf(value, ids, all, 'parts/compound-1');
    const held = applyOps(structuredClone(value), made.ops);
    const back = applyOps(structuredClone(held), dissolvedOf(held, 'compound-1', made.film, 'parts/compound-1'));
    return { part: shown(made.film), held: shown(held), back: shown(back) };
  };
  const a = { clips: [clip('a')] }, b = { clips: [clip('b')], muted: true }, c = { clips: [clip('c')], hidden: true };
  /* one heard, one muted, one hidden: each said by its own track in the compound clip's film */
  assert.deepEqual(grouped([a, b, c], ['a', 'b', 'c']), {
    part: [['a', false, false], ['b', false, true], ['c', true, false]],
    held: [['compound-1', false, false]],
    back: [['a', false, false], ['b', false, true], ['c', true, false]],
  });
  /* the first one's track muted: the compound clip is not put on it, or the other would go silent */
  assert.deepEqual(grouped([b, a], ['a', 'b']), {
    part: [['b', false, true], ['a', false, false]],
    held: [['compound-1', false, false]],
    back: [['b', false, true], ['a', false, false]],
  });
  /* all of them muted: it stays on the muted track, and that track unmuted is heard again */
  assert.deepEqual(grouped([b, { ...a, muted: true }], ['a', 'b']), {
    part: [['b', false, false], ['a', false, false]],
    held: [['compound-1', false, true]],
    back: [['b', false, true], ['a', false, true]],
  });
  /* A clip in the way opens another track with the same shared mute. */
  assert.deepEqual(grouped([{ clips: [clip('b'), { ...clip('c'), at: 3 }], muted: true }], ['b']), {
    part: [['b', false, false]],
    held: [['compound-1', false, true], ['c', false, true]],
    back: [['b', false, true], ['c', false, true]],
  });
});

test('a new compound track carries each shared flag independently and keeps its film measurable', () => {
  const clip = (id) => ({ id, src: id + '.mp4', time: [0, 4] });
  const flags = (t) => [!!t.hidden, !!t.muted];
  const read = (value) => readFilmFile(filmHtml(value)).value;
  for (const [common, other] of [['hidden', 'muted'], ['muted', 'hidden']]) {
    const value = { stage: { w: 1920, h: 1080 }, tracks: [
      { clips: [clip('a')], [common]: true, [other]: true },
      { clips: [clip('b')], [common]: true },
    ] };
    const folder = 'parts/group';
    const made = compoundOf(value, ['a', 'b'], { a: 4, b: 4 }, folder);
    const inner = read(made.film);
    const held = read(applyOps(structuredClone(value), made.ops));
    /* Only visible tracks contribute to the nested film's duration (timeline.mjs). */
    const length = Math.max(0.001, ...inner.tracks.filter((t) => !t.hidden)
      .flatMap((t) => t.clips.map((c) => (c.at ?? 0) + clipSpan(c, 4).length)));
    assert.equal(clipSpan(held.tracks[0].clips[0], length).length, 4);
    assert.deepEqual(flags(held.tracks[0]), flags({ [common]: true }));
    assert.deepEqual(inner.tracks.map(flags), [flags({ [other]: true }), flags({})]);
    const back = read(applyOps(structuredClone(held), dissolvedOf(held, 'group', inner, folder)));
    assert.deepEqual(back.tracks.map(flags), value.tracks.map(flags));
    const shown = applyOps(held, [{ op: 'track', track: 0, field: common, value: false }]);
    const unpacked = applyOps(shown, dissolvedOf(shown, 'group', inner, folder));
    assert.deepEqual(unpacked.tracks.map(flags), inner.tracks.map(flags));
  }
});

test('a compound clip at a speed taken apart: its clips play as it played them', () => {
  const inner = { stage: { w: 1920, h: 1080 }, tracks: [
    { clips: [{ id: 'title', src: '../../title.html', at: 1, time: [0, 3], style: 'animation: title--scale 1s linear .5s both' }] },
    { clips: [{ id: 'a', src: '../../assets/a.mp4', time: [0, 4], speed: 1.5, overrides: [{ fade: [0.5, 0], volume: [[1, 1], [2, 0.5]] }] }] },
    { clips: [{ id: 'shot', src: '../../shot.png', at: 2, time: [0, 2] }] },
  ] };
  /* at 2× from 10: its 4 s in 2 */
  const held = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'compound-1', src: 'parts/compound-1/film.html', at: 10, speed: 2 }] }] };
  const back = applyOps(structuredClone(held), dissolvedOf(held, 'compound-1', inner, 'parts/compound-1'));
  const [title, a, shot] = back.tracks.map((t) => t.clips[0]);
  assert.deepEqual([title.at, title.time, title.speed, title.style], [10.5, [0, 3], 2, 'animation: title--scale 0.5s linear 0.25s both']);
  /* its fades in this film's seconds; its volume line on its file's */
  assert.deepEqual([a.at ?? 0, a.time, a.speed, a.overrides], [10, [0, 4], 3, [{ fade: [0.25, 0], volume: [[1, 1], [2, 0.5]] }]]);
  assert.deepEqual([shot.at, shot.time, shot.speed], [11, [0, 1], undefined], 'a still: half as long');
  /* a clip at 1× after it: no speed written */
  held.tracks[0].clips[0].speed = 1 / 1.5;
  const slow = applyOps(structuredClone(held), dissolvedOf(held, 'compound-1', inner, 'parts/compound-1'));
  assert.equal(slow.tracks[1].clips[0].speed, undefined);
  /* one that would be faster than a clip can be: said, nothing changed */
  held.tracks[0].clips[0].speed = 80;
  assert.throws(() => dissolvedOf(held, 'compound-1', inner, 'parts/compound-1'), /"a" would play at 120×, and a clip plays at 0.1× to 100×/);
});

test('a trimmed compound clip taken apart: its reversed video keeps the part that played', () => {
  /* plays its file's 12 s back to 2 s, at 2×, from 1 to 6 of the compound */
  const inner = { stage: { w: 1920, h: 1080 }, tracks: [
    { clips: [{ id: 'a', src: '../../assets/a.mp4', at: 1, time: [2, 12], speed: 2, reverse: true }] },
  ] };
  const partOf = (time) => {
    const held = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'compound-1', src: 'parts/compound-1/film.html', at: 10, ...(time ? { time } : {}) }] }] };
    const [clip] = applyOps(structuredClone(held), dissolvedOf(held, 'compound-1', inner, 'parts/compound-1')).tracks[0].clips;
    assert.equal(clip.reverse, true);
    return [clip.at ?? 0, clip.time];
  };
  assert.deepEqual(partOf(), [11, [2, 12]], 'whole');
  assert.deepEqual(partOf([2, 9]), [10, [2, 10]], 'its start cut');
  assert.deepEqual(partOf([0, 4]), [11, [6, 12]], 'its end cut');
  assert.deepEqual(partOf([2, 4]), [10, [6, 10]], 'both cut');
});

test('a reversed video counts back from the file end, even inside a sped-up compound', () => {
  const folder = 'parts/group';
  const video = { id: 'video', src: '../../assets/a.mp4', speed: 2, reverse: true };
  const durations = new Map([['assets/a.mp4', 12]]);
  const dissolve = (clip, time, lengths) => {
    const outer = { id: 'group', src: 'parts/group/film.html', at: 5, speed: 1.5, time };
    const held = { tracks: [{ clips: [outer] }] };
    const inner = { tracks: [{ clips: [clip] }] };
    return dissolvedOf(held, outer.id, inner, folder, lengths).find(op => op.op === 'insert');
  };
  for (const clip of [video, { ...video, time: [2] }, { ...video, time: [2, 12] }]) {
    const kept = dissolve(clip, [1, 3], durations);
    assert.deepEqual([kept.at, kept.clip.time, kept.clip.speed, kept.clip.reverse], [5, [6, 10], 3, true]);
  }
  assert.deepEqual(dissolve(video, [0, 3], durations).clip.time, [6], 'a tail cut keeps the implicit out point');
  assert.deepEqual(dissolve({ ...video, time: [2] }, [1], durations).clip.time, [2, 10]);
  assert.equal(dissolve(video, [6, 7], durations), undefined, 'the video ended before the cut');
  assert.equal(dissolve(video, [0, 7], durations).clip.time, undefined, 'the whole file stays open-ended');
  assert.deepEqual(dissolve({ ...video, time: [2.0001, 12] }, [1]).clip.time, [2.0001, 10]);
  assert.deepEqual(dissolve({ ...video, reverse: undefined, time: [2] }, [1, 3]).clip.time, [4, 8]);
  assert.throws(() => dissolve(video, [1, 3]), /duration/);
  assert.equal(video.time, undefined);
});

test('only reverse cuts that need a file length request it', () => {
  const folder = 'parts/group';
  const video = { id: 'video', src: '../../assets/a.mp4', reverse: true };
  const outer = { id: 'group', src: 'parts/group/film.html', time: [1, 3] };
  assert.equal(reverseTrimSource(outer, video, folder), 'assets/a.mp4');
  assert.equal(reverseTrimSource(outer, { ...video, at: 3 }, folder), null);
  assert.equal(reverseTrimSource(outer, { ...video, time: [2, 12] }, folder), null);
  assert.equal(reverseTrimSource(outer, { ...video, reverse: undefined }, folder), null);
  assert.equal(reverseTrimSource({ ...outer, time: [1] }, { ...video, at: 2 }, folder), null);
});

test('a clip of its film whose name is taken here gets another, its keyframes renamed with it', () => {
  const value = film();
  const made = compoundOf(value, ['title'], ends, 'parts/compound-1');
  const held = applyOps(value, made.ops);
  held.tracks[1].clips.push({ id: 'title', src: 'title.html', at: 9, time: [0, 1] });
  const back = applyOps(held, dissolvedOf(held, 'compound-1', made.film, 'parts/compound-1'));
  const again = back.tracks[0].clips[0];
  assert.equal(again.id, 'title-2');
  assert.equal(again.style, 'animation: title-2--scale 1s linear both');
  assert.ok(back.keyframes['title-2--scale']);
});

test('breaking apart two copies keeps each picture linked only to its own sound', () => {
  const folder = 'parts/group';
  const value = { stage: { w: 1920, h: 1080 }, tracks: [
    { clips: [{ id: 'v', src: 'assets/v.mp4', time: [0, 4], volume: 0, attrs: { 'data-link': 'v' } }] },
    { clips: [{ id: 'a', src: 'assets/v.mp4', time: [0, 4], sound: true, attrs: { 'data-link': 'v' } }] },
  ] };
  const made = compoundOf(value, ['v', 'a'], { v: 4, a: 4 }, folder);
  let held = applyOps(value, [...made.ops, { op: 'insert', from: 'group', at: 6, track: 0 }]);
  for (const { id } of held.tracks[0].clips.slice()) {
    held = applyOps(held, dissolvedOf(held, id, made.film, folder));
  }
  const clips = readFilmFile(filmHtml(held)).value.tracks.flatMap(t => t.clips);
  const linksAt = at => clips.filter(c => (c.at ?? 0) === at).map(c => c.attrs?.['data-link']);
  assert.deepEqual(linksAt(0), ['v', 'v']);
  assert.deepEqual(linksAt(6), ['v-2', 'v-2']);
});

test('a picture put in a compound clip alone rejoins its linked sound when taken back out', () => {
  const value = { tracks: [
    { clips: [{ id: 'v', src: 'v.mp4', attrs: { 'data-link': 'pair' } }] },
    { clips: [{ id: 'a', src: 'v.mp4', sound: true, attrs: { 'data-link': 'pair' } }] },
  ] };
  const made = compoundOf(value, ['v'], { v: 4, a: 4 }, 'parts/group');
  const held = applyOps(value, made.ops);
  const back = applyOps(held, dissolvedOf(held, 'group', made.film, 'parts/group'));
  assert.deepEqual(back.tracks.map(t => t.clips[0].attrs['data-link']), ['pair', 'pair']);
});

test('a new link leaves numbered links in both films alone', () => {
  const linked = (id, link) => ({ id, src: id + '.mp4', attrs: { 'data-link': link } });
  const value = { tracks: [{ clips: [
    { id: 'group', src: 'parts/group/film.html' }, linked('a', 'pair'), linked('two', 'pair-2'),
  ] }] };
  const inner = { tracks: [{ clips: [linked('a', 'pair'), linked('b', 'pair-3')] }] };
  const ops = dissolvedOf(value, 'group', inner, 'parts/group');
  assert.deepEqual(ops.filter(op => op.op === 'insert').map(op => op.clip.attrs['data-link']), ['pair-4', 'pair-3']);
  assert.equal(inner.tracks[0].clips[0].attrs['data-link'], 'pair');
});

test('keyframes the clips of its film share get another name when the film has others by theirs', () => {
  const rise = '0% { translate: 0 80px }', grow = '0% { scale: .5 }';
  const style = 'opacity: .9; animation: rise 1s ease-out both, title--scale 2s linear both';
  const inner = {
    stage: { w: 1920, h: 1080 },
    tracks: [
      { clips: [{ id: 'title', src: '../../title.html', at: 0, time: [0, 3], style }] },
      { clips: [{ id: 'note', src: '../../note.html', at: 0, time: [0, 3], style: 'animation: rise 2s both' }] },
    ],
    keyframes: { rise, 'title--scale': '0% { scale: 1 }' },
  };
  const outer = (keyframes) => ({
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [
      { id: 'group', src: 'parts/group/film.html', at: 0 },
      { id: 'own', src: 'own.html', at: 5, time: [0, 2], style: 'animation: rise 1s both' },
    ] }],
    keyframes,
  });
  const apart = (value) => {
    const back = applyOps(structuredClone(value), dissolvedOf(value, 'group', inner, 'parts/group'));
    const styles = Object.fromEntries(back.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip.style])));
    return { styles, keyframes: back.keyframes };
  };

  const other = apart(outer({ rise: grow, 'rise-2': '0% { opacity: 0 }' }));
  assert.equal(other.keyframes.rise, grow, 'the film keeps its own');
  assert.equal(other.keyframes['rise-3'], rise);
  assert.equal(other.styles.own, 'animation: rise 1s both');
  assert.equal(other.styles.title, 'opacity: .9; animation: rise-3 1s ease-out both, title--scale 2s linear both');
  assert.equal(other.styles.note, 'animation: rise-3 2s both');

  /* the same ones, as in a film the clip was made in: no copy */
  const same = apart(outer({ rise }));
  assert.deepEqual(Object.keys(same.keyframes).sort(), ['rise', 'title--scale']);
  assert.equal(same.styles.note, 'animation: rise 2s both');
});

function apartWithRise(style, extra = {}) {
  const stage = { w: 1920, h: 1080 };
  const inner = {
    stage, tracks: [{ clips: [{ id: 'title', src: '../../title.html', at: 0, time: [0, 3], style }] }],
    keyframes: { rise: '0% { scale: 0 }', ...extra },
  };
  const outer = {
    stage, tracks: [{ clips: [
      { id: 'group', src: 'parts/group/film.html', at: 0 },
      { id: 'title', src: 'title.html', at: 5, time: [0, 2], style: 'animation: rise 1s both' },
    ] }],
    keyframes: { rise: '0% { opacity: 0 }' },
  };
  return applyOps(outer, dissolvedOf(outer, 'group', inner, 'parts/group'));
}

test('renaming a shared animation leaves a numbered animation of the same film alone', () => {
  const back = apartWithRise('animation: rise 1s both, rise-2 2s both', { 'rise-2': '0% { rotate: 60deg }' });
  assert.equal(back.tracks[0].clips[0].style, 'animation: rise-3 1s both, rise-2 2s both');
  assert.equal(back.keyframes['rise-3'], '0% { scale: 0 }');
  assert.equal(back.keyframes['rise-2'], '0% { rotate: 60deg }');
  assert.equal(back.keyframes.rise, '0% { opacity: 0 }');
});

test('renaming animations preserves later CSS overrides and unrelated text', () => {
  const back = apartWithRise('animation: rise 1s steps(3, end), title--scale 2s both; animation-duration: 4s; color: var(--title--ink)', {
    'title--scale': '0% { scale: .5 }',
  });
  const clip = back.tracks[0].clips[0];
  assert.equal(clip.style, 'animation: rise-2 1s steps(3, end), title-2--scale 2s both; animation-duration: 4s; color: var(--title--ink)');
  assert.equal(back.keyframes['title-2--scale'], '0% { scale: .5 }');
});

test('a compound clip\'s folder is read from its source at once, however it is made', () => {
  const started = performance.now();
  assert.equal(compoundFolder(`${'#'.repeat(100_000)}\nx`), null);
  assert.ok(performance.now() - started < 2000, `read in ${Math.round(performance.now() - started)} ms`);
  assert.equal(compoundFolder('parts/intro/film.html#t=2'), 'parts/intro');
  assert.equal(compoundFolder('parts/intro/film.html'), 'parts/intro');
  assert.equal(compoundFolder('assets/intro.html'), null);
});

test('a clip whose speed changes, out of a compound clip that plays a part of it, plays what it played there', () => {
  const speedCurve = [[1, 1], [3, 5], [4, 0.5], [7, 2]];
  const speed = curveAverage(speedCurve, 1, 7);
  for (const reverse of [false, true]) for (const k of [1, 2]) for (const open of [false, true]) {
    const inner = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'a', src: '../../assets/a.mp4', at: 1, time: open ? [1] : [1, 7], speed, speedCurve, ...(reverse ? { reverse: true } : {}) }] }] };
    const outer = { id: 'compound-1', src: 'parts/compound-1/film.html', at: 10, time: [1.5, 2.5], ...(k === 1 ? {} : { speed: k }) };
    const held = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [outer] }] };
    assert.equal(reverseTrimSource(outer, inner.tracks[0].clips[0], 'parts/compound-1'), open ? 'assets/a.mp4' : null);
    const [clip] = applyOps(structuredClone(held), dissolvedOf(held, 'compound-1', inner, 'parts/compound-1', new Map([['assets/a.mp4', 7]]))).tracks[0].clips;
    assert.deepEqual([clip.at, clip.speedCurve], [10, speedCurve]);
    const was = clipSpan({ ...inner.tracks[0].clips[0], time: [1, 7] }, 7), now = clipSpan(clip, 7);
    assert.ok(Math.abs(now.length - 1 / k) < 2e-3, `${now.length}`);
    for (const at of [0.05, 0.4, 0.95]) assert.ok(Math.abs(playedAt(now, at / k, reverse) - playedAt(was, 0.5 + at, reverse)) < 8e-3, `${reverse} ${k} ${at}`);
  }
});
