/** Run against a built desktop. Only local fixtures are opened and no prompt is sent. */
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { loadChat, saveSessions, saveTurn } from '../src/chat-store.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';
import { DESKTOP, benchDir, prepare } from './app.mjs';

async function fixture(root) {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
  const stamp = new Date().toISOString();
  // Reuse the same session ID in both projects to catch leaks between them.
  saveSessions(root, { last: 'saved', sessions: [
    { id: 'saved', title: 'Saved chat', turns: 1, createdAt: stamp, updatedAt: stamp },
  ] });
  saveTurn(root, {
    turn: { id: 'local:fixture', sessionId: 'saved', prompt: 'A saved prompt.', status: 'ready', createdAt: stamp, updatedAt: stamp },
    items: [{ id: 'reply', kind: 'text', text: 'A saved reply.' }],
  });
}

async function withDesktop(dir, run) {
  const { PATH } = await loginShellEnvironment();
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP], cwd: DESKTOP,
    env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
  });
  try {
    const find = async pathname => {
      for (let attempt = 0; attempt < 300; attempt++) {
        const page = app.context().pages().find(p => p.url().startsWith('http://127.0.0.1:') && new URL(p.url()).pathname === pathname);
        if (page) return page;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('Desktop did not open ' + pathname);
    };
    const home = await find('/');
    await home.locator('[data-chat-home-page]').waitFor();
    /* Skip onboarding and use Studio's conversation tree to switch between drafts. */
    await home.evaluate(() => {
      localStorage.setItem('openfilm.first-time', '{}');
      localStorage.setItem('openfilm.mode', 'studio');
      localStorage.setItem('openfilm.project-sidebar.docked', '1');
    });
    const studio = JSON.parse(await readFile(join(dir, 'home', 'run.json'), 'utf8'));
    assert.equal(studio.origin, new URL(home.url()).origin);
    await run(async root => {
      const response = await fetch(studio.origin + '/api/projects', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key },
        body: JSON.stringify({ path: root, create: false }),
      });
      assert.ok(response.ok);
      const { id } = (await response.json()).project;
      const allowed = await home.evaluate(async id => {
        try { await window.openfilmNative.chat.loadDrafts(id); return true; } catch { return false; }
      }, id);
      assert.equal(allowed, false, 'the home page cannot request a project’s draft contents');
      await home.evaluate(id => window.openfilmNative.tabs.open(id), id);
      return chat(await find('/projects/' + id), id);
    });
  } finally {
    await app.close();
  }
}

async function chat(page, id) {
  page.setDefaultTimeout(10_000);
  const editor = page.locator('#of-chat [data-prompt-editor]').first();
  await editor.waitFor();
  const sidebar = page.locator('[data-project-sidebar][data-docked]');
  await sidebar.locator('[data-app-mode="studio"]').waitFor();
  const group = sidebar.locator(`[data-navigation-project-group="${id}"]`);
  const project = group.locator('[data-navigation-project]');
  if (await project.getAttribute('aria-expanded') === 'false') await project.click();
  const row = key => group.locator(`[data-navigation-session="${key}"]`);
  const expect = async (key, text) => {
    await page.locator(`[data-chat-header] [data-conversation-title="${key}"]`).waitFor();
    // A new conversation joins the tree with its first message. Only 'saved' has any, whatever is being written.
    await row('saved').waitFor();
    assert.equal(await group.locator('[data-navigation-session]').count(), 1);
    await page.waitForFunction(value => document.querySelector('#of-chat [data-prompt-editor]')?.innerText.trim() === value, text);
  };
  return {
    expect,
    async append(key, before, after) {
      await page.waitForFunction(() => document.activeElement?.hasAttribute('data-prompt-editor'));
      await page.keyboard.press('End');
      await page.keyboard.insertText(after);
      await expect(key, before + after);
    },
    async edit(key, text) {
      await editor.fill(text);
      await expect(key, text);
    },
    async select(key, text) {
      await row(key).click();
      await expect(key, text);
    },
    async start(text = '') {
      await project.hover();
      await group.locator('[data-project-new-chat]').click();
      const title = page.locator('[data-chat-header] [data-conversation-title]:not([data-conversation-title="saved"])');
      const key = await title.getAttribute('data-conversation-title');
      assert.ok(key);
      await expect(key, text);
      return key;
    },
  };
}

test('chat drafts survive switching and a full restart, stay private to each project and disappear when cleared', { timeout: 120_000 }, async () => {
  const dir = benchDir('chat-drafts');
  const first = join(dir, 'projects', 'First film');
  const second = join(dir, 'projects', 'Second film');
  const saved = 'Continue editing this scene.';
  const draft = '请把开头的镜头保留三秒 🎬';
  const revised = draft + '，然后切到全景。';
  const other = 'Notes for the other film.';
  let key;
  try {
    prepare(dir);
    await fixture(first);
    await fixture(second);
    await withDesktop(dir, async open => {
      const b = await open(second);
      await b.expect('saved', '');
      await b.edit('saved', other);
      const a = await open(first);
      await a.expect('saved', '');
      await a.edit('saved', saved);
      await a.start();
      await a.select('saved', saved);
      key = await a.start();
      await a.edit(key, draft);
      await a.select('saved', saved);
      assert.equal(await a.start(draft), key, 'New conversation goes back to what was being written');
      // Quit before the next scheduled save can be relied on.
      await a.append(key, draft, revised.slice(draft.length));
    });
    const history = loadChat(first);
    assert.equal(history.turns.length, 1);
    for (const text of [saved, draft]) assert.ok(!JSON.stringify(history).includes(text), 'draft text stays out of project history');
    await withDesktop(dir, async open => {
      const a = await open(first);
      await a.expect(key, revised);
      await a.select('saved', saved);
      await a.edit('saved', '');
      assert.equal(await a.start(revised), key);
      await a.edit(key, '');
      await a.select('saved', '');
      assert.notEqual(await a.start(), key, 'cleared, the next one is new');
      await a.select('saved', '');
      await (await open(second)).expect('saved', other);
    });
    await withDesktop(dir, async open => {
      const a = await open(first);
      await a.expect('saved', '');
      await (await open(second)).expect('saved', other);
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
