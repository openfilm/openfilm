import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectPath } from '../chat/src/lib/chat-file.ts';
import { actOnChatFile, checkedFile, previewResponse } from './chat-file.mjs';

test('old replies and new links resolve to the same project file', () => {
  for (const root of ['/Volumes/Drive/My 片', '/Users/example/My 片', 'C:\\Movies\\My 片']) {
    const path = 'assets/对白 (1)#A.wav';
    for (const href of ['./assets/对白 (1)%23A.wav', `${root}/assets/对白 (1)%23A.wav`, encodeURI(`${root}/assets/对白 (1)`) + '%23A.wav?x=1#t=2']) {
      assert.equal(projectPath(href, root), path, href);
    }
  }
  assert.equal(projectPath('C:\\Movies\\A\\图.png', 'C:\\Movies\\A'), '图.png');
});

test('a shared prefix is not a project boundary', () => {
  for (const href of ['/film2/a.png', '/film/../other/a', '/film/../film/a', '%2e%2e/a', '..%5Ca', 'assets/../../a', '/else/a', 'C:\\else\\a', '.openfilm/id', '//server/a', 'file:///film/a', 'https://example.org/a.wav', 'a%00.wav', 'a%.wav']) {
    assert.equal(projectPath(href, '/film'), null, href);
  }
});

test('every action checks the real target, including links through directories and deleted files', async t => {
  const dir = await mkdtemp(join(process.cwd(), 'chat-file-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'project');
  await mkdir(root);
  await mkdir(join(dir, 'project-other'));
  await writeFile(join(dir, 'project-other', 'secret.wav'), 'outside');
  await symlink(join(dir, 'project-other'), join(root, 'alias'), 'junction');
  await writeFile(join(root, 'take.wav'), 'inside');
  assert.ok(await checkedFile(root, 'take.wav'));
  for (const path of ['alias/secret.wav', '../project-other/secret.wav', join(dir, 'project-other', 'secret.wav'), 'alias', '.openfilm/id', 'take.wav::$DATA']) {
    assert.equal(await checkedFile(root, path), false, path);
    for (const action of ['open', 'reveal', 'copy']) {
      assert.equal(await actOnChatFile({ id: 'p', path: root }, path, action, { open: assert.fail, reveal: assert.fail, copy: assert.fail }), false);
    }
  }
  const request = range => previewResponse({ root, path: 'take.wav' }, new Request('https://preview.test/content', { headers: { range } }), 'en');
  assert.equal(await (await request('bytes=-3')).text(), 'ide');
  assert.equal((await request('bytes=6-')).status, 416);
  await rm(join(root, 'take.wav'));
  assert.equal(await checkedFile(root, 'take.wav'), null);
  await symlink(join(dir, 'project-other'), join(root, 'take.wav'), 'junction');
  assert.equal((await request('bytes=0-')).status, 404);
});
