// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectMarks, projectParts } from '../../src/project-folder.mjs';
import { startStudio } from './server.mjs';

process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';
process.env.OPENFILM_COMMUNITY_STATS ??= 'http://127.0.0.1:9';

test('POST /api/open on nested timelines registers or reuses outer projects and survives read-only parents (#1015)', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-open-route-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  const key = randomBytes(24).toString('hex');
  const studio = await startStudio({ port: 0, advertise: false, keepKey: true, key, openBrowser: () => {} });
  /** @type {WebSocket | null} */ let ws = null;
  /** @type {string[]} */ const lockedDirs = [];
  const lockDir = (/** @type {string} */ dir) => { chmodSync(dir, 0o555); lockedDirs.push(dir); };
  try {
    /** @type {Array<{ type?: string, to?: string, projectId?: string }>} */ const events = [];
    // @ts-ignore Node 22+ built-in WebSocket accepts request headers
    ws = new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/events`, { headers: { 'x-studio-key': key } });
    await new Promise((resolve, reject) => { ws?.addEventListener('open', resolve, { once: true }); ws?.addEventListener('error', reject, { once: true }); });
    ws.addEventListener('message', (ev) => { try { events.push(JSON.parse(String(ev.data))); } catch {} });

    const postOpen = (/** @type {string} */ folder) => fetch(`${studio.origin}/api/open`, {
      method: 'POST', headers: { 'x-studio-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ path: folder, fallback: 0 }),
    });
    const nextOpen = async (/** @type {number} */ from) => {
      for (let deadline = Date.now() + 3_000; !events.slice(from).some((e) => e.type === 'open') && Date.now() < deadline;) {
        await new Promise((r) => setTimeout(r, 20));
      }
      return events.slice(from).find((e) => e.type === 'open');
    };

    const markFile = projectMarks().find((m) => !m.includes('/')) ?? projectMarks()[0], partFolder = projectParts()[0];
    const parentDir = join(scratch, 'library', 'ParentFilm'), subDir = join(parentDir, partFolder, 'Teaser');
    mkdirSync(join(parentDir, '.openfilm'), { recursive: true });
    mkdirSync(join(subDir, '.openfilm'), { recursive: true });
    writeFileSync(join(parentDir, markFile), '<!doctype html><body></body>\n');
    writeFileSync(join(subDir, markFile), '<!doctype html><body></body>\n');

    let mark = events.length;
    const res1 = await postOpen(subDir);
    assert.equal(res1.status, 200);
    const subId = (await res1.json()).project.id;
    const listed = await (await fetch(`${studio.origin}/api/projects?all=1`, { headers: { 'x-studio-key': key } })).json();
    assert.equal(listed.projects.length, 1);
    const outerId = listed.projects[0].id;
    assert.notEqual(outerId, subId);
    assert.deepEqual(await nextOpen(mark), { type: 'open', to: `/projects/${encodeURIComponent(subId)}`, projectId: outerId });

    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const metaDir = join(parentDir, '.openfilm');
      unlinkSync(join(metaDir, '.gitignore'));
      lockDir(metaDir);
      mark = events.length;
      assert.equal((await postOpen(subDir)).status, 200);
      assert.deepEqual(await nextOpen(mark), { type: 'open', to: `/projects/${encodeURIComponent(subId)}`, projectId: outerId });

      const outsideParent = join(scratch, 'outside', 'ReadOnlyOuter'), writableChild = join(outsideParent, partFolder, 'ChildCut');
      mkdirSync(writableChild, { recursive: true });
      writeFileSync(join(outsideParent, markFile), '<!doctype html><body></body>\n');
      writeFileSync(join(writableChild, markFile), '<!doctype html><body></body>\n');
      lockDir(outsideParent);
      mark = events.length;
      const res3 = await postOpen(writableChild);
      assert.equal(res3.status, 200);
      const childBody = await res3.json(), childId = childBody.project.id;
      assert.ok(childBody.url.includes(encodeURIComponent(`/projects/${childId}`)));
      assert.equal((await fetch(`${studio.origin}/api/projects/${encodeURIComponent(childId)}`, { headers: { 'x-studio-key': key } })).status, 200);
      assert.deepEqual(await nextOpen(mark), { type: 'open', to: `/projects/${encodeURIComponent(childId)}`, projectId: '' });
    }
  } finally {
    for (const dir of lockedDirs.reverse()) { try { chmodSync(dir, 0o755); } catch {} }
    ws?.close();
    await studio.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
