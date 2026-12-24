/** The Version history window on a real Studio page: going back and taking that back, one file alone, names, the deleted, a full disk. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

/** How long one of these may take: longer on a busy computer. */
const LONG = process.env.OPENFILM_BROWSER_TIMEOUT_MS ? 240_000 : 120_000;
const card = (words) => `<!doctype html><body style="margin:0;background:#123"><h1 style="color:#fff">${words}</h1>
<script>window.film={duration:4,frame(){}}</script></body>`;
const film = (...clips) => filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: clips.map(([id, from, to]) => ({ id, src: 'card.html', time: [from, to] })) }] });

/** Studio on a throwaway home, a project saved as "First cut" and changed since, and the window open on it. */
async function open(t, { locale = 'en-US' } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-version-history-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS_INDEX'];
  const before = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  await writeFile(process.env.OPENFILM_SKILLS_INDEX, '{"version":1,"skills":[]}');
  await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
  const root = join(process.env.OPENFILM_LIBRARY, 'Versions');
  await mkdir(root, { recursive: true });
  const write = (name, text) => writeFile(join(root, name), text);
  const read = (name) => readFile(join(root, name), 'utf8');
  await write('card.html', card('One'));
  await write('film.html', film(['a', 0, 2], ['b', 2, 4]));
  const project = await openProject(root);
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  t.after(async () => {
    await browser.close();
    await studio.close();
    for (const [n, v] of before) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const api = async (path, body) => {
    const res = await fetch(`${studio.origin}/api/projects/${project.id}/history${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(res.status, 200, `${path}: ${await res.clone().text()}`);
    return res.json();
  };
  const first = (await api('/save', { message: 'First cut' })).commit;
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale, reducedMotion: 'reduce' });
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'attached' });
  const window = page.getByRole('dialog', { name: locale === 'zh-CN' ? '版本历史' : 'Version history', exact: true });
  const show = async () => {
    await page.getByRole('button', { name: locale === 'zh-CN' ? '版本历史' : 'Version history', exact: true }).first().click();
    await window.waitFor();
  };
  const press = (name, within = window) => within.getByRole('button', { name, exact: true }).click();
  const says = (text) => window.getByRole('status').getByText(text).waitFor();
  /** The question over the window. */
  const asked = (name) => page.getByRole('dialog', { name, exact: typeof name === 'string' });
  return { root, page, window, api, first, write, read, show, press, says, asked };
}

test('going back keeps what the project holds as a version, and one press takes it back', { timeout: LONG }, async (t) => {
  const { window, api, show, press, says, asked, write, read, root } = await open(t);
  await write('card.html', card('Two'));
  await write('film.html', film(['a', 0, 1], ['b', 2, 4], ['c', 4, 6]));
  await write('notes.md', 'an idea');
  await show();
  await window.getByText('Not saved yet: 2 clips edited, 1 clip added').waitFor();
  await window.getByText('First cut', { exact: true }).first().click();
  await press('Restore this version');
  const question = asked('Restore “First cut”?');
  await question.getByText('What it holds now is kept as a version first').waitFor();
  await press('Restore this version', question);
  await says('Version restored.');
  assert.equal(await read('card.html'), card('One'));
  assert.equal(existsSync(join(root, 'notes.md')), false);
  await window.getByText('Before going back', { exact: true }).first().waitFor();

  await press('Undo');
  await says('Undone: the project is as it was before.');
  assert.equal(await read('card.html'), card('Two'));
  assert.equal(await read('notes.md'), 'an idea');
  assert.equal(await read('film.html'), film(['a', 0, 1], ['b', 2, 4], ['c', 4, 6]));
  assert.equal(await window.getByRole('button', { name: 'Undo', exact: true }).count(), 0, 'nothing is left to take back');
  assert.equal((await api('')).status.changes, null);

  /* the changes discarded: the same */
  await write('notes.md', 'a better idea');
  await window.getByText('Not saved yet: 1 file changed').waitFor();
  await press('Discard all changes');
  await press('Discard all changes', asked('Discard all changes?'));
  await says('Changes discarded.');
  assert.equal(await read('notes.md'), 'an idea');
  await press('Undo');
  await says('Undone');
  assert.equal(await read('notes.md'), 'a better idea');
});

test('one file alone comes back from a version, and goes again', { timeout: LONG }, async (t) => {
  const { window, api, show, press, says, write, read, root } = await open(t);
  await write('card.html', card('Two'));
  await write('notes.md', 'an idea');
  await api('/save', { message: 'Second cut' });
  await write('notes.md', 'half an idea');
  await rm(join(root, 'card.html'));
  await show();
  /* among the current edits: as the version in use has it */
  await press('Undo the changes to this file: card.html');
  await says('card.html restored. Other files were left as they are.');
  assert.equal(await read('card.html'), card('Two'));
  assert.equal(await read('notes.md'), 'half an idea', 'no other file changed');
  await press('Undo');
  await says('Undone');
  assert.equal(existsSync(join(root, 'card.html')), false, 'it was not there before');
  await press('Undo the changes to this file: card.html');
  await says('card.html restored.');
  /* from a version */
  await window.getByText('First cut', { exact: true }).first().click();
  await press('Restore this file: card.html');
  await says('card.html restored.');
  assert.equal(await read('card.html'), card('One'));
  assert.equal(await read('notes.md'), 'half an idea');
  await press('Undo');
  await says('Undone');
  assert.equal(await read('card.html'), card('Two'));
  assert.equal((await api('')).status.head, (await api('')).versions.find((v) => v.name === 'Second cut').commit, 'the project is still at the version it was at');
});

test('a version is given a name, and loses it again', { timeout: LONG }, async (t) => {
  const { page, window, api, show, press, asked, write } = await open(t);
  await write('card.html', card('Two'));
  await api('/save', {});
  await show();
  const row = window.getByText('Saved version', { exact: true }).first();
  await row.click();
  await press('Rename version');
  const question = asked('Name this version');
  await question.getByRole('textbox').fill('  For the   client ');
  await question.getByRole('textbox').press('Enter');
  await window.getByRole('heading', { name: 'For the client', exact: true }).waitFor();
  assert.equal((await api('')).versions[0].name, 'For the client');
  /* found by it, and by what it changed */
  await window.getByRole('searchbox').fill('client');
  await window.getByText('First cut', { exact: true }).first().waitFor({ state: 'detached' });
  await window.getByRole('searchbox').fill('clip edited');
  await window.getByText('No matching versions').or(window.getByText('For the client').first()).first().waitFor();
  await window.getByRole('searchbox').fill('');
  await press('Rename version');
  assert.equal(await question.getByRole('textbox').inputValue(), 'For the client');
  await question.getByRole('textbox').fill('');
  await press('Save name', question);
  await window.getByRole('heading', { name: 'Saved version', exact: true }).waitFor();
  /* Escape closes the question first, then the window */
  await press('Rename version');
  await question.waitFor();
  await page.keyboard.press('Escape');
  await question.waitFor({ state: 'detached' });
  assert.equal(await window.count(), 1);
  await page.keyboard.press('Escape');
  await window.waitFor({ state: 'detached' });
});

test('deleted versions say how long they stay, come back, and are emptied for good', { timeout: LONG }, async (t) => {
  const { page, window, api, show, press, says, asked, write } = await open(t);
  await write('card.html', card('Two'));
  await api('/save', { message: 'Second cut' });
  await write('card.html', card('Three'));
  await api('/save', { message: 'Third cut' });
  await show();
  await window.getByText('First cut', { exact: true }).first().click();
  await press('Delete version');
  await asked('Delete this version?').getByText('can be recovered for 30 days').waitFor();
  await press('Move to Deleted', asked('Delete this version?'));
  await says('1 version moved to Deleted.');
  await window.getByRole('button', { name: /^Deleted/ }).click();
  await window.getByText('29 days left').waitFor();
  await window.getByText('Kept for 30 days after you delete them, then gone for good.').waitFor();
  await window.getByText('First cut', { exact: true }).first().click();
  await press('Recover');
  await says('1 version is back in the list.');
  await window.getByText('No deleted versions.').waitFor();
  assert.equal(await window.getByRole('button', { name: 'Empty now' }).count(), 0);

  const { versions } = await api('');
  await api('/delete', { commits: versions.filter((v) => v.name !== 'Third cut').map((v) => v.commit) });
  await window.getByText('Second cut', { exact: true }).first().waitFor();
  await press('Empty now');
  const question = asked('Delete these 2 versions for good?');
  await question.waitFor();
  /* Enter leaves things as they are: this one cannot be undone */
  await page.keyboard.press('Enter');
  await question.waitFor({ state: 'detached' });
  assert.equal((await api('?deleted=1')).versions.length, 2);
  await press('Empty now');
  await press('Delete for good', question);
  await says('2 versions are gone for good.');
  assert.equal((await api('?deleted=1')).versions.length, 0);
  assert.deepEqual((await api('')).versions.map((v) => v.name), ['Third cut']);
});

test('a full disk is said before going back, and going on without keeping what is there is the person\'s choice', { timeout: LONG }, async (t) => {
  const { page, window, show, press, says, asked, write, read } = await open(t);
  await write('card.html', card('Two'));
  const sent = [];
  await page.route('**/history/checkout', async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body.discard);
    if (body.discard) return route.continue();
    /* the first time it is the version gone back to there is no room for: nothing to ask */
    return route.fulfill({ status: 507, json: { error: 'full', code: 'room', needs: 5 * 1024 ** 3, free: 1024 ** 3, ...(sent.length > 1 ? { keeping: true } : {}) } });
  });
  await show();
  await window.getByText('First cut', { exact: true }).first().click();
  await press('Restore this version');
  await press('Restore this version', asked('Restore “First cut”?'));
  await page.getByText('Not enough room on the disk: this needs 5.0 GB, and 1.0 GB is free. Make some room and try again.').first().waitFor();
  assert.equal(await asked('Not enough room to keep what you have now').count(), 0);
  await press('Restore this version');
  await press('Restore this version', asked('Restore “First cut”?'));
  const question = asked('Not enough room to keep what you have now');
  await question.getByText('That needs 5.0 GB, and 1.0 GB is free.').waitFor();
  assert.equal(await read('card.html'), card('Two'), 'nothing changed yet');
  await press('Go on without keeping it', question);
  await says('Version restored.');
  assert.equal(await read('card.html'), card('One'));
  assert.deepEqual(sent, [false, false, true]);
});

test('the keys stay in the window: after a button that goes away once pressed, Delete is not the editor\'s', { timeout: LONG }, async (t) => {
  const { page, window, show, press, says, asked, write, read } = await open(t);
  await write('card.html', card('Two'));
  await show();
  const inside = () => page.evaluate(() => {
    const has = document.activeElement;
    return !!has && has !== document.body && !!has.closest('[role="dialog"]') && !has.matches(':disabled');
  });
  const stays = async (when) => {
    for (let i = 0; i < 40 && !(await inside()); i++) await page.waitForTimeout(50);
    assert.equal(await inside(), true, when);
  };
  /* what the page behind would hear */
  await page.evaluate(() => {
    window.heard = [];
    window.addEventListener('keydown', (e) => window.heard.push([e.key, !!e.target.closest?.('[role="dialog"]')]), true);
  });
  await press('Discard all changes');
  await press('Discard all changes', asked('Discard all changes?'));
  await says('Changes discarded.');
  await stays('the changes discarded: their button is gone');
  await press('Undo');
  await says('Undone');
  await stays('taken back: so is Undo');
  await page.keyboard.press('Delete');
  assert.deepEqual(await page.evaluate(() => window.heard.at(-1)), ['Delete', true]);
  assert.equal(await read('film.html'), film(['a', 0, 2], ['b', 2, 4]));
  /* Escape still closes it, and the keys go back where they were */
  await page.keyboard.press('Escape');
  await window.waitFor({ state: 'detached' });
});

test('why versions are not saved on their own is said beside the switch, and why the history cannot be shown in its place', { timeout: LONG }, async (t) => {
  const { page, window, show, press } = await open(t);
  let answer = { autoFailed: 'room' };
  await page.route('**/api/prefs', async (route) => {
    const res = await route.fetch();
    return route.fulfill({ response: res, json: { ...await res.json(), autoVersions: true } });
  });
  await page.route((url) => /\/history$/.test(url.pathname), async (route) => {
    if (answer.code) return route.fulfill({ status: 409, json: { error: 'x', ...answer } });
    const res = await route.fetch();
    return route.fulfill({ response: res, json: { ...await res.json(), ...answer } });
  });
  await show();
  await window.getByRole('alert').getByText('Versions are not being saved by themselves right now. There is not enough room on the disk. It will be tried again.').waitFor();
  answer = { code: 'newer' };
  await page.reload();
  await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'attached' });
  await show();
  await window.getByText('A newer OpenFilm made this project’s version history. Update OpenFilm to use it.').waitFor();
  answer = {};
  await press('Try again');
  await window.getByText('First cut', { exact: true }).first().waitFor();
});

test('in Chinese, each version says what it changed, and those made on their own take one line', { timeout: LONG }, async (t) => {
  const { window, api, first, show, press, says, write } = await open(t, { locale: 'zh-CN' });
  await write('film.html', film(['a', 0, 1], ['b', 2, 4]));
  await write('card.html', card('Two'));
  await api('/checkout', { commit: first });
  await write('film.html', film(['a', 0, 2]));
  await show();
  await window.getByText('还没保存：删了 1 个片段').waitFor();
  await window.getByText('恢复前的内容', { exact: true }).first().waitFor();
  await window.getByText('改了 2 个片段').waitFor();
  await press('保存版本');
  await press('保存版本', window.page().getByRole('dialog', { name: '保存当前版本', exact: true }));
  await says('版本已保存。');
  await window.getByText('没有未保存的改动').first().waitFor();
});
