import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basename, dirname, join, sep } from 'node:path';
import { nleRate, planNleTimeline } from './nle.mjs';
import { otioDocument } from './otio.mjs';

const facts = { w: 320, h: 180, duration: 12, fps: 30, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const picture = { id: 'shot', kind: 'video', src: 'shot.mp4', path: '/p/shot.mp4', at: 1, end: 4, from: 2, speed: 1, track: 0, hidden: false, facts };
const sound = { id: 'voice', src: 'voice.wav', path: '/p/voice.wav', at: 0, from: 0, to: 2, speed: 1, volume: 0.5, enabled: true, role: 'voice', facts };
const plan = (options = {}, pictures = [picture], sounds = [sound]) => planNleTimeline({ stage: { w: 320, h: 180 }, duration: 4, pictures, sounds },
  { title: 'OpenFilm', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/media', ...options });

/** Every media reference of a document, in order. @param {any} doc */
const references = (doc) => walk(doc).filter((n) => n?.OTIO_SCHEMA === 'ExternalReference.1');

/** Every object of the document, depth first. @param {any} node */
const walk = (node) => [node].concat(Array.isArray(node) ? node.flatMap(walk)
  : typeof node === 'object' && node ? Object.values(node).flatMap(walk) : []);

test('the document is an OTIO Timeline carrying the stage and fps in metadata', () => {
  const doc = otioDocument(plan());
  assert.equal(doc.OTIO_SCHEMA, 'Timeline.1');
  assert.equal(doc.name, 'OpenFilm');
  assert.deepEqual(doc.global_start_time, { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: 30 });
  assert.equal(doc.source_range, null);
  assert.deepEqual(doc.metadata.openfilm, { stage: { w: 320, h: 180 }, fps: 30 });
  assert.equal(doc.tracks.OTIO_SCHEMA, 'Stack.1');
  /* written indented: the caller stringifies it for a person to read */
  assert.match(JSON.stringify(otioDocument(plan()), null, 2), /\n {2}"OTIO_SCHEMA"/);
});

test('the Stack gives the sequence its edit rate while source trims retain the footage clock', () => {
  for (const fps of [23.976, 25, 29.97, 60]) {
    const timeline = plan({ fps, footage: 'source' }, [{ ...picture, at: 0, end: 4 }], []);
    const { tracks } = otioDocument(timeline);
    const range = tracks.source_range;
    assert.deepEqual([range.start_time.value, range.duration.value], [0, timeline.durationFrames]);
    assert.equal(range.start_time.rate, timeline.rate.fps);
    assert.equal(range.duration.rate, timeline.rate.fps);
    const clip = tracks.children[0].children[0];
    assert.equal(clip.source_range.start_time.rate, 30);
    assert.equal(clip.source_range.duration.rate, 30);
    assert.equal(clip.source_range.start_time.value, 60);
  }
});

test('video tracks come before audio, in the plan’s order, by name; a hidden track is switched off', () => {
  const timeline = plan({}, [{ ...picture, id: 'top', track: 1 }, picture], []);
  const doc = otioDocument(timeline);
  assert.deepEqual(doc.tracks.children.map((t) => [t.OTIO_SCHEMA, t.name, t.kind]), [
    ['Track.1', 'Track 2', 'Video'], ['Track.1', 'Track 1', 'Video'],
  ]);
  const hidden = otioDocument(plan({}, [{ ...picture, hidden: true }]));
  assert.equal(hidden.tracks.children[0].enabled, false);
  assert.equal(hidden.tracks.children[0].metadata.openfilm.enabled, false, 'OTIO Track.1 has no enabled field of its own to all readers');
});

test('gaps fill before and between clips, never after the last; back-to-back clips share their cut', () => {
  const timeline = plan({}, [picture, { ...picture, id: 'again', at: 4, end: 6, from: 0 }], []);
  const track = otioDocument(timeline).tracks.children[0];
  assert.deepEqual(track.children.map((c) => [c.OTIO_SCHEMA, c.name]), [['Gap.1', 'Gap'], ['Clip.2', 'shot'], ['Clip.2', 'again']]);
  assert.equal(track.children[0].source_range.duration.value, 30, 'one second of gap at the start');
  /* the two clips meet at frame 120: one ends there, the next starts there — no hole between them */
  const [first, second] = track.children.slice(1);
  assert.equal(first.source_range.duration.value + track.children[0].source_range.duration.value, 120, 'the gap and the first clip end where the second begins');
  assert.equal(second.source_range.start_time.value, 0);
});

test('source ranges are file frames at the exact NTSC rate', () => {
  const timeline = plan({ fps: 29.97 });
  const doc = otioDocument(timeline);
  const clip = doc.tracks.children[0].children.find((c) => c.OTIO_SCHEMA === 'Clip.2');
  assert.equal(clip.source_range.start_time.rate, (30 * 1000) / 1001);
  assert.equal(clip.source_range.start_time.value, Math.round(2 * timeline.rate.fps), 'the clip starts two seconds into its file');
  assert.equal(clip.source_range.duration.value, Math.round(3 * timeline.rate.fps), 'three seconds of the film play');
  const file = timeline.files[0];
  const reference = clip.media_references.MAIN;
  assert.equal(reference.available_range.duration.value, Math.round(file.durationFrames / timeline.rate.fps * timeline.rate.fps));
});

test('every clip carries its own media reference: link and copy alike, one source used twice', () => {
  for (const media of ['link', 'copy']) {
    const timeline = plan({ media }, [picture, { ...picture, id: 'again', at: 4, end: 6 }], []);
    const doc = otioDocument(timeline);
    const clips = walk(doc).filter((n) => n?.OTIO_SCHEMA === 'Clip.2');
    assert.equal(clips.length, 2);
    for (const clip of clips) {
      assert.equal(clip.active_media_reference_key, 'MAIN');
      assert.equal(clip.media_references.MAIN.OTIO_SCHEMA, 'ExternalReference.1');
      /* one object per clip: never the same object twice, so no instancing bookkeeping */
      assert.notEqual(clip.media_references.MAIN, clips.find((c) => c !== clip)?.media_references.MAIN);
    }
    const urls = clips.map((c) => c.media_references.MAIN.target_url);
    assert.deepEqual(new Set(urls).size, 1, 'one file, two references to it');
    if (media === 'link') assert.equal(urls[0], timeline.files[0].path);
  }
});

test('a media path is a plain path, never a URL: Kdenlive hands target_url to QUrl::fromLocalFile', () => {
  /* a `file://` URL stays one literal file name there and is joined with the .otio's folder — the reported
     "Cannot open file <export folder>/file:///…". A path with spaces and a `·`, as an export folder has, must be
     exactly that path: no scheme, no percent-encoding. */
  const folder = join('/exports', 'Tiny · Kdenlive', 'media');
  const timeline = plan({ mediaDir: folder }, [{ ...picture, src: 'Shot One.mp4', path: join(folder, 'Shot One.mp4') }], []);
  for (const doc of [otioDocument(timeline), otioDocument(timeline, { mediaBase: dirname(folder) })]) {
    const [reference] = references(doc);
    assert.ok(!reference.target_url.startsWith('file:'), reference.target_url);
    assert.equal(reference.target_url, decodeURIComponent(reference.target_url), 'nothing percent-encoded to undo');
    assert.ok(!reference.target_url.includes('%'));
  }
});

test('a rendered page inside the export folder is named from it too: a baked file is media like any other', () => {
  /* an effect (or a title page) is drawn into the export's own media folder, so its name beside the .otio is what an
     importer resolves there; only a linked plate outside the export keeps its own absolute path */
  const out = '/exports/Tiny · OpenTimelineIO';
  for (const footage of ['auto', 'render']) {
    const timeline = plan({ mediaDir: join(out, 'media'), footage }, [{ ...picture, styled: true }], []);
    const rendered = timeline.files.find((f) => f.job.kind === 'render');
    assert.ok(rendered && rendered.path.startsWith(join(out, 'media') + sep), `${footage}: ${rendered?.path}`);
    const [reference] = references(otioDocument(timeline, { mediaBase: out }));
    assert.equal(reference.target_url, join('media', basename(rendered.path)), `${footage}: resolved beside the .otio`);
  }
});

test('media the export wrote into its own folder is named beside the .otio; a linked original keeps its path', () => {
  const out = '/exports/Tiny · OpenTimelineIO';
  const timeline = plan({ mediaDir: join(out, 'media') }, [{ ...picture, src: 'Shot One.mp4' }], []);
  const doc = otioDocument(timeline, { mediaBase: out });
  assert.equal(references(doc)[0].target_url, join('media', 'Shot One.mp4'), 'relative: the folder can move as a whole');
  /* a linked original outside the export lives where it is: an absolute path is the honest one */
  const linked = plan({ media: 'link' });
  assert.equal(references(otioDocument(linked, { mediaBase: out }))[0].target_url, picture.path);
});

test('a Windows path stays a native path, relative under a Windows mediaBase', () => {
  /* on Windows the plan's media paths are Windows paths — join uses its separators, as nle.mjs says — and the writer
     hands them over whole: Qt reads `C:\…` as a local path exactly as it does `/…` */
  const windows = process.platform === 'win32' ? 'C:\\Users\\me\\Tiny · OpenTimelineIO' : '/exports/Tiny · OpenTimelineIO';
  const timeline = plan({ mediaDir: join(windows, 'media') });
  const url = references(otioDocument(timeline, { mediaBase: windows }))[0].target_url;
  assert.equal(url, join('media', 'shot.mp4'));
  const linked = plan({ media: 'link' }, [{ ...picture, src: 'Camera Original.mp4', path: process.platform === 'win32'
    ? 'C:\\Users\\me\\elsewhere\\Camera Original.mp4' : '/elsewhere/Camera Original.mp4' }]);
  assert.equal(references(otioDocument(linked, { mediaBase: windows }))[0].target_url,
    process.platform === 'win32' ? 'C:\\Users\\me\\elsewhere\\Camera Original.mp4' : '/elsewhere/Camera Original.mp4',
    'a linked original outside the export keeps its own path');
});

test('a 2× clip lasts its time on the timeline, with a LinearTimeWarp: the clip after it starts where it ends', () => {
  /* footage kept as it is (the export's default, `footage: 'auto'`) keeps a clip's speed. OTIO places a clip by its
     source_range.duration (trimmed_range_in_parent, which time effects leave alone), and so does Kdenlive's importer:
     a 2× clip of three seconds on the film that plays six of its file is three seconds long here, from two seconds into
     the file, and the next clip is three seconds after its start, as on the film */
  const fast = { ...picture, speed: 2 };
  const after = { ...picture, id: 'after', at: 4, end: 5, from: 0 };
  const track = otioDocument(plan({ footage: 'auto' }, [fast, after], [])).tracks.children[0];
  assert.deepEqual(track.children.map((c) => c.name), ['Gap', 'shot', 'after']);
  const [gap, clip, next] = track.children;
  assert.deepEqual([clip.source_range.start_time.value, clip.source_range.duration.value], [60, 90]);
  assert.equal(clip.effects[0].time_scalar, 2);
  /* where each child begins on the track: the sum of the durations before it, in seconds */
  const seconds = (/** @type {any} */ r) => r.duration.value / r.duration.rate;
  assert.equal(seconds(gap.source_range) + seconds(clip.source_range), 4, 'the clip after it starts at four seconds, as on the film');
  assert.deepEqual([next.source_range.start_time.value, next.source_range.duration.value, next.effects.length], [0, 30, 0]);
});

test('a 2× clip gets a LinearTimeWarp and its speed in metadata', () => {
  const timeline = plan({ editable: true }, [{ ...picture, speed: 2 }], []);
  const clip = walk(otioDocument(timeline)).find((n) => n?.OTIO_SCHEMA === 'Clip.2');
  assert.deepEqual(clip.effects, [{ OTIO_SCHEMA: 'LinearTimeWarp.1', name: 'OpenFilm speed', effect_name: 'LinearTimeWarp', metadata: {}, enabled: true, time_scalar: 2 }]);
  assert.equal(clip.metadata.openfilm.speed, 2);
});

test('everything OTIO has no field for travels in metadata.openfilm', () => {
  const timeline = plan({}, [{ ...picture, box: { x: 10, y: 10, w: 160, h: 90 } }], [{ ...sound, levels: [[0, 1], [1, 0.5]] }]);
  const clips = walk(otioDocument(timeline)).filter((n) => n?.OTIO_SCHEMA === 'Clip.2');
  const video = clips.find((c) => c.name === 'shot').metadata.openfilm;
  assert.ok(video.motion, 'the picture’s place: scale and centre');
  assert.equal(typeof video.motion.scale, 'number');
  assert.deepEqual(Object.keys(video.motion.center), ['h', 'v']);
  const audio = clips.find((c) => c.name === 'voice').metadata.openfilm;
  assert.equal(audio.gain, 0.5);
  assert.ok(Array.isArray(audio.levels) && audio.levels.length >= 2, 'its volume keyframes');
});

test('a sound’s role and source row travel in metadata.openfilm where OTIO has no field for them', () => {
  /* the sound's role names its track (NleTrack.role); the film's own rows, which Kdenlive exports keep, are source_row */
  const roles = plan({ audioTracks: 'roles' }, [], [{ ...sound, role: 'music' }]);
  assert.deepEqual(roles.audio.map((t) => t.name), ['Music'], 'the sound sits on its role’s track');
  const meta = walk(otioDocument(roles)).find((n) => n?.OTIO_SCHEMA === 'Clip.2').metadata.openfilm;
  assert.equal(meta.role, 'music');
  const rows = plan({ audioTracks: 'source' }, [], [{ ...sound, track: 0, sourceRow: 'row-1' }]);
  assert.equal(walk(otioDocument(rows)).find((n) => n?.OTIO_SCHEMA === 'Clip.2').metadata.openfilm.source_row, 'row-1');
});

test('a long cut keeps each marker and sound role on its clip without rescanning tracks for every cut', () => {
  const pictures = Array.from({ length: 120 }, (_, i) => ({ ...picture, id: `shot-${i}`, at: i, end: i + 1 }));
  const timeline = planNleTimeline({ stage: { w: 320, h: 180 }, duration: pictures.length,
    pictures, sounds: [sound, { ...sound, id: 'score', role: 'music' }],
  }, { title: 'Long cut', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out' });
  let clipListReads = 0;
  for (const track of [...timeline.video, ...timeline.audio]) {
    const clips = track.clips;
    Object.defineProperty(track, 'clips', { get() { clipListReads++; return clips; } });
  }
  const markers = [{ id: 'one', t: 2.1, clip: 'shot-119', color: 'red' },
    { id: 'early', t: 2.3, clip: 'shot-0', color: 'green' }, { id: 'two', t: 2.4, clip: 'shot-119', color: 'blue' }];
  const doc = otioDocument(timeline, { markers });
  const clips = doc.tracks.children.flatMap((t) => t.children).filter((c) => c.OTIO_SCHEMA === 'Clip.2');
  assert.deepEqual(clips.filter((c) => c.markers.length).map((c) => [c.name, c.markers.map((m) => m.name)]),
    [['shot-0', ['early']], ['shot-119', ['one', 'two']]]);
  assert.deepEqual(clips.filter((c) => c.metadata.openfilm.role).map((c) => [c.name, c.metadata.openfilm.role]).sort(),
    [['score', 'music'], ['voice', 'voice']]);
  assert.ok(clipListReads <= 8 * (timeline.video.length + timeline.audio.length), `read the tracks ${clipListReads} times`);
});

test('no Transition.1 anywhere: transitions would fight the handle trimming', () => {
  const doc = JSON.stringify(otioDocument(plan({ originals: true }, [{ ...picture, box: { r: 25 } }], [])));
  assert.ok(!doc.includes('Transition.1'));
});

test('markers: the film’s on the Stack and the Timeline, a clip’s on its Clip relative to source_range, a trimmed one on its Track', () => {
  const timeline = plan({ media: 'link' });
  const clip = timeline.video[0].clips[0];
  const doc = otioDocument(timeline, { markers: [
    { id: 'm1', t: 2, color: 'red', name: 'Loud' },
    { id: 'm2', t: 3, clip: 'shot', color: 'green' },
    { id: 'm3', t: 1, clip: 'shot', color: 'orange' },
    { id: 'm4', t: 2, clip: 'nope', color: 'blue' },
  ] });
  assert.deepEqual(doc.markers.map((m) => [m.name, m.colors, m.marked_range.start_time.value]), [['Loud', 'Red', 60]]);
  /* Kdenlive's importer reads the Stack's markers, other tools the Timeline's: both carry the film's own */
  assert.deepEqual(doc.tracks.markers, doc.markers);
  const clipObject = walk(doc).find((n) => n?.OTIO_SCHEMA === 'Clip.2' && n.name === 'shot');
  /* frame 90 of the file, three seconds in: two past source_range.start_time (frame 60), and its marker object says so */
  assert.deepEqual(clipObject.markers.map((m) => [m.name, m.marked_range.start_time.value]), [['m2', 30]]);
  const track = doc.tracks.children[0];
  /* one second of the file is before its used range: back on the track at its sequence frame, clamped at the start */
  assert.deepEqual(track.markers.map((m) => [m.name, m.colors, m.marked_range.start_time.value]), [['m3', 'Orange', 0]]);
  for (const marker of [...doc.markers, ...clipObject.markers, ...track.markers]) {
    assert.equal(marker.OTIO_SCHEMA, 'Marker.2');
    assert.ok(marker.metadata.openfilm.id, 'the OpenFilm marker id, so a round trip can find it');
    /* Kdenlive's guide text is the comment; OTIO tools show the name */
    assert.equal(marker.comment, marker.name);
    assert.equal(marker.color, marker.colors.toUpperCase());
  }
  /* m4 names no clip: dropped, and the export's notes say so. The film's own marker counts twice — Timeline and Stack */
  assert.equal(walk(doc).filter((n) => n?.OTIO_SCHEMA === 'Marker.2').length, 4);
});

test('a clip marker on source-backed media of another rate is written in that file’s frames', () => {
  const timeline = plan({ fps: 29.97, footage: 'source' }, [{ ...picture, facts: { ...facts, fps: 60 } }], []);
  const doc = otioDocument(timeline, { markers: [{ id: 'm', t: 4, clip: 'shot', color: 'blue' }] });
  const clipObject = walk(doc).find((n) => n?.OTIO_SCHEMA === 'Clip.2');
  assert.equal(clipObject.source_range.start_time.rate, 60);
  /* four film seconds are one hundred twenty frames on the plan's clock (at 29.97), inside the file's used range:
     converted to the 60 fps file's own — two hundred forty of them, one hundred twenty past source_range.start_time */
  const [marker] = clipObject.markers;
  assert.equal(clipObject.source_range.start_time.value, Math.round(2 * timeline.rate.fps / timeline.rate.fps * 60));
  assert.equal(marker.marked_range.start_time.value, Math.round(4 * timeline.rate.fps / timeline.rate.fps * 60) - clipObject.source_range.start_time.value);
  assert.equal(marker.marked_range.start_time.rate, 60);
});

test('the sound as clips or as stems: each sound on its source track where it is, or one mixed file of each kind from start to end', () => {
  const tracks = (/** @type {any} */ doc) => doc.tracks.children.filter((t) => t.kind === 'Audio').map((t) => [t.name, t.metadata.openfilm.role ?? null,
    t.children.filter((c) => c.OTIO_SCHEMA.startsWith('Clip')).map((c) => [c.name, basename(references(c)[0].target_url), c.source_range.duration.value])]);
  const bed = { ...sound, id: 'bed', src: 'music/bed.wav', path: '/p/bed.wav', to: 4, volume: 1, role: 'music', track: 1 };
  const sounds = [{ ...sound, track: 2 }, bed];
  assert.deepEqual(tracks(otioDocument(plan({ audioTracks: 'source' }, [picture], sounds))), [
    ['A1', null, [['bed', 'bed.wav', 120]]],
    ['A2', null, [['voice', 'voice.wav', 60]]],
  ]);
  assert.deepEqual(tracks(otioDocument(plan({ audioTracks: 'source', audio: 'stems', stems: ['voice', 'music'] }, [picture], sounds))), [
    ['Voice', 'voice', [['Voice stem', 'OpenFilm - voice.wav', 120]]],
    ['Music', 'music', [['Music stem', 'OpenFilm - music.wav', 120]]],
  ]);
});
