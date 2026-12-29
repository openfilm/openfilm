import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PILL_NEIGHBOR, dropSpaceAfterRemoval, saidAfter, spacesAroundPill } from '../chat/src/components/prompt-editor/pill-spacing.ts';
import { promptReferenceToken } from '../../../packages/shared/src/prompt-reference.ts';
import {
  attachmentPill,
  displayWithAttachments,
  attachmentsInText,
  attachmentWords,
  canResumeAttachments,
  foldersToRestore,
  isAttachmentPill,
  liftHeld,
  newAttachmentPillId,
  projectFilePath,
  sentPill,
  withHeld,
  withoutAttachmentTargets,
} from '../chat/src/lib/attachment-pills.ts';

test('a pill dropped against a word gets a space on that side, none against a space or punctuation', () => {
  assert.deepEqual(spacesAroundPill('e', 'b'), { before: true, after: true });
  assert.deepEqual(spacesAroundPill(' ', ' '), { before: false, after: false });
  assert.deepEqual(spacesAroundPill('', ''), { before: false, after: false }, 'the start and end of a line');
  assert.deepEqual(spacesAroundPill('(', ')'), { before: false, after: false });
  assert.deepEqual(spacesAroundPill('t', ','), { before: true, after: false });
  assert.deepEqual(spacesAroundPill(',', 'x'), { before: true, after: true });
});

test('a pill between Chinese or Japanese characters gets no spaces', () => {
  assert.deepEqual(spacesAroundPill('把', '放'), { before: false, after: false });
  assert.deepEqual(spacesAroundPill('，', 'の'), { before: false, after: false });
  assert.deepEqual(spacesAroundPill('을', '를'), { before: true, after: true }, 'Korean is written with spaces');
});

test('two pills side by side are kept apart, as two words would be', () => {
  assert.deepEqual(spacesAroundPill(PILL_NEIGHBOR, PILL_NEIGHBOR), { before: true, after: true });
});

test('the place a pill left keeps one space between the words, and none at the start of a line', () => {
  assert.equal(dropSpaceAfterRemoval(' ', ' '), true, '"make  blue" becomes "make blue"');
  assert.equal(dropSpaceAfterRemoval('', ' '), true, 'a pill that opened the line takes its space along');
  assert.equal(dropSpaceAfterRemoval('e', ' '), false);
  assert.equal(dropSpaceAfterRemoval(' ', 'b'), false);
  assert.equal(dropSpaceAfterRemoval(' ', ''), false);
});

test('only a project file lights up in Studio: a path elsewhere on the disk does not', () => {
  assert.equal(projectFilePath('assets/upload/a.mp4'), 'assets/upload/a.mp4');
  assert.equal(projectFilePath('/Users/me/Desktop/a.png'), null);
  assert.equal(projectFilePath('C:\\Users\\me\\a.png'), null);
  assert.equal(projectFilePath('D:/footage/a.mov'), null);
  assert.equal(projectFilePath('\\\\server\\share\\a.mov'), null);
  assert.equal(projectFilePath(null), null);
});

const shot = { id: newAttachmentPillId(), name: 'shot.png', kind: 'image', size: 2048, path: '/Users/me/Desktop/shot.png', previewUrl: 'blob:shot' };
const clip = { id: newAttachmentPillId(), name: 'take 2.mov', kind: 'document', size: 3 * 1024 * 1024, path: '/Users/me/Movies/take 2.mov', thumb: 'data:image/webp;base64,AAAA' };
const folder = { id: newAttachmentPillId(), name: 'refs', kind: 'document', size: 0, folder: true, path: '/Users/me/refs/' };
const pillText = references => references.map(r => `\u2063${r.id}\u2063`).join(' ');

test('a file brought in is a file pill, with its picture and size, under an id of its own', () => {
  assert.equal(isAttachmentPill(shot.id), true);
  assert.notEqual(shot.id, clip.id);
  assert.deepEqual(attachmentPill(shot), { id: shot.id, kind: 'file', label: 'shot.png', detail: '2.0 KB', image: { src: 'blob:shot' } });
  assert.deepEqual(attachmentPill(clip).image, { src: clip.thumb }, "a video shows its frame");
  assert.deepEqual(attachmentPill(folder), { id: folder.id, kind: 'file', label: 'refs', icon: 'folder' });
  assert.equal(attachmentPill({ ...folder, folder: false, state: 'pending' }).detail, undefined, 'no temporary 0 B');
  assert.equal(attachmentPill({ ...folder, folder: false, state: 'ready' }).detail, '0 B', 'a genuinely empty file');
  assert.equal(isAttachmentPill('file:assets/a.png'), false);
});

test('the files sent are those whose pills are in the text, in the order of the pills', () => {
  const pills = [{ id: clip.id }, { id: 'studio:time:4' }, { id: shot.id }];
  assert.deepEqual(attachmentsInText([shot, clip, folder], pills).map((f) => f.name), ['take 2.mov', 'shot.png'], 'the folder\'s pill was taken out');
  assert.deepEqual(attachmentsInText([shot], []), []);
});

test('the agent reads where each file is, in place of its pill', () => {
  assert.equal(attachmentWords(shot), '/Users/me/Desktop/shot.png');
  assert.equal(attachmentWords(clip), '`/Users/me/Movies/take 2.mov`', 'a path with a space is set apart');
  assert.equal(attachmentWords(folder), '/Users/me/refs/');
  assert.equal(attachmentWords({ path: undefined }), null, 'a pasted file not yet kept has no path');
  assert.equal(attachmentWords({ path: 'C:\\Users\\me\\refs\\', folder: true }), 'C:\\Users\\me\\refs/');
});

test('the sent bubble keeps file pills without their passing picture, and gets thumbnails back from the attachments', () => {
  const studio = { id: 'studio:time:4', kind: 'time', label: '0:04', image: { src: 'http://127.0.0.1/frame.jpg' } };
  assert.equal(sentPill(attachmentPill(shot)).image, undefined);
  assert.deepEqual(sentPill(studio), studio, 'other pills keep their picture');
  const display = { text: pillText([clip, studio, shot]), references: [attachmentPill(clip), studio, attachmentPill(shot)].map(sentPill) };
  const restored = displayWithAttachments(display, [{ kind: 'document', name: clip.name, thumb: 'thumb-clip' }, { kind: 'image', name: shot.name, thumb: 'thumb-shot' }]);
  assert.deepEqual(restored.references.map(r => r.image?.src), ['thumb-clip', studio.image.src, 'thumb-shot']);
  assert.equal(displayWithAttachments(display, []), null, 'unpaired: the attachments keep their own row');
  assert.equal(displayWithAttachments({ text: 'x', references: [studio] }, [{ kind: 'image', name: 'old.png' }]), null, 'a message from before');
  assert.equal(displayWithAttachments(undefined, [{ kind: 'image', name: 'long.png' }]), null, 'a message too long to keep its pills');
});

test('sent folders reopen with their original names and distinct paths, including the old slash labels', () => {
  const legacy = { id: newAttachmentPillId(), kind: 'file', label: 'refs/', detail: '0 B' };
  const current = sentPill(attachmentPill(folder));
  const ordinary = { id: newAttachmentPillId(), kind: 'file', label: 'refs' };
  const display = JSON.parse(JSON.stringify({ text: pillText([legacy, current, ordinary]), references: [legacy, current, ordinary] }));
  const attachments = [
    { kind: 'document', name: 'refs/', path: '/a/refs' },
    { kind: 'document', name: 'refs', path: '/b/refs' },
    { kind: 'document', name: 'refs' },
  ];
  const restored = displayWithAttachments(display, attachments);
  assert.deepEqual(restored.references, [
    { ...current, id: legacy.id, target: { folderPath: '/a/refs' } },
    { ...current, target: { folderPath: '/b/refs' } },
    ordinary,
  ]);
  assert.deepEqual(display.references, [legacy, current, ordinary], 'history is not rewritten');
  assert.equal(displayWithAttachments(display, attachments.slice(1)), null, 'mismatched counts cannot point at the wrong folder');
  assert.equal(attachmentWords({ folder: true, path: '/资料/外拍 #1' }), '`/资料/外拍 #1/`');
  assert.deepEqual(foldersToRestore(display, attachments), [
    { id: legacy.id, path: '/a/refs' },
    { id: current.id, path: '/b/refs' },
  ]);
});

test('undo can only restore folders with a matching local attachment, never files, pictures or an arbitrary pill target', () => {
  const pill = { ...attachmentPill(folder), target: { folderPath: '/wrong/refs' } };
  const display = { text: pillText([pill]), references: [pill] };
  const saved = { kind: 'document', name: 'refs', path: 'C:\\rushes\\refs' };
  assert.deepEqual(foldersToRestore(display, [saved]), [{ id: pill.id, path: saved.path }]);
  assert.deepEqual(foldersToRestore({ ...display, text: 'no folder visible' }, [saved]), []);
  assert.equal(displayWithAttachments(display, [saved]).references[0].target.folderPath, saved.path);
  assert.equal(withoutAttachmentTargets(display).references[0].target, undefined);
  assert.equal(displayWithAttachments(display, [{ ...saved, path: '/other/name' }]), null);
  assert.equal(displayWithAttachments(display, [{ ...saved, name: 'other', path: '/a/other' }]), null);
  for (const input of [[], [saved, saved], [{ ...saved, kind: 'image' }], [{ ...saved, thumb: 'preview' }],
    [{ ...saved, sha256: 'a'.repeat(64) }], [{ ...saved, path: 'assets/refs' }], [{ ...saved, name: 'another' }]]) {
    assert.deepEqual(foldersToRestore(display, input), []);
  }
});

test('resume checks visible pills and actual paths, including two same-name folders and a pasted picture', async () => {
  const first = { ...folder, state: 'ready' };
  const second = { ...first, id: newAttachmentPillId(), path: '/other/refs' };
  const pasted = { ...shot, state: 'ready', path: '.openfilm/attachments/shot 2.png', thumb: 'preview' };
  const video = { ...clip, state: 'ready' };
  const files = [first, pasted, second, video];
  const instruction = files.map(attachmentWords).join(' ');
  const message = { id: 'turn', sessionId: 'chat', instruction, files };
  const promptDisplay = {
    text: pillText(files),
    references: files.map(f => sentPill(attachmentPill(f))),
  };
  promptDisplay.references[0] = { id: first.id, kind: 'file', label: 'refs/' };
  const attachments = [
    { kind: 'document', name: 'refs/', path: first.path },
    { kind: 'image', name: pasted.name, thumb: pasted.thumb },
    { kind: 'document', name: second.name, path: second.path },
    { kind: 'document', name: video.name, thumb: video.thumb },
  ];
  const turn = { id: 'turn', sessionId: 'chat', prompt: instruction, attachments, promptDisplay };
  const found = [{ path: first.path, folder: true }, { path: second.path, folder: true }, { path: video.path, folder: false, size: video.size }];
  let reads = 0;
  const describe = async paths => { reads++; assert.deepEqual(paths, found.map(f => f.path)); return found; };
  assert.equal(await canResumeAttachments(turn, message, describe), true);
  assert.equal(await canResumeAttachments({ ...turn, promptDisplay: undefined }, message, describe), true, 'a long message shows its expanded paths');
  for (const changed of [
    { sessionId: 'moved' }, { id: 'different' }, { prompt: 'missing paths' },
    { promptDisplay: { ...promptDisplay, text: 'no actual pills' } },
    { attachments: attachments.slice(1) }, { attachments: [attachments[2], attachments[1], attachments[0], attachments[3]] },
  ]) assert.equal(await canResumeAttachments({ ...turn, ...changed }, message, describe), false);
  assert.equal(await canResumeAttachments(turn, { ...message, files: [first, pasted, second, { ...video, path: '/elsewhere/movie' }] }, describe), false);
  assert.equal(reads, 2, 'unmatched attachments were never probed');
  for (const changed of [
    [{ ...found[0], folder: false }, ...found.slice(1)],
    [{ path: first.path, error: 'missing' }, ...found.slice(1)],
    [found[1], found[0], found[2]],
    [found[0], found[1], { ...found[2], size: 12 }],
  ]) assert.equal(await canResumeAttachments(turn, message, async () => changed), false);
  assert.equal(await canResumeAttachments(turn, message, async () => { throw new Error('offline'); }), false);
});

test('a path with a backtick in it is still one quotation', () => {
  assert.equal(attachmentWords({ path: '/Users/me/my `notes`/clip.mp4' }), '`` /Users/me/my `notes`/clip.mp4 ``');
  assert.equal(attachmentWords({ path: 'C:\\My notes\\``clip.mp4' }), '``` C:\\My notes\\``clip.mp4 ```');
  assert.equal(attachmentWords({ path: 'clip`' }), '`` clip` ``');
  assert.equal(attachmentWords({ path: '/Users/me/plain/clip.mp4' }), '/Users/me/plain/clip.mp4');
});

test('what is said is apart from the word before it, in languages that part words', () => {
  assert.equal(saidAfter('', 'Cut it.'), 'Cut it.');
  assert.equal(saidAfter('First,', 'cut it.'), ' cut it.');
  assert.equal(saidAfter('First, ', 'cut it.'), 'cut it.');
  assert.equal(saidAfter('（', 'cut'), 'cut');
  assert.equal(saidAfter('把开头剪短。', '再加音乐。'), '再加音乐。');
  assert.equal(saidAfter('把', 'logo 放大'), 'logo 放大');
  assert.equal(saidAfter('소리를', '크게'), ' 크게');
  assert.equal(saidAfter('Cut', ', then'), ', then');
});

test('files over the words are the end of the message, and stand over them again when it is brought back', () => {
  const one = newAttachmentPillId(), two = newAttachmentPillId(), clip = 'studio:clip:1', known = (id) => id === one || id === two;
  const [a, b, c] = [one, two, clip].map(promptReferenceToken);
  assert.equal(withHeld('Use these ', [one, two]), `Use these ${a} ${b}`);
  assert.equal(withHeld('', [one]), a);
  assert.equal(withHeld('As it is ', []), 'As it is ');
  assert.deepEqual(liftHeld(`Use these ${a} ${b}`, known), { written: 'Use these', held: [one, two] });
  assert.deepEqual(liftHeld(`${a} `, known), { written: '', held: [one] });
  /* one between the words stays there, and so does a file that is no longer known, and anything else pointed at */
  assert.deepEqual(liftHeld(`Put ${a} behind ${c} ${b}`, known), { written: `Put ${a} behind ${c}`, held: [two] });
  assert.deepEqual(liftHeld(`Use ${b}`, () => false), { written: `Use ${b}`, held: [] });
  assert.deepEqual(liftHeld('Two lines\n ', known), { written: 'Two lines\n ', held: [] });
});
