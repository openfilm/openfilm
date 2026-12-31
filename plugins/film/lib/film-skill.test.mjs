// The film skill (the film library's, plugins/film/skills/film) is SPEC.md said for an agent, and plugins/film/lib/film-doc.mjs is the reference reading of both:
// what the three say of film.html agrees, so none drifts from the others. The skill says less than SPEC, in its own
// words; what it names is SPEC's and the reading's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { cueCss, readVtt } from './captions.mjs';
import { CLIP_ATTRIBUTES, DEFAULT_STAGE, SPEED_MAX, SPEED_MIN, TRACK_FLAGS } from './film-doc.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const skill = read('../skills/film/SKILL.md');
const spec = read('../SPEC.md');

/** A document's part under `heading`, to the next heading of its level or above. */
function part(text, heading) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim() === heading);
  assert.ok(at >= 0, `there is "${heading}"`);
  const level = /^#+/.exec(heading)?.[0].length ?? 1;
  const end = lines.findIndex((l, i) => i > at && /^#+ /.test(l) && (/^#+/.exec(l)?.[0].length ?? 9) <= level);
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
}
/** The names a list's lines begin with: "  - `name`" (and "`a`, `b`"), with the line. */
const listed = (text) => [...text.matchAll(/^\s+- ((?:`[^`]+`(?:, | and )?)+)(.*)$/gm)].flatMap((m) => [...m[1].matchAll(/`([^`]+)`/g)].map((n) => ({ name: n[1], line: m[0] })));
/** Whether `text` names `name` in code: `name`. */
const says = (text, name) => text.includes(`\`${name}\``);
/* what a clip may carry that says nothing to the film (film-doc.mjs KEPT_ATTRIBUTE) */
const KEPT = /^(alt|title|lang|dir|data-\*|aria-\*)$/;

const SKILL_FILM = part(skill, '## film.html');
const SPEC_FILM = part(spec, '## 1. The film: film.html');

test('the short film guide keeps essential checks and links every detailed reference by its command name', () => {
  assert.ok(Buffer.byteLength(skill) < 7 * 1024, 'keep feature details in references');
  assert.match(skill, /openfilm skill openfilm\/film --reference pages motion/);
  for (const command of ['history save', 'look --check', 'look --full', 'render [start-end]']) {
    assert.ok(skill.includes(`openfilm film ${command}`), command);
  }
  const files = readdirSync(new URL('../skills/film/references/', import.meta.url)).filter((name) => name.endsWith('.md'));
  const linked = [...skill.matchAll(/\[([a-z]+)\]\(references\/\1\.md\)/g)].map((m) => m[1] + '.md');
  assert.deepEqual(linked.sort(), files.sort());
  const details = { layout: '<!doctype html>', motion: 'data-link', mix: 'preservesPitch', pages: 'preserveDrawingBuffer',
    captions: 'captions --lines', timelines: '../../assets/', track: 'cutouts/', review: 'look --full' };
  for (const [name, example] of Object.entries(details)) {
    assert.ok(read(`../skills/film/references/${name}.md`).includes(example), name);
  }
});

test('the film guide checks saved workflows before editing and the actual pictures before delivery', () => {
  const project = part(skill, '## The project');
  assert.match(project, /saved workflow.*read.*files.*before editing/i);
  assert.match(project, /current request.*workflow.*defaults/i);
  assert.match(project, /missing.*conflict.*ask before/i);
  assert.match(part(skill, '## Finish the cut'), /look --check[\s\S]*cue times.*--frames.*open.*images.*workflow/i);
});

test('the caption guide separates speech from displayed captions and samples inside each example cue', () => {
  const captions = read('../skills/film/references/captions.md').replaceAll('\r\n', '\n');
  assert.match(captions, /captions --timeline.*audible words.*displayed cues/);
  assert.match(captions, /phrasing.*punctuation.*length.*word timestamps/);
  assert.match(captions, /::cue.*VTT.*STYLE.*film\.html/);
  const example = /```vtt\n([\s\S]+?)\n```/.exec(captions)?.[1];
  assert.ok(example);
  const { header, styles, cues } = readVtt(example);
  assert.equal(header, 'WEBVTT');
  assert.match(cueCss(styles.join('\n'), '.track'), /\.track \.cue-text\s*\{[^}]*color:/);
  assert.equal(cues.length, 2, 'keep blank lines between the style block and both cues');
  const sample = /openfilm film look --check[\s\S]*?cue count[\s\S]*?openfilm film look ([\d. ]+) --frames/.exec(captions);
  assert.ok(sample);
  const times = sample[1].trim().split(/\s+/).map(Number);
  assert.equal(times.length, cues.length);
  for (const [i, { start, end }] of cues.entries()) assert.ok(start < times[i] && times[i] < end, `sample inside cue ${i + 1}`);
});

test('every attribute a clip takes is said in SPEC §1 and in the film skill', () => {
  for (const name of CLIP_ATTRIBUTES) {
    assert.ok(says(SPEC_FILM, name), `SPEC §1 says \`${name}\``);
    assert.ok(says(SKILL_FILM, name), `the film skill says \`${name}\``);
  }
});

test('SPEC §1 and the film skill list no attribute of a clip the reference reading does not take', () => {
  for (const { name, line } of listed(SPEC_FILM)) {
    if (/^(clip|track)$/.test(name)) continue;
    assert.ok(CLIP_ATTRIBUTES.has(name) || KEPT.test(name), `SPEC lists \`${name}\`: ${line.trim().slice(0, 80)}`);
  }
  for (const { name, line } of listed(SKILL_FILM)) {
    /* a line of where a clip sits names its style's properties */
    if (/in its `style`/.test(line)) continue;
    assert.ok(CLIP_ATTRIBUTES.has(name), `the film skill lists \`${name}\`: ${line.trim().slice(0, 80)}`);
  }
});

test('their numbers are the reading\'s: the speed\'s range, the stage without a viewport, a track\'s flags', () => {
  for (const [what, text] of [['SPEC', SPEC_FILM], ['the film skill', SKILL_FILM]]) {
    const speed = /`speed`[^\n]*?(\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)/.exec(text);
    assert.deepEqual(speed && [Number(speed[1]), Number(speed[2])], [SPEED_MIN, SPEED_MAX], `${what}: speed`);
    const stage = /viewport[\s\S]{0,200}?(\d{3,5}) ?[×x] ?(\d{3,5})/.exec(text);
    assert.deepEqual(stage && [Number(stage[1]), Number(stage[2])], [DEFAULT_STAGE.w, DEFAULT_STAGE.h], `${what}: the stage without a viewport`);
    for (const flag of TRACK_FLAGS) assert.ok(says(text, flag), `${what} says a track may be \`${flag}\``);
  }
});
