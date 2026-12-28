import { lstat } from 'node:fs/promises';
import { extname, join, parse, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sax from 'openfilm/project-xml';
import { localPath, readText, signedWindowsEditor, versions } from 'openfilm/project-tools';
import { exportTimeline } from './studio.mjs';

export const editorSpec = signedWindowsEditor({
  variable: 'PREMIERE_PRO_EDITOR', names: ['Adobe Premiere Pro.exe', 'Adobe Premiere.exe'],
  publishers: ['Adobe Inc.', 'Adobe Systems Incorporated'],
  async standardPaths(root, names) {
    const dirs = await versions(join(root, 'Adobe'), 'Adobe Premiere');
    return dirs.flatMap(dir => names.map(name => join(dir, name)));
  },
});

const formatError = 'Choose a Final Cut Pro 7 XML (.xml) export from Premiere or OpenFilm. Native .prproj files and FCPXML use different formats.';
const children = (parent, tag) => parent?.children.filter(child => child.tag === tag) ?? [];
const child = (parent, tag) => parent?.children.find(item => item.tag === tag);
const value = (parent, tag) => child(parent, tag)?.text.trim() || null;

// The OpenFilm exporter writes a bare <!DOCTYPE xmeml>. Disallow external
// declarations, internal subsets, processing instructions and custom entities.
function parseXml(text) {
  const fail = () => { throw new Error('Invalid or unsupported Final Cut Pro XML.'); };
  if (text.includes('\0') || /<!DOCTYPE(?!\s+xmeml\s*>)|<!ENTITY/i.test(text)) fail();
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [], files = [], sequences = [];
  let root, count = 0;
  parser.onerror = parser.onsgmldeclaration = fail;
  parser.ondoctype = name => { if (name.trim() !== 'xmeml') fail(); };
  parser.onprocessinginstruction = ({ name }) => { if (name !== 'xml' || root) fail(); };
  parser.onopentag = ({ name, attributes }) => {
    if (++count > 160_000 || stack.length >= 80) throw new Error('XML has too many elements or levels.');
    const item = { tag: name, id: attributes.id ?? null, children: [], text: '' };
    if (stack.length) stack.at(-1).children.push(item);
    else {
      if (root || name !== 'xmeml') throw new Error(formatError);
      root = item;
      root.version = attributes.version ?? null;
    }
    if (name === 'sequence') sequences.push(item);
    if (name === 'file') files.push(item);
    stack.push(item);
  };
  parser.onclosetag = () => stack.pop();
  parser.ontext = parser.oncdata = text => {
    if (stack.length && !stack.at(-1).children.length) stack.at(-1).text += text;
  };
  parser.write(text).close();
  if (!root || stack.length) fail();
  return { root, files, sequences };
}

function integer(parent, name) {
  const raw = value(parent, name);
  if (raw === null) return null;
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error('Invalid integer in ' + name + '.');
  return Number(raw);
}

function rateOf(node, fallback = null) {
  const rate = child(node, 'rate');
  if (!rate) return fallback;
  const timebase = integer(rate, 'timebase');
  if (!timebase || timebase < 1 || timebase > 1000) throw new Error('Invalid XML frame rate.');
  const ntsc = value(rate, 'ntsc')?.toUpperCase() === 'TRUE';
  const numerator = timebase * (ntsc ? 1000 : 1), denominator = ntsc ? 1001 : 1;
  return { timebase, ntsc, numerator, denominator, fps: numerator / denominator };
}

function clock(node, rate) {
  const tc = child(node, 'timecode');
  return tc ? { string: value(tc, 'string'), frame: integer(tc, 'frame'),
    displayFormat: value(tc, 'displayformat'), rate: rateOf(tc, rate) } : null;
}

function mediaFile(file) {
  const rate = rateOf(file);
  const item = { id: file.id, name: value(file, 'name'), rate, timecode: clock(file, rate), path: null };
  const url = value(file, 'pathurl');
  if (!url) return { ...item, reason: 'no file URL' };
  try {
    const source = new URL(url);
    if (source.protocol !== 'file:' || source.host || source.search || source.hash) throw new Error();
    item.path = localPath(fileURLToPath(source));
  } catch {
    item.reason = 'not a local file URL for this system';
  }
  return item;
}

function readTrack(node, type, number, rate, warnings) {
  const id = (type === 'video' ? 'V' : 'A') + number;
  const clips = [], transitions = [];
  const entries = node.children.filter(item => ['clipitem', 'generatoritem', 'transitionitem'].includes(item.tag));
  for (const [index, entry] of entries.entries()) {
    let start = integer(entry, 'start'), end = integer(entry, 'end');
    if (entry.tag === 'transitionitem') {
      transitions.push({ start, end, alignment: value(entry, 'alignment') });
      continue;
    }
    // -1 denotes the extent of an adjacent transition, never a negative cut.
    if (start === -1 && entries[index - 1]?.tag === 'transitionitem') start = integer(entries[index - 1], 'start');
    if (end === -1 && entries[index + 1]?.tag === 'transitionitem') end = integer(entries[index + 1], 'end');
    if (start == null || end == null || start < 0 || end <= start) throw new Error('Unresolved clip timing on ' + id + '.');
    const file = child(entry, 'file'), nested = child(entry, 'sequence');
    if (!file && !nested && entry.tag === 'clipitem') warnings.add('Some clips lack a direct file or sequence reference.');
    clips.push({ id: entry.id, name: value(entry, 'name'), enabled: value(entry, 'enabled')?.toUpperCase() !== 'FALSE',
      start, end, in: integer(entry, 'in'), out: integer(entry, 'out'), sourceRate: rateOf(entry, rate),
      fileId: file?.id ?? null, sequenceId: nested?.id ?? null });
  }
  return { id, type, index: number, enabled: value(node, 'enabled')?.toUpperCase() !== 'FALSE',
    locked: value(node, 'locked')?.toUpperCase() === 'TRUE', clips, transitions };
}

function sequenceInfo(seq, warnings) {
  const rate = rateOf(seq);
  if (!rate) throw new Error('Missing sequence frame rate.');
  const media = child(seq, 'media');
  const size = child(child(child(media, 'video'), 'format'), 'samplecharacteristics');
  const tracks = [];
  for (const type of ['video', 'audio']) {
    for (const [i, track] of children(child(media, type), 'track').entries()) {
      tracks.push(readTrack(track, type, i + 1, rate, warnings));
    }
  }
  const durationFrames = integer(seq, 'duration');
  return {
    id: seq.id, name: value(seq, 'name'), rate, timecode: clock(seq, rate), durationFrames,
    durationSeconds: durationFrames === null ? null : durationFrames * rate.denominator / rate.numerator,
    width: integer(size, 'width'), height: integer(size, 'height'), tracks,
    markers: children(seq, 'marker').map(m => ({ name: value(m, 'name'), frame: integer(m, 'in') })),
  };
}

async function inspect({ file }) {
  file = localPath(file);
  if (extname(file).toLowerCase() !== '.xml') throw new Error(formatError);
  if (!(await lstat(file)).isFile()) throw new Error('Expected a regular XML file.');
  const parsed = parseXml(await readText(file, 8 * 1024 * 1024));
  const warnings = new Set(), sources = new Map();
  // A file or nested sequence may be defined once and referenced by ID elsewhere.
  for (const file of parsed.files) {
    file.id ??= 'anonymous-' + sources.size;
    const previous = sources.get(file.id);
    if (!previous || (!previous.path && file.children.length)) sources.set(file.id, mediaFile(file));
  }
  if (sources.size > 4096) throw new Error('Too many media references. Export fewer sequences.');
  const sequences = parsed.sequences.filter(node => child(node, 'media')).map(node => sequenceInfo(node, warnings));
  if (!sequences.length) throw new Error('No sequence with tracks found in the XML.');
  return {
    connector: 'premiere-pro', file, format: 'xmeml', version: parsed.root.version,
    name: value(child(parsed.root, 'project'), 'name') ?? sequences[0].name,
    sequences, media: [...sources.values()], warnings: [...warnings],
  };
}

// Only stat paths on the local filesystem. Never open media, follow links,
// walk a share or send a request to an origin named in an XML document.
async function fileStatus(item) {
  if (!item.path) return { status: 'skipped', reason: item.reason };
  let dir = parse(item.path).root;
  try {
    for (const part of item.path.slice(dir.length).split(sep)) {
      dir = join(dir, part);
      const info = await lstat(dir);
      if (info.isSymbolicLink()) return { status: 'skipped', reason: 'symbolic link or junction' };
      if (dir === item.path && info.isFile()) return { status: info.size ? 'available' : 'empty', bytes: info.size };
    }
    return { status: 'skipped', reason: 'not a regular file' };
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { status: 'missing' };
    return { status: 'skipped', reason: error.code ?? 'inaccessible' };
  }
}

async function checkMedia(args, { signal } = {}) {
  const { file, media } = await inspect(args);
  const report = { file, total: media.length, available: 0, missing: 0, empty: 0, skipped: 0, media: [] };
  for (const item of media) {
    signal?.throwIfAborted();
    const status = await fileStatus(item);
    report[status.status]++;
    report.media.push({ id: item.id, name: item.name, path: item.path, ...status });
  }
  return report;
}

function edges(track) {
  return [...new Set(track?.clips.flatMap(clip => [clip.start, clip.end]) ?? [])].sort((a, b) => a - b);
}

// Compare exact elapsed times, retaining each export's own frame numbers in the result.
function difference(left, right, a, b) {
  const scale = BigInt(a.denominator) * BigInt(b.numerator);
  const other = BigInt(b.denominator) * BigInt(a.numerator);
  const match = new Set(right.map(frame => BigInt(frame) * other));
  return left.filter(frame => !match.has(BigInt(frame) * scale));
}

async function compareEdits({ before, after }) {
  const first = await inspect({ file: before }), second = await inspect({ file: after });
  const single = first.sequences.length === 1 && second.sequences.length === 1;
  const keyed = list => {
    const map = new Map(list.map(seq => [single ? '' : seq.name, seq]));
    if (map.size !== list.length) throw new Error('Duplicate sequence names. Export the sequences separately to compare.');
    return map;
  };
  const old = keyed(first.sequences), next = keyed(second.sequences), sequences = [];
  for (const name of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(name), b = next.get(name);
    const left = new Map(a?.tracks.map(track => [track.id, track]));
    const right = new Map(b?.tracks.map(track => [track.id, track]));
    const tracks = [];
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const x = edges(left.get(id)), y = edges(right.get(id));
      const removed = b ? difference(x, y, a?.rate ?? b.rate, b.rate) : x;
      const added = a ? difference(y, x, b?.rate ?? a.rate, a.rate) : y;
      if (removed.length || added.length) tracks.push({ id, removed, added });
    }
    const changed = !a || !b || tracks.length > 0 || a.rate.fps !== b.rate.fps || a.durationFrames !== b.durationFrames;
    sequences.push({ name: b?.name ?? a?.name, changed, beforeRate: a?.rate ?? null, afterRate: b?.rate ?? null,
      beforeDuration: a?.durationFrames ?? null, afterDuration: b?.durationFrames ?? null, tracks });
  }
  return { changed: sequences.some(seq => seq.changed), sequences };
}

const input = { type: 'string', description: 'Absolute local path to a Final Cut Pro 7 XML (.xml) export.' };
const schema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const tools = [
  { name: 'inspect_project', title: 'Inspect a Premiere XML export', readOnly: true,
    description: 'Read xmeml sequences, frame rates, timecodes, clips, tracks and media references. Requires a Final Cut Pro 7 XML export.',
    inputSchema: schema({ file: input }), run: inspect },
  { name: 'check_media', title: 'Check media references', readOnly: true,
    description: 'Check local file references in a trusted XML export for missing or empty files. Skips links and non-local URLs. Does not decode media.',
    inputSchema: schema({ file: input }), run: checkMedia },
  { name: 'compare_edits', title: 'Compare edit points', readOnly: true,
    description: 'Compare clip start and end frames by sequence and track, honoring fractional frame rates. Ignores changes to source, effects and clip content.',
    inputSchema: schema({ before: input, after: input }), run: compareEdits },
  exportTimeline,
];
