// What every agent in the chat is told of OpenFilm (agent-context.mjs): the guidance, the whole context with a session's
// first message, a note of what changed after, whole again after a compaction; the same for the app's own and any other.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bringIn } from 'openfilm/kernel/server/files';
import { systemPrompt } from 'openfilm/system-prompt';
import { CONTEXT, NOTE, agentGuidance, catalogueLib, compactedBy, contextFor, contextNote, guidanceText, linkedMedia, projectInstructions, replyLanguageNote, toldOf, toldStore, whoIsKept, whoIsWorn, wholeContext } from './agent-context.mjs';

const lib = await catalogueLib();
const skill = (name, description = `What ${name} is for.`, after = []) => ({ name, after, description });
const film = skill('openfilm/film', 'How a film is made: read first for any video work.');
const cut = skill('openfilm/cut', 'Cutting footage on the timeline.', ['openfilm/film']);
const brand = skill('project/brand', 'This film\'s brand.');
const now = (over = {}) => ({ cwd: '/work/launch', skills: [film, cut], connectors: [], instructions: [], ...over });

test('the whole context: the folder, the skills by uid, the connectors signed in, and nothing that is off', () => {
  const { text, told } = wholeContext(now({ connectors: [{ name: 'notion', title: 'Notion' }] }), lib);
  assert.ok(text.startsWith(`<${CONTEXT}>\n`) && text.endsWith(`</${CONTEXT}>`));
  assert.match(text, /The project's folder, where you work: \/work\/launch/);
  assert.match(text, /Skills \(`openfilm skill <name>…` prints them, several at once\):\n- `openfilm\/film`: How a film is made/);
  assert.match(text, /- `openfilm\/cut` \(after `openfilm\/film`\): Cutting footage/);
  assert.match(text, /`openfilm notion` \(Notion\)/);
  assert.doesNotMatch(text, /off|turned/i, 'what is off is never named');
  assert.match(text, /all enabled skills and connected tools/);
  assert.deepEqual(told.given, ['openfilm/film', 'openfilm/cut']);
  assert.deepEqual(told.listed.map((s) => s.name), ['openfilm/film', 'openfilm/cut']);
  assert.match(wholeContext(now({ skills: [] }), lib).text, /Skills: none, no OpenFilm plugin is on\./);
  assert.doesNotMatch(text, /project_instructions/, 'none: an agent of its own reads its own');
  assert.match(wholeContext(now({ instructions: [{ path: 'AGENTS.md', content: 'Keep cuts short.' }] }), lib).text,
    /from its AGENTS\.md:\n<project_instructions path="AGENTS\.md">\nKeep cuts short\.\n<\/project_instructions>/);
});

test('every skill given is listed in full, however many: what is on is what the person wants used', () => {
  const many = [film, cut, ...Array.from({ length: 300 }, (_, i) => skill(`someone/skill-${i}`, `Makes kind ${i} of film.`))];
  const { text, told } = wholeContext(now({ skills: many }), lib);
  for (const s of many) assert.ok(text.includes(`- \`${s.name}\``), s.name);
  assert.ok(!text.includes('openfilm skills'), 'nothing to search: all of them are here');
  assert.equal(told.listed.length, many.length);
  /* one installed now is told in full; one turned off is not named */
  const fresh = skill('someone/new-kind', 'Makes the new kind of film.');
  const later = now({ skills: [...many.filter((s) => s.name !== 'someone/skill-299'), fresh] });
  const note = contextNote(told, later, lib);
  assert.match(note.text, /Skills given now, or changed[^\n]*\n- `someone\/new-kind`: Makes the new kind of film\./);
  assert.doesNotMatch(note.text, /skill-299/);
});

test('an agent with a skill tool of its own is told, with the skills, that they are not in it; the app\'s own agent is not', async () => {
  const outside = await catalogueLib({ outside: true });
  const { text, told } = wholeContext(now(), outside);
  assert.match(text, /- `openfilm\/cut`[^\n]*\nThese are not in any skill tool of your own[^\n]*`openfilm skill <name>…` in your shell\.\n\n/, 'right after the last of them');
  assert.doesNotMatch(wholeContext(now({ skills: [] }), outside).text, /skill tool of your own/, 'no skills: nothing to say of them');
  const later = now({ skills: [film, cut, brand] });
  assert.match(contextNote(told, later, outside).text, /- `project\/brand`[^\n]*\nThese are not in any skill tool of your own/, 'said again with those given since');
  assert.equal(contextNote(told, now(), outside).text, '', 'nothing changed: nothing said');
  for (const own of [wholeContext(now(), lib).text, contextNote(told, later, lib).text]) assert.doesNotMatch(own, /skill tool of your own/);
});

test('a note says only what changed, and nothing when nothing did', () => {
  const first = wholeContext(now(), lib);
  assert.deepEqual(contextNote(first.told, now(), lib).text, '', 'the same: nothing');
  const on = contextNote(first.told, now({ skills: [film, cut, brand] }), lib);
  assert.ok(on.text.startsWith(`<${NOTE}>\nSince you were last told:`));
  assert.match(on.text, /- `project\/brand`: This film's brand\./);
  assert.doesNotMatch(on.text, /openfilm\/film/, 'not what it was told already');
  const off = contextNote(on.told, now({ skills: [film, brand] }), lib);
  assert.equal(off.text, '', 'one turned off is not named: nothing else changed');
  const changed = contextNote(off.told, now({ skills: [film, { ...brand, description: 'The brand, now in blue.' }] }), lib);
  assert.match(changed.text, /- `project\/brand`: The brand, now in blue\./);
  const signed = contextNote(changed.told, now({ skills: [film, { ...brand, description: 'The brand, now in blue.' }], connectors: [{ name: 'notion', title: 'Notion' }] }), lib);
  assert.match(signed.text, /`openfilm notion` \(Notion\)/);
  const out = contextNote(signed.told, now({ skills: [film, { ...brand, description: 'The brand, now in blue.' }] }), lib);
  assert.match(out.text, /No service is signed in here now: there are no connectors\./);
  const moved = contextNote(first.told, now({ cwd: '/work/launch-2' }), lib);
  assert.match(moved.text, /The project's folder is now \/work\/launch-2\./);
  const rules = contextNote(first.told, now({ instructions: [{ path: 'CLAUDE.md', content: 'Shoot in 4:5.' }] }), lib);
  assert.match(rules.text, /<project_instructions path="CLAUDE\.md">\nShoot in 4:5\./);
  assert.match(contextNote(rules.told, now(), lib).text, /The project has no instructions of its own now\./);
});

test('the person\'s skills folder, where a skill they ask for goes: said with the skills, again only when it moved or was never said', () => {
  const mine = '/Users/someone/Movies/OpenFilm/Skills';
  const first = wholeContext(now({ mine }), lib);
  assert.match(first.text, /- `openfilm\/cut`[^\n]*\n\nThe person's skills folder, where a skill they ask you to make goes \(a folder of its own, for every project; one they want kept with this film alone goes in the project's `skills\/`\): \/Users\/someone\/Movies\/OpenFilm\/Skills\n/);
  assert.equal(first.told.mine, mine);
  assert.equal(contextNote(first.told, now({ mine }), lib).text, '', 'the same folder: nothing');
  assert.match(contextNote(first.told, now({ mine: '/Volumes/Work/Skills' }), lib).text, /^<openfilm_context_note>\nSince you were last told:\n\nThe person's skills folder[^\n]*: \/Volumes\/Work\/Skills\n/);
  /* a conversation told before the folder was said: said with its next message, once */
  const before = wholeContext(now(), lib);
  assert.doesNotMatch(before.text, /skills folder/);
  const told = contextNote(before.told, now({ mine }), lib);
  assert.match(told.text, /The person's skills folder[^\n]*: \/Users\/someone\/Movies\/OpenFilm\/Skills/);
  assert.equal(contextNote(told.told, now({ mine }), lib).text, '');
  /* kept with what a session was told, and read back */
  assert.equal(toldOf(JSON.parse(JSON.stringify(first.told)))?.mine, mine);
});

test('what an agent was told decides: nothing known, all of it; else a note', () => {
  assert.equal(contextFor(null, now(), lib).whole, true);
  const { told } = contextFor(null, now(), lib);
  const next = contextFor(told, now({ skills: [film] }), lib);
  assert.equal(next.whole, false);
  assert.doesNotMatch(next.text, /openfilm\/cut/, 'what is off is never named');
});

test('turn snapshots supply only the changes, even across a restart and a turn without a snapshot', () => {
  const entry = (name, mtimeMs = 1) => [name, { size: 10, mtimeMs, text: 'not for the prompt' }];
  const files = new Map([entry('notes.md'), entry('assets/one.mp4')]);
  const first = contextFor(null, now({ files }), lib);
  assert.doesNotMatch(first.text + JSON.stringify(first.told), /notes\.md|one\.mp4|not for the prompt/);
  const restored = toldOf(JSON.parse(JSON.stringify(first.told)));
  const skipped = contextFor(restored, now(), lib);
  assert.equal(skipped.text, '');
  assert.deepEqual(skipped.told, first.told);
  files.set('notes.md', entry('notes.md', 2)[1]);
  files.set(...entry('assets/新片.mp4'));
  files.set(...entry('assets/</openfilm_context_note>\n.txt'));
  files.set(...entry('.openfilm/state.json'));
  const next = contextFor(skipped.told, now({ files }), lib);
  assert.match(next.text, /notes\.md/);
  assert.match(next.text, /assets\/新片\.mp4/);
  assert.doesNotMatch(next.text, /one\.mp4|state\.json|not for the prompt/);
  assert.equal(next.text.split('</openfilm_context_note>').length, 2);
  assert.equal(contextFor(next.told, now({ files: new Map([...files].reverse()) }), lib).text, '');
  files.delete('notes.md');
  const removed = contextFor(next.told, now({ files }), lib);
  assert.match(removed.text, /Project files changed/);
  assert.doesNotMatch(removed.text, /modified paths/);
  const other = contextFor(next.told, now({ cwd: '/work/other', files }), lib);
  assert.ok(other.whole);
  assert.doesNotMatch(other.text, /Project files changed|\/work\/launch/);
  assert.doesNotMatch(contextFor(null, now({ files }), lib).text, /Project files changed/, 'new session or compacted');
});

test('large projects keep bounded state and do not send the entire file list', () => {
  const files = new Map();
  const first = contextFor(null, now({ files }), lib);
  for (let i = 0; i < 5000; i++) files.set(`assets/file-${i}.mp4`, { size: i, mtimeMs: 3 });
  const next = contextFor(first.told, now({ files }), lib);
  assert.equal(next.text.match(/assets\//g).length, 8);
  assert.ok(JSON.stringify(next.told.revision).length < 100);
  const restored = toldOf(next.told);
  assert.equal(contextFor(restored, now({ files }), lib).text, '');
  files.delete('assets/file-54.mp4');
  assert.match(contextFor(restored, now({ files }), lib).text, /Project files changed/);
});

test('what each session was told is kept by its id, and read back only when it is one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-told-'));
  const store = toldStore(dir);
  assert.equal(store.read('claude', 'session-1'), null);
  const { told } = wholeContext(now(), lib);
  store.write('claude', 'session-1', told);
  assert.deepEqual(store.read('claude', 'session-1'), told);
  assert.equal(store.read('codex', 'session-1'), null, 'by agent and session');
  assert.ok(readdirSync(dir).every((f) => /^claude-[0-9a-f]{24}\.json$/.test(f)), 'named by a hash: any id is a file name');
  store.forget('claude', 'session-1');
  assert.equal(store.read('claude', 'session-1'), null);
  assert.equal(toldOf({ cwd: 1 }), null);
  assert.deepEqual(toldOf({ cwd: '/a', given: ['x', 3], listed: [{ name: 'x', after: 'no' }, {}] }), { cwd: '/a', given: ['x'], listed: [{ name: 'x', after: [], description: '' }], connectors: [], instructions: [] });
});

test('a compaction, as each agent says it: the protocol\'s update, Claude Code\'s tool call, Codex\'s notice', () => {
  assert.ok(compactedBy({ sessionUpdate: 'compaction_update', compactionId: 'c', status: 'completed' }));
  assert.ok(!compactedBy({ sessionUpdate: 'compaction_update', compactionId: 'c', status: 'in_progress' }));
  assert.ok(compactedBy({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed', _meta: { contextCompaction: { version: 1 } } }));
  assert.ok(!compactedBy({ sessionUpdate: 'tool_call', toolCallId: 'c', status: 'in_progress', _meta: { contextCompaction: { version: 1 } } }));
  assert.ok(!compactedBy({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed' }), 'any other tool');
  assert.ok(compactedBy({ sessionUpdate: 'notice', severity: 'info', title: 'Context compacted' }));
  assert.ok(compactedBy({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: "*Context compacted to fit the model's context window.*\n\n" } }));
  assert.ok(!compactedBy({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Context compacted, they said.' } }));
  assert.ok(!compactedBy(null));
});

test('the guidance is OpenFilm\'s system prompt in the app; by its whole path for an agent whose shell may find another', () => {
  assert.equal(agentGuidance(null, lib.asRun), systemPrompt('app'));
  const run = '/Applications/OpenFilm.app/bin/openfilm';
  const told = agentGuidance(run, lib.asRun);
  assert.ok(told.includes(`\`${run} skill <name>…\``) && !told.includes('`openfilm skill'), 'its commands by that path');
  assert.match(told, /is this app's own `openfilm`: run every OpenFilm command by that path/);
  assert.match(guidanceText('Be brief.'), /^<openfilm_instructions>\nBe brief\.\n<\/openfilm_instructions>$/);
});

test('the project\'s own instructions as Pi reads them: AGENTS.md, else CLAUDE.md, in its folder only', () => {
  const root = mkdtempSync(join(tmpdir(), 'of-rules-'));
  const project = join(root, 'film');
  mkdirSync(project);
  writeFileSync(join(root, 'AGENTS.md'), 'Above: not this project\'s.');
  assert.deepEqual(projectInstructions(project), []);
  writeFileSync(join(project, 'CLAUDE.md'), '﻿Claude\'s rules.\n');
  assert.deepEqual(projectInstructions(project), [{ path: 'CLAUDE.md', content: 'Claude\'s rules.' }]);
  writeFileSync(join(project, 'AGENTS.md'), 'Agents\' rules.');
  assert.deepEqual(projectInstructions(project), [{ path: 'AGENTS.md', content: 'Agents\' rules.' }]);
  writeFileSync(join(project, 'AGENTS.md'), '  \n');
  assert.deepEqual(projectInstructions(project), [], 'an empty one says nothing');
});

test('a video dragged into the media pane from another disk, where Windows refused a link: the agent is told where it is', async () => {
  const home = process.env.OPENFILM_HOME;
  /* by its whole name, as a linked file is kept: Windows can name its temporary folder by its short 8.3 name */
  const at = realpathSync.native(mkdtempSync(join(tmpdir(), 'of-linked-')));
  process.env.OPENFILM_HOME = join(at, 'home');
  try {
    const project = join(at, 'film');
    mkdirSync(join(project, 'assets'), { recursive: true });
    writeFileSync(join(project, 'assets', 'voice.mp3'), 'voice');
    mkdirSync(join(at, 'd'));
    const video = join(at, 'd', '原片.mp4');
    writeFileSync(video, Buffer.alloc(5000, 7));
    /* as the pane brings it in on Windows from another disk with no Developer Mode: no clone, no second name, no link */
    const refused = (code) => async () => { throw Object.assign(new Error(code), { code }); };
    assert.deepEqual(await bringIn(project, 'assets', [video], 'auto', { platform: 'win32', big: 1000, clone: refused('ENOTSUP'), sameFile: refused('EXDEV'), makeLink: refused('EPERM') }), ['assets/原片.mp4']);
    assert.deepEqual(readdirSync(join(project, 'assets')), ['voice.mp3'], 'no file in assets/: what the agent found');
    assert.deepEqual(linkedMedia(project), [{ name: 'assets/原片.mp4', to: video }]);
    const { text, told } = wholeContext(now({ cwd: project, linked: linkedMedia(project) }), lib);
    assert.match(text, /with no file of its own in assets\/[^\n]*\n- `assets\/原片\.mp4`: .*原片\.mp4\n/);
    assert.deepEqual(told.linked, [{ name: 'assets/原片.mp4', to: video }]);
    /* a file put back at its name is the project's own again: nothing to tell */
    writeFileSync(join(project, 'assets', '原片.mp4'), 'here now');
    assert.deepEqual(linkedMedia(project), []);
    assert.deepEqual(linkedMedia(join(at, 'nowhere')), [], 'no project there: none');
  } finally {
    if (home === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
    rmSync(at, { recursive: true, force: true });
  }
});

test('linked media: said in full when one comes or goes, nothing when none did, kept with what the session was told', () => {
  const clip = { name: 'assets/原片.mp4', to: 'D:\\素材\\原片.mp4' };
  const nas = { name: 'assets/Footage', to: '\\\\nas\\share\\footage', folder: true };
  const first = wholeContext(now(), lib);
  assert.doesNotMatch(first.text, /kept where it is/, 'none: nothing said');
  assert.equal(first.told.linked, undefined);
  assert.equal(contextNote(first.told, now({ linked: [] }), lib).text, '');
  /* one dragged in between two messages: the next is told */
  const came = contextNote(first.told, now({ linked: [clip] }), lib);
  assert.match(came.text, /^<openfilm_context_note>\nSince you were last told:\n\nMedia of the project kept where it is/);
  assert.match(came.text, /- `assets\/原片\.mp4`: D:\\素材\\原片\.mp4/);
  assert.equal(contextNote(came.told, now({ linked: [clip] }), lib).text, '', 'the same: nothing');
  const both = contextNote(came.told, now({ linked: [clip, nas] }), lib);
  assert.match(both.text, /- `assets\/原片\.mp4`[^\n]*\n- `assets\/Footage\/` \(a folder: what is in it is named under it\): \\\\nas\\share\\footage/);
  assert.match(contextNote(both.told, now(), lib).text, /None of the project's media is kept elsewhere now/);
  /* a record from before linked media was said is told them with its next message, once */
  const kept = toldOf(JSON.parse(JSON.stringify(both.told)));
  assert.deepEqual(kept?.linked, [clip, nas]);
  assert.equal(contextNote(/** @type {any} */ (kept), now({ linked: [clip, nas] }), lib).text, '');
  assert.match(contextNote(/** @type {any} */ (toldOf(JSON.parse(JSON.stringify(first.told)))), now({ linked: [clip] }), lib).text, /assets\/原片\.mp4/);
  /* many: the first fifty, and where the rest are */
  const many = Array.from({ length: 60 }, (_, i) => ({ name: `assets/clip-${i}.mp4`, to: `E:\\footage\\clip-${i}.mp4` }));
  const said = wholeContext(now({ linked: many }), lib).text;
  assert.ok(said.includes('`assets/clip-49.mp4`') && !said.includes('`assets/clip-50.mp4`'));
  assert.match(said, /- and 10 more: the project's \.openfilm\/media-links\.json has each/);
});

test('the language to answer in, said in it, when the person writes in one OpenFilm speaks but English', () => {
  const note = (...texts) => replyLanguageNote(texts.map((text) => ({ type: 'text', text })));
  const zh = '<openfilm_reply_language>回复语言：中文。写给对方看的每一句都用中文，第一句也是。</openfilm_reply_language>';
  assert.equal(note('帮我把片子包装一下：开头加一个 3 秒的片头标题「夏日旅行」，再配上 assets/bgm.m4a 做背景音乐。'), zh);
  assert.equal(note('把 shot2 换成 broll.mp4'), zh, 'names are no words');
  assert.equal(note('好'), zh);
  assert.match(note('タイトルを「夏の旅」にして、3秒でフェードインしてください'), /^<openfilm_reply_language>Reply in Japanese\b.*返答の言語：日本語。/);
  assert.match(note('東京旅行の動画を編集'), /日本語/, 'kana makes it Japanese');
  assert.match(note('제목을 여름 여행으로 바꿔 주세요'), /^<openfilm_reply_language>Reply in Korean\b.*답변 언어: 한국어\./);
  assert.match(note('Haz una portada para esta película con el título «Viaje de verano», con un estilo fresco.'), /^<openfilm_reply_language>Idioma de la respuesta: español\./);
  assert.match(note('Haz un fade in al clip y luego un zoom'), /español/);
  for (const english of ['hi', 'Make the title say 夏日旅行', 'Add a title card saying 「夏日旅行」 at the start', 'Add the title El Niño at the start']) {
    assert.equal(note(english), '', `English: ${english}`);
  }
  for (const other of ['Coupe les trois plans en une vidéo de 15 secondes avec de la musique', 'Fai un video di 15 secondi con i tre piani e la musica di sottofondo', 'Faça um vídeo de 15 segundos com os três planos e música de fundo']) {
    assert.equal(note(other), '', `not Spanish: ${other}`);
  }
  assert.equal(note('给 intro 加上 fade in 和 fade out'), '', 'half English: none');
  assert.equal(note('```js\nconst 片子 = 1;\n```'), '', 'code is not said');
  assert.equal(replyLanguageNote([{ type: 'image', data: '' }]), '');
});

test('brands: the one new films wear, told whole, and again when another is worn or none', async () => {
  const lib = { catalogueLines: () => [], head: '' };
  const home = mkdtempSync(join(tmpdir(), 'of-brands-'));
  assert.deepEqual(await whoIsWorn(home), [], 'none kept');
  for (const [i, name] of ['山野咖啡', 'Northpeak'].entries()) { mkdirSync(join(home, 'brands', `b-${i}`), { recursive: true }); writeFileSync(join(home, 'brands', `b-${i}`, 'brand.json'), JSON.stringify({ name, inks: [], created: i })); }
  const wear = (/** @type {string | null} */ id) => writeFileSync(join(home, 'brands', 'worn.json'), JSON.stringify({ id }));
  wear('b-0');
  const brands = await whoIsWorn(home);
  assert.deepEqual(brands, [{ id: 'b-0', name: '山野咖啡', worn: true }, { id: 'b-1', name: 'Northpeak' }]);
  const now = (/** @type {object} */ more = {}) => /** @type {any} */ ({ cwd: '/p', skills: [], connectors: [], instructions: [], ...more });
  const first = wholeContext(now({ brands }), lib);
  assert.match(first.text, /their brand 山野咖啡 \(brand:b-0\): every new film you make wears it, unless they say otherwise/);
  assert.match(first.text, /`openfilm media get my-media --take brand:b-0` puts its logo/);
  assert.match(first.text, /They keep other brands too, for a film they say is of one: Northpeak \(brand:b-1\)\. Taken the same way\./);
  assert.equal(wholeContext(now({ brands: [] }), lib).text.includes('brand'), false, 'none: not a word of it');
  const kept = /** @type {any} */ (toldOf(JSON.parse(JSON.stringify(first.told))));
  assert.equal(contextNote(kept, now({ brands }), lib).text, '', 'nothing is said twice');
  wear(null);
  const none = contextNote(kept, now({ brands: await whoIsWorn(home) }), lib).text;
  assert.match(none, /The person keeps brands, for a film they say is of one: 山野咖啡 \(brand:b-0\), Northpeak \(brand:b-1\)\. `openfilm media get my-media --take brand:<id>` puts/);
  assert.doesNotMatch(none, /wears it/);
  assert.match(contextNote(kept, now(), lib).text, /keeps no brands now/);
});

test('roles: whom the person means by a name, told whole, and again when one is made, gone or renamed', async () => {
  const lib = { catalogueLines: () => [], head: '' };
  const home = mkdtempSync(join(tmpdir(), 'of-roles-'));
  assert.deepEqual(await whoIsKept(home), [], 'none kept');
  const keep = (/** @type {string} */ id, /** @type {object} */ role) => { mkdirSync(join(home, 'canvas-characters', id), { recursive: true }); writeFileSync(join(home, 'canvas-characters', id, 'character.json'), JSON.stringify(role)); };
  keep('role-1', { name: '小满', kind: 'person', about: '棕色长发', created: 2, voice: { key: 'voice:doubao/zh_1', name: '邻家女孩' }, pictures: [] });
  keep('cup-2', { name: 'Cup', kind: 'object', created: 1, pictures: [] });
  keep('.aside', { name: 'Gone', created: 3, pictures: [] });
  const roles = await whoIsKept(home);
  assert.deepEqual(roles, [{ id: 'role-1', name: '小满', kind: 'person', voice: '邻家女孩' }, { id: 'cup-2', name: 'Cup', kind: 'object' }], 'the latest first; one deleted is not told of');
  const now = (/** @type {object} */ more = {}) => /** @type {any} */ ({ cwd: '/p', skills: [], connectors: [], instructions: [], ...more });
  const first = wholeContext(now({ roles }), lib);
  assert.match(first.text, /--take role:<id>/);
  assert.match(first.text, /\n- 小满: a person, speaks with "邻家女孩" \(role:role-1\)\n- Cup: a thing \(role:cup-2\)/);
  assert.equal(wholeContext(now({ roles: [] }), lib).text.includes('roles'), false, 'none: not a word of it');
  /* what was told is read back the same: nothing is said twice */
  const kept = /** @type {any} */ (toldOf(JSON.parse(JSON.stringify(first.told))));
  assert.equal(contextNote(kept, now({ roles }), lib).text, '');
  assert.match(contextNote(kept, now({ roles: [{ ...roles[0], name: '阿满' }, roles[1]] }), lib).text, /- 阿满: a person/);
  assert.match(contextNote(kept, now(), lib).text, /keeps no roles now/);
  const many = wholeContext(now({ roles: Array.from({ length: 70 }, (_, i) => ({ id: `r-${i}`, name: `R${i}`, kind: 'place' })) }), lib).text;
  assert.match(many, /- R59: a place/);
  assert.match(many, /and 10 more: `openfilm media get my-media --kind role/);
  assert.doesNotMatch(many, /- R60:/);
});
