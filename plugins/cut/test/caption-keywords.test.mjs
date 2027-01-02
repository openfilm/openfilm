import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { readVtt, writeVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('keywords of captions: words pressed and dragged over, the rest picked by the agent, drawn in their color, undone', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-caption-keywords-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  const asked = [];
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Keywords');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#234"><script>window.film={duration:8,width:640,height:360,frame(){}}</script>');
    const file = join(root, 'captions.vtt');
    const lines = ['五官看着都更立体舒展', '这不是我哄你', '减脂最难的从来不是嘴馋'];
    await writeFile(file, writeVtt({ header: 'WEBVTT', notes: [], regions: [], styles: ['STYLE\n::cue { color: #ffffff; }'],
      cues: lines.map((text, i) => ({ id: `c${i + 1}`, start: i * 2, end: i * 2 + 2, settings: '', text })) }));
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [], captions: { src: 'captions.vtt', kind: 'captions' } },
      { clips: [{ id: 'one', src: 'card.html', at: 0, time: [0, 6] }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR,
      askAgent: async (text, _signal, _model, _images, _onText, how) => { asked.push({ text, how }); return '{"1": ["看着"], "3": ["最难的", "不在里面"]}'; } });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 400 } } } } }));
    });
    const track = async () => readVtt(await readFile(file, 'utf8'));
    const until = async (want, why) => {
      let got;
      for (let i = 0; i < 200; i++) { got = (await track()).cues.map((c) => c.text); if (JSON.stringify(got) === JSON.stringify(want)) return; await page.waitForTimeout(50); }
      assert.deepEqual(got, want, why);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id="cue:captions.vtt#c1"]').click({ position: { x: 20, y: 10 } });
    await page.locator('[data-caption-apply-all]').waitFor();
    await page.getByRole('tab', { name: 'Captions', exact: true }).click();
    await page.locator('[data-caption-keywords-mode]').click();
    const unit = (cue, i) => page.locator(`[data-keywords-line="${cue}"] [data-keyword-unit="${i}"]`);

    /* one press, then a drag over the last four */
    await unit('c1', 0).click();
    await until(['<c.em>五</c>官看着都更立体舒展', lines[1], lines[2]], 'a word pressed');
    const [from, to] = [await unit('c1', 6).boundingBox(), await unit('c1', 9).boundingBox()];
    await page.mouse.move(from.x + 8, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(to.x + 8, to.y + 8, { steps: 12 });
    await page.mouse.up();
    const mine = '<c.em>五</c>官看着都更<c.em>立体舒展</c>';
    await until([mine, lines[1], lines[2]], 'words dragged over');
    assert.match((await track()).styles.join('\n'), /::cue\(\.em\) \{ color: #ffd400;? \}/);
    assert.equal(await unit('c1', 9).getAttribute('aria-pressed'), 'true');

    /* drawn so on the picture */
    const drawn = async () => { for (const f of page.frames()) { const c = await f.evaluate(() => { const el = document.querySelector('[data-film-captions] c.em'); return el && getComputedStyle(el).color; }).catch(() => null); if (c) return c; } return null; };
    let color = null;
    for (let i = 0; i < 100 && !color; i++) { color = await drawn(); if (!color) await page.waitForTimeout(100); }
    assert.equal(color, 'rgb(255, 212, 0)');

    /* the agent's: only lines with none, only words that are there, asked at its lightest */
    await page.locator('[data-keywords-auto]').click();
    await until([mine, lines[1], '减脂<c.em>最难的</c>从来不是嘴馋'], 'the agent picked');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].how?.light, true);
    const numbered = lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
    assert.ok(asked[0].text.includes(numbered), 'the prompt includes all three original lines in order');
    assert.equal(await page.locator('[data-keywords-count]').innerText(), '3 marked');

    /* pressed again it is none; all taken off, and undone in one step */
    await unit('c1', 0).click();
    await until(['五官看着都更<c.em>立体舒展</c>', lines[1], '减脂<c.em>最难的</c>从来不是嘴馋'], 'taken off');
    await page.locator('[data-keywords-clear]').click();
    await until(lines, 'all taken off');
    await page.locator('button[aria-label^="Undo"]').first().click();
    await until(['五官看着都更<c.em>立体舒展</c>', lines[1], '减脂<c.em>最难的</c>从来不是嘴馋'], 'undone');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await rm(scratch, { recursive: true, force: true });
  }
});
