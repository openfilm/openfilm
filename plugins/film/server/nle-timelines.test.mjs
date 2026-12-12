import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nestedFirst, nleShared, pageMotion, planNleTimeline, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { sequenceMarkers } from './nle-markers.mjs';
import { draftLibrary, jianyingDraft, jianyingTimelines } from './jianying.mjs';

/* An export of several of a project's timelines: planned together (nleShared), each its own sequence, a file they
   share made once, a timeline played as a clip of another a nested sequence (XML) or compound clip (FCPXML). */

const facts = { w: 1920, h: 1080, duration: 20, fps: 30, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const voiceFacts = { duration: 20, hasAudio: true, channels: 1, sampleRate: 48000 };
const shot = (id, at, end, more = {}) => ({ id, kind: 'video', src: '../../assets/shot.mp4', path: '/p/assets/shot.mp4', at, end, from: at, speed: 1, track: 0, hidden: false, facts, ...more });
const sound = (id, at, end, more = {}) => ({ id, src: '../../assets/shot.mp4', path: '/p/assets/shot.mp4', at, from: at, to: end, speed: 1, volume: 1, enabled: true,
  role: 'footage', track: 0, picture: id, facts, ...more });
const voice = (id, at, end, more = {}) => ({ id, src: 'assets/voice.wav', path: '/p/assets/voice.wav', at, from: 0, to: end - at, speed: 1, volume: 1, enabled: true,
  role: 'voice', track: 1, facts: voiceFacts, ...more });
const opts = (title, shared, key) => ({ title, fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/Project/media', footage: 'auto', shared, key });

test('timelines planned together share a source as one file, with ids unique across them', () => {
  const shared = nleShared();
  const wide = planNleTimeline({ stage: { w: 1920, h: 1080 }, duration: 6, pictures: [shot('a', 0, 3), shot('b', 3, 6)], sounds: [sound('a', 0, 3), sound('b', 3, 6)] },
    opts('16:9', shared, '.'));
  const tall = planNleTimeline({ stage: { w: 1080, h: 1920 }, duration: 4, pictures: [shot('a', 0, 4)], sounds: [sound('a', 0, 4), voice('v', 0, 4)] },
    opts('9:16', shared, 'timelines/tall'));
  const shotOf = (t) => t.files.filter((f) => f.path.endsWith('shot.mp4'));
  assert.equal(shotOf(wide).length, 1);
  assert.equal(shotOf(tall)[0], shotOf(wide)[0], 'the second timeline plays the first one\'s file');
  const files = new Set([...wide.files, ...tall.files]);
  assert.equal(new Set([...files].map((f) => f.id)).size, files.size, 'file ids unique in the export');
  assert.equal(new Set([...files].map((f) => f.path)).size, files.size, 'one media file a name');
  const clips = [wide, tall].flatMap((t) => [...t.video, ...t.audio].flatMap((track) => track.clips));
  assert.equal(new Set(clips.map((c) => c.id)).size, clips.length, 'clip ids unique in the export');
  assert.deepEqual([wide.key, tall.key], ['.', 'timelines/tall']);

  /* XML: one project, a sequence each, the shared file written whole once and referred to after */
  const xml = xmemlDocument([wide, tall], { name: 'Project' });
  assert.match(xml, /<project>\s*<name>Project<\/name>\s*<children>/);
  assert.equal(xml.match(/<sequence id="sequence-\d"[^/>]*>/g)?.length, 2);
  assert.equal(xml.match(/<pathurl>[^<]*shot\.mp4<\/pathurl>/g)?.length, 1);
  assert.equal(xml.match(/<pathurl>[^<]*voice\.wav<\/pathurl>/g)?.length, 1);
  const shotId = shotOf(wide)[0].id;
  assert.ok((xml.match(new RegExp(`<file id="${shotId}"/>`, 'g'))?.length ?? 0) >= 1, 'later uses refer to the file by id');

  /* FCPXML: one event, a project each, the shared asset once */
  const fcp = fcpxmlDocument([{ timeline: wide }, { timeline: tall }], { name: 'Project' });
  assert.match(fcp, /<event name="Project">/);
  assert.deepEqual([...fcp.matchAll(/<project name="([^"]+)">/g)].map((m) => m[1]), ['16:9', '9:16']);
  assert.equal(fcp.match(/<asset id="[^"]+" name="shot\.mp4"/g)?.length, 1);
  assert.equal(fcp.match(/<format id="sequence-format[^"]*" frameDuration/g)?.length, 2, 'a format for each frame size');
});

test('a timeline played as a clip of another is its sequence, its sound linked, never drawn', () => {
  const shared = nleShared();
  const intro = planNleTimeline({ stage: { w: 1920, h: 1080 }, duration: 4, pictures: [shot('s', 0, 4)], sounds: [sound('s', 0, 4)] },
    opts('Intro', shared, 'timelines/Intro'));
  const nested = { key: 'timelines/Intro', w: 1920, h: 1080, sound: true, heard: true, volume: 0.5 };
  const mainFilm = () => ({ stage: { w: 1920, h: 1080 }, duration: 6, pictures: [
    { id: 'intro', kind: 'page', src: 'timelines/Intro/film.html#t=1,4', path: '/p/timelines/Intro/film.html', at: 2, end: 5, from: 1, speed: 1, track: 0, hidden: false, facts: null, nested },
  ], sounds: [
    /* the sound the preview pulled out of it: its sequence's own once it is a clip of that */
    voice('intro/s', 2, 5, { within: 'intro', src: 'assets/shot.mp4', path: '/p/assets/shot.mp4', facts }),
    voice('narration', 0, 6),
  ] });
  const main = planNleTimeline(mainFilm(), opts('Main', shared, '.'));
  assert.ok(!main.files.some((f) => f.job.kind === 'render'), 'nothing drawn for the nested timeline');
  const [picture] = main.video.flatMap((t) => t.clips);
  assert.equal(picture.sequence, 'timelines/Intro');
  assert.equal(picture.fileId, '');
  assert.deepEqual([picture.start, picture.end, picture.in, picture.out], [60, 150, 30, 120]);
  assert.equal(picture.motion, undefined, 'the same frame size: placed as it is');
  const audio = main.audio.flatMap((t) => t.clips);
  const heard = audio.find((c) => c.sequence === 'timelines/Intro');
  assert.ok(heard);
  assert.equal(heard.linkGroup, picture.linkGroup);
  assert.equal(heard.gain, 0.5);
  assert.ok(!audio.some((c) => c.name === 'intro/s'), 'its pulled sound is not heard twice');
  assert.ok(audio.some((c) => c.name === 'narration'));
  assert.deepEqual(nestedFirst([main, intro]).map((t) => t.name), ['Intro', 'Main']);

  /* XML: the nested sequence written whole in the clip that first plays it (Resolve reads no other), referred to by id
     after; not a row of the project of its own */
  const xml = xmemlDocument([main, intro], { name: 'Project' });
  const ids = [...xml.matchAll(/<sequence id="(sequence-\d)"[^/>]*>\s*<name>([^<]+)<\/name>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(ids.map(([, name]) => name), ['Main', 'Intro']);
  assert.match(xml, /<children>\s*<sequence id="sequence-\d"[^>]*>\s*<name>Main<\/name>/);
  assert.match(xml, /<clipitem id="[^"]+">\s*<name>intro<\/name>(?:(?!<\/clipitem>)[\s\S])*<sequence id="sequence-\d"[^/>]*>\s*<name>Intro<\/name>/, 'Intro whole in the clip that plays it');
  assert.ok(xml.includes(`<sequence id="${ids[1][0]}"/>`), 'its sound clip names it after');
  assert.equal(xml.match(/<\/children>/g)?.length, 1);
  assert.doesNotMatch(xml, /film\.html/);

  /* the sound out (XML): what the preview pulls out of it is heard on Main, with no audio clip of its sequence (Resolve
     drops those), its picture linked to nothing */
  const out = planNleTimeline(mainFilm(), { ...opts('Main', nleShared(), '.'), nestedSound: 'out' });
  const outAudio = out.audio.flatMap((t) => t.clips);
  assert.ok(!outAudio.some((c) => c.sequence !== undefined));
  assert.ok(outAudio.some((c) => c.name === 'intro/s'), 'its sound heard on Main');
  assert.equal(out.video.flatMap((t) => t.clips)[0].sequence, 'timelines/Intro');
  assert.equal(out.video.flatMap((t) => t.clips)[0].linkGroup, undefined);
  assert.doesNotMatch(xmemlDocument([out, intro], { name: 'Project' }), /<sequence id="sequence-\d"\/>/, 'played once: written whole, never referred to');

  /* FCPXML: the nested timeline a compound clip in the resources, played by a ref-clip; only the one asked a project */
  const fcp = fcpxmlDocument([{ timeline: main }, { timeline: intro, project: false }], { name: 'Project' });
  assert.match(fcp, /<media id="media-1" name="Intro">\s*<sequence /);
  assert.match(fcp, /<ref-clip ref="media-1" name="intro" lane="0" offset="60\/30s" start="30\/30s" duration="90\/30s" enabled="1">\s*<adjust-conform type="none"\/>\s*<adjust-volume amount="-6.0206dB"\/>/);
  assert.deepEqual([...fcp.matchAll(/<project name="([^"]+)">/g)].map((m) => m[1]), ['Main']);
  assert.doesNotMatch(fcp, /film\.html/);
});

test('a nested timeline placed as Basic Motion can say is a sequence clip; turned, it is drawn', () => {
  const own = { w: 1920, h: 1080 };
  assert.deepEqual(pageMotion(own, own, undefined), { kind: 'none' });
  const half = pageMotion(own, own, { x: 960, y: 0, w: 960, h: 540, r: 0 });
  assert.equal(half.kind, 'motion');
  assert.equal(half.motion.scale, 50);
  assert.deepEqual(half.motion.center, { h: 0.25, v: -0.25 });
  assert.deepEqual(pageMotion(own, own, { x: 0, y: 0, w: 1920, h: 1080, r: 15 }), { kind: 'bake' });
  /* with no box of its own, a 16:9 timeline in a 9:16 one is at its own size, centred, as the preview draws it */
  assert.deepEqual(pageMotion(own, { w: 1080, h: 1920 }, undefined), { kind: 'none' });
  /* in a box: fitted inside it */
  const fitted = pageMotion(own, { w: 1080, h: 1920 }, { x: 0, y: 0, w: 1080, h: 1920, r: 0 });
  assert.equal(fitted.kind, 'motion');
  assert.equal(fitted.motion.scale, 56.25);

  const shared = nleShared();
  const nested = { key: 'timelines/Intro', w: 1920, h: 1080, sound: false };
  const turned = planNleTimeline({ stage: own, duration: 3, pictures: [
    { id: 'intro', kind: 'page', src: 'timelines/Intro/film.html', path: '/p/timelines/Intro/film.html', at: 0, end: 3, from: 0, speed: 1, track: 0, hidden: false, facts: null,
      box: { x: 0, y: 0, w: 1920, h: 1080, r: 15 }, nested },
  ], sounds: [] }, opts('Main', shared, '.'));
  assert.equal(turned.video[0].clips[0].sequence, undefined);
  assert.ok(turned.files.some((f) => f.job.kind === 'render' && f.job.clip === 'intro'));
});

test('a draft of several timelines: one media library, each timeline its own, listed with the first the main one', () => {
  const shared = nleShared();
  const wide = planNleTimeline({ stage: { w: 1920, h: 1080 }, duration: 3, pictures: [shot('a', 0, 3)], sounds: [sound('a', 0, 3)] },
    { ...opts('16:9', shared, '.'), editable: true, embeddedAudio: true, audioTracks: 'source', mediaDir: '/drafts/Project/media' });
  const tall = planNleTimeline({ stage: { w: 1080, h: 1920 }, duration: 3, pictures: [shot('a', 0, 3)], sounds: [sound('a', 0, 3), voice('v', 0, 3)] },
    { ...opts('9:16', shared, 'timelines/tall'), editable: true, embeddedAudio: true, audioTracks: 'source', mediaDir: '/drafts/Project/media' });
  const library = draftLibrary();
  const at = { app: 'jianying', name: 'Project', folder: '/drafts/Project', root: '/drafts', library, now: 1_800_000_000_000 };
  const first = jianyingDraft(wide, { ...at, id: 'WIDE' });
  const second = jianyingDraft(tall, { ...at, id: 'TALL' });
  assert.equal(first.info.id, 'WIDE');
  assert.equal(second.info.id, 'TALL');
  assert.deepEqual([second.info.canvas_config.width, second.info.canvas_config.height], [1080, 1920]);
  /* the library lists each file once, and both timelines' materials name the same entry for the shot */
  const paths = library.entries.map((e) => e.file_Path);
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(paths.length, 2);
  const shotEntry = (draft) => draft.info.materials.videos.find((v) => v.path.endsWith('shot.mp4')).local_material_id;
  assert.equal(shotEntry(first), shotEntry(second));
  assert.ok(library.entries.some((e) => e.id === shotEntry(first)));
  assert.equal(first.meta.draft_id, 'WIDE');
  assert.equal(first.meta.draft_materials.find((g) => g.type === 0).value, library.entries);

  const { project, layout } = jianyingTimelines([{ id: 'WIDE', name: '16:9' }, { id: 'TALL', name: '9:16' }], { now: 1_800_000_000_000 });
  assert.equal(project.id, 'WIDE');
  assert.equal(project.main_timeline_id, 'WIDE');
  assert.deepEqual(project.timelines.map((t) => [t.id, t.name, t.is_marked_delete]), [['WIDE', '16:9', false], ['TALL', '9:16', false]]);
  assert.equal(project.create_time, 1_800_000_000_000_000);
  assert.equal(layout.activeTimeline, 'WIDE');
  assert.deepEqual(layout.dockItems, [{ dockIndex: 0, ratio: 1, timelineIds: ['WIDE', 'TALL'], timelineNames: ['16:9', '9:16'] }]);
});

test('Editor XML encodes v4 sequence guides on their own clock without promoting clip markers', () => {
  const shared = nleShared();
  const plan = (name, key) => planNleTimeline({ stage: { w: 160, h: 90 }, duration: 1, pictures: [], sounds: [] }, opts(name, shared, key));
  const main = plan('Main', '.');
  const secondary = plan('Secondary', 'timelines/side');
  const guide = { id: 'guide', name: 'Blue & <cue>', color: 'blue', t: 0.1 };
  main.sequenceMarkers = sequenceMarkers([guide, { ...guide, name: 'source mark', clip: 'file' }], main);
  secondary.sequenceMarkers = sequenceMarkers([{ ...guide, name: '', color: 'red', t: 4 / 30 }], secondary);
  const xml = xmemlDocument([main, secondary]);
  const bodies = [...xml.matchAll(/<sequence id="[^"]+">([\s\S]*?)<\/sequence>/g)].map((m) => m[1]);
  assert.equal(bodies.length, 2);
  assert.match(bodies[0], /<marker><name>Blue &amp; &lt;cue&gt;<\/name><in>3<\/in><out>-1<\/out><\/marker>/);
  assert.match(bodies[1], /<marker><name>guide<\/name><in>4<\/in><out>-1<\/out><\/marker>/);
  assert.doesNotMatch(xml, /source mark/);
  assert.doesNotMatch(xmemlDocument(plan('Blank', 'empty')), /<marker>/);
});
