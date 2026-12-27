import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectPath } from '../chat/src/lib/chat-file.ts';
import { clipKind } from 'openfilm/kernel/media-kind';

const root = '/film';

test('audio links resolve Unicode, spaces and encoded hashes without treating a query or fragment as the filename', () => {
  const href = './assets/%E5%A3%B0%E9%9F%B3%20A.WAV?download=1#t=1';
  assert.equal(projectPath(href, root), 'assets/声音 A.WAV');
  assert.equal(clipKind(projectPath(href, root)), 'sound');
  assert.equal(projectPath('assets/a%23b.mp3', root), 'assets/a#b.mp3');
  assert.equal(projectPath('assets/../voice.mp3', root), 'voice.mp3');
  assert.equal(projectPath('assets/link.wav', root), 'assets/link.wav', 'the host checks the real symlink target');
});

test('audio paths cannot leave this project, including encoded and backslash traversal', () => {
  for (const href of ['../outside.mp3', '../../../outside.mp3', '%2e%2e/outside.mp3', '.%2e/outside.mp3', 'assets/../../outside.mp3', '..\\outside.mp3', '../another-project/voice.mp3']) {
    assert.equal(projectPath(href, root), null, href);
  }
  assert.equal(projectPath('assets/a.mp3', ''), null);
});

test('web targets and unsafe schemes are refused, and non-audio files are not audio previews', () => {
  for (const href of ['https://example.com/a.mp3', '//example.com/a.mp3', '/tmp/a.mp3', 'file:///tmp/a.mp3', 'C:\\a.mp3', 'javascript:a.mp3', 'data:a.mp3', '#a.mp3', '?a.mp3', '%2ftmp/a.mp3', '%5ctmp/a.mp3', 'a%00.mp3', 'a%0a.mp3', 'a%.mp3']) {
    assert.equal(projectPath(href, root), null, href);
  }
  for (const href of ['a.html', 'a.sh', 'a.mp3.exe']) assert.notEqual(clipKind(projectPath(href, root)), 'sound');
});
