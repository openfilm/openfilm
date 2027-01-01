import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { placesIn, takePlacesOut, withoutPlaces, writtenOver } from './media-places.mjs';

/* a place made up, nowhere anyone lives, and what of it a file could still hold */
const PLACE = '+12.3456-140.6543+010.000/';
const TRACE = /12\.34|140\.65/;

const dir = mkdtempSync(join(tmpdir(), 'of-places-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { cwd: dir });
const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { cwd: dir, encoding: 'utf8' }));
const tags = (file) => { const said = probe(file); return [said.format.tags ?? {}, ...said.streams.map((s) => s.tags ?? {})].flatMap((t) => Object.entries(t)); };
/** each stream's own packets, as they are in the file */
const packets = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0', '-c', 'copy', '-f', 'streamhash', '-'], { cwd: dir, encoding: 'utf8' });

/** What every file is held to: the place gone, its size kept, the original as it was, its SHA-256 known beforehand. */
async function out(name) {
  const file = join(dir, name);
  const was = readFileSync(file);
  const places = await placesIn(file);
  assert.ok(places.length, `${name}: the place is found`);
  const sent = await withoutPlaces(file, join(dir, 'sent'));
  assert.notEqual(sent, file);
  assert.ok(readFileSync(file).equals(was), `${name}: the person's own is left as it was`);
  const now = readFileSync(sent);
  assert.equal(now.length, was.length);
  assert.deepEqual(await placesIn(sent), [], `${name}: nothing of it is left`);
  assert.doesNotMatch(now.toString('latin1'), TRACE);
  const hash = createHash('sha256');
  for await (const chunk of writtenOver(createReadStream(file, { highWaterMark: 777 }), places)) hash.update(chunk);
  assert.equal(hash.digest('hex'), sha(now), `${name}: its SHA-256 is known without the copy`);
  return { file, sent, was, now };
}

const clip = ['-f', 'lavfi', '-i', 'testsrc=s=160x120:d=0.4:r=10', '-f', 'lavfi', '-i', 'sine=d=0.4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];

test('a clip as a phone writes it: its place gone, everything else as it was', async () => {
  ffmpeg(...clip, '-movflags', 'use_metadata_tags', '-metadata', `com.apple.quicktime.location.ISO6709=${PLACE}`,
    '-metadata', 'com.apple.quicktime.location.accuracy.horizontal=35.0', '-metadata', 'com.apple.quicktime.make=Apple', '-metadata', 'com.apple.quicktime.model=Phone', 'plain.mov');
  ffmpeg('-display_rotation', '90', '-i', 'plain.mov', '-c', 'copy', '-movflags', 'use_metadata_tags', 'phone.mov');
  const { file, sent } = await out('phone.mov');
  assert.ok(tags(file).some(([name]) => /location/i.test(name)));
  assert.deepEqual(tags(sent), tags(file).filter(([name]) => !/location/i.test(name)));
  assert.equal(tags(sent).find(([name]) => name === 'com.apple.quicktime.make')?.[1], 'Apple');
  assert.equal(packets(sent), packets(file));
  const turned = (path) => probe(path).streams.find((s) => s.codec_type === 'video').side_data_list?.[0]?.rotation;
  assert.ok(turned(file));
  assert.equal(turned(sent), turned(file));
});

test('what a converter carries on into MOV, MP4, MKV and WebM', async () => {
  for (const name of ['other.mov', 'other.mp4', 'other.mkv']) ffmpeg(...clip, '-metadata', `location=${PLACE}`, '-metadata', 'title=Kept', name);
  ffmpeg('-i', 'other.mov', '-c:v', 'libvpx', '-an', 'other.webm');
  for (const name of ['other.mov', 'other.mp4', 'other.mkv', 'other.webm']) {
    const { file, sent } = await out(name);
    assert.ok(tags(file).some(([tag]) => /^location/i.test(tag)), name);
    assert.ok(!tags(sent).some(([tag]) => /^location/i.test(tag)), name);
    assert.equal(tags(sent).find(([tag]) => /^title$/i.test(tag))?.[1], 'Kept', name);
    assert.equal(packets(sent), packets(file), name);
  }
});

const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
const n32 = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };

test('the way an action camera or a drone keeps beside the picture', async () => {
  const track = (format, at, sizes, handler) => box('trak', box('mdia', box('hdlr', n32(0, 0), Buffer.from(handler)), box('minf', box('stbl',
    box('stsd', n32(0, 1), box(format, n32(0, 1))), box('stsz', n32(0, 0, sizes.length, ...sizes)), box('stsc', n32(0, 1, 1, sizes.length, 1)), box('stco', n32(0, 1, at))))));
  const seen = Buffer.from('the picture'), way = Buffer.from('GPS5 12.345 GPS5 140.654'), told = Buffer.from('GPS(140.6543,12.3456,16)'), said = Buffer.from('Meet me at the GPS shop');
  const start = 8 + 8 + 8;
  const at = [seen, way, told, said].map((_, i, all) => start + all.slice(0, i).reduce((n, b) => n + b.length, 0));
  writeFileSync(join(dir, 'camera.mp4'), Buffer.concat([box('ftyp', Buffer.from('mp42\0\0\0\0')), box('mdat', seen, way, told, said).subarray(0),
    box('moov', track('avc1', at[0], [seen.length], 'vide'), track('gpmd', at[1], [12, way.length - 12], 'meta'), track('text', at[2], [told.length], 'text'), track('text', at[3], [said.length], 'text'))]));
  const { now } = await out('camera.mp4');
  assert.ok(now.includes(seen));
  assert.ok(now.includes(said), 'words of the film itself stay');
  assert.ok(!now.includes('GPS5'));
  assert.equal(now.toString('latin1').split('trak').length - 1, 2);
});

/** EXIF: how the picture is turned, a place, and what camera took it. */
function exif(little, { place = true } = {}) {
  const buf = Buffer.alloc(200);
  const u16 = (v, at) => (little ? buf.writeUInt16LE(v, at) : buf.writeUInt16BE(v, at)), u32 = (v, at) => (little ? buf.writeUInt32LE(v, at) : buf.writeUInt32BE(v, at));
  buf.write(little ? 'II' : 'MM', 0, 'latin1'); u16(42, 2); u32(8, 4);
  const entry = (at, tag, type, count, value) => { u16(tag, at); u16(type, at + 2); u32(count, at + 4); if (type === 3) u16(value, at + 8); else u32(value, at + 8); };
  u16(3, 8);
  entry(10, 0x010f, 2, 8, 150); buf.write('Camera\0', 150, 'latin1');
  entry(22, 0x0112, 3, 1, 6);
  entry(34, 0x8825, 4, 1, 60);
  u16(place ? 3 : 1, 60);
  entry(62, 0, 1, 4, 0x02030000);
  if (place) {
    entry(74, 1, 2, 2, 0); buf.write('N\0', 82, 'latin1');
    entry(86, 2, 5, 3, 110); [12, 1, 20, 1, 44, 1].forEach((v, i) => u32(v, 110 + i * 4));
  }
  return buf;
}
const xmp = Buffer.from('<x:xmpmeta><rdf:Description exif:GPSLatitude="12,34.56N" drone-dji:GpsLongitude="-140.6543" tiff:Make="Camera"><exif:GPSLongitude>140,65.43W</exif:GPSLongitude></rdf:Description></x:xmpmeta>');
const segment = (...parts) => { const body = Buffer.concat(parts); const head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };

test('a photo: its place gone from EXIF and XMP, how it is turned kept', async () => {
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=160x120', '-frames:v', '1', 'plain.jpg');
  const plain = readFileSync(join(dir, 'plain.jpg'));
  for (const little of [true, false]) {
    const name = little ? 'little.jpg' : 'big.jpg';
    writeFileSync(join(dir, name), Buffer.concat([plain.subarray(0, 2), segment(Buffer.from('Exif\0\0'), exif(little)), segment(Buffer.from('http://ns.adobe.com/xap/1.0/\0'), xmp), plain.subarray(2)]));
    const { now, sent } = await out(name);
    const text = now.toString('latin1');
    assert.doesNotMatch(text, /gps/i);
    assert.match(text, /tiff:Make="Camera"/);
    const base = now.indexOf('Exif\0\0') + 6;
    const read = (at) => (little ? now.readUInt16LE(base + at) : now.readUInt16BE(base + at));
    assert.deepEqual([read(8), read(10), read(22), read(30), read(34)], [2, 0x010f, 0x0112, 6, 0]);
    assert.ok(now.subarray(base + 60, base + 134).every((b) => b === 0));
    assert.ok(now.subarray(-plain.length + 2).equals(plain.subarray(2)), 'the picture itself is as it was');
    assert.equal(probe(sent).streams[0].width, 160);
  }
});

test('a photo with the moment around it, a PNG and a HEIC', async () => {
  ffmpeg(...clip, '-metadata', `location=${PLACE}`, 'moment.mp4');
  writeFileSync(join(dir, 'moment.jpg'), Buffer.concat([readFileSync(join(dir, 'plain.jpg')), readFileSync(join(dir, 'moment.mp4'))]));
  await out('moment.jpg');

  ffmpeg('-i', 'plain.jpg', 'plain.png');
  const png = readFileSync(join(dir, 'plain.png'));
  const data = Buffer.concat([Buffer.from('eXIf'), exif(false)]);
  writeFileSync(join(dir, 'photo.png'), Buffer.concat([png.subarray(0, 33), n32(data.length - 4), data, n32(crc32(data)), png.subarray(33)]));
  const { now } = await out('photo.png');
  assert.equal(now.readUInt32BE(33 + 4 + data.length), crc32(now.subarray(37, 37 + data.length)), 'its checksum is of what it holds now');

  writeFileSync(join(dir, 'photo.heic'), Buffer.concat([box('ftyp', Buffer.from('heic\0\0\0\0')), box('meta', n32(0)), box('mdat', n32(6), Buffer.from('Exif\0\0'), exif(false), Buffer.from('the picture'))]));
  assert.ok((await out('photo.heic')).now.includes('the picture'));
});

test('what names no place goes as it is', async () => {
  ffmpeg(...clip, 'none.mp4');
  ffmpeg(...clip, 'none.mkv');
  const plain = readFileSync(join(dir, 'plain.jpg'));
  writeFileSync(join(dir, 'none.jpg'), Buffer.concat([plain.subarray(0, 2), segment(Buffer.from('Exif\0\0'), exif(true, { place: false })), plain.subarray(2)]));
  writeFileSync(join(dir, 'none.html'), '<p>GPS: 12.3456, 140.6543</p>');
  writeFileSync(join(dir, 'free.txt'), 'the free world');
  writeFileSync(join(dir, 'cut.mov'), readFileSync(join(dir, 'phone.mov')).subarray(0, 60));
  writeFileSync(join(dir, 'empty.mov'), '');
  for (const name of ['none.mp4', 'none.mkv', 'none.jpg', 'none.html', 'free.txt', 'cut.mov', 'empty.mov']) {
    const file = join(dir, name);
    assert.deepEqual(await placesIn(file), [], name);
    assert.equal(await withoutPlaces(file, join(dir, 'unused')), file, name);
  }
  assert.equal(existsSync(join(dir, 'unused')), false);
});

test('a copy as it is kept in a project: it keeps its dates, and may be one not to be written to', async () => {
  const file = join(dir, 'locked.mov');
  writeFileSync(file, readFileSync(join(dir, 'phone.mov')));
  utimesSync(file, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
  chmodSync(file, 0o444);
  assert.equal(await takePlacesOut(file), true);
  assert.equal(statSync(file).mtimeMs, 1_700_000_000_000);
  assert.equal(await takePlacesOut(file), false);
});
