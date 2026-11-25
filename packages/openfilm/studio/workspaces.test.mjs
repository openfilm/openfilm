/** Real Studio page: docks, persisted mode profiles, portable layouts and media on the canvas. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';
import { showWorkbench } from './show-workbench.mjs';

const output = process.env.OPENFILM_WORKSPACE_SCREENSHOTS;
/* `plugins`: the person's choices of plugins before Studio starts (prefs.json), Screening got for one */
async function withWorkspace(run, {hasChat=true, clips=[], plugins=null}={}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-workspaces-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Workspace');
    await mkdir(join(root, '.film'), { recursive: true });
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: clips.length ? [{ clips }] : [] }));
    await writeFile(join(root, 'assets', 'sample.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#13b9b2"/></svg>');
    await writeFile(join(root, '.film', 'canvas.json'), JSON.stringify({ nodes: [{ id: 'note', x: 0, y: 0, w: 350, h: 200, text: 'Keep this canvas' }], edges: [] }));
    await mkdir(process.env.OPENFILM_SAVED, { recursive: true });
    await writeFile(join(process.env.OPENFILM_SAVED, 'saved.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');
    if (plugins) { await mkdir(process.env.OPENFILM_SHARED_HOME, { recursive: true }); await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ plugins })); }
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/library', route => route.fulfill({ json: { items: [], groups: {} } }));
    if(hasChat)await page.addInitScript(() => {
      if (window.top !== window) return;
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => state.open && state.bounds ? state.bounds.width : state.open ? Math.max(340, Math.min(state.preferredWidth, innerWidth - 640)) : 0;
      const snapshot = () => ({ ...state, width: width(), assets: { ...state.assets } });
      const place = () => {
        let column = document.getElementById('test-chat');
        if (!column && document.body) { column = document.createElement('aside'); column.id = 'test-chat'; column.dataset.studioHostPanel = ''; column.textContent = 'Conversation stays visible'; document.body.append(column); }
        if (column) { column.hidden = !state.open; column.style.cssText = `position:fixed;${state.bounds ? `left:${state.bounds.left}px;top:${state.bounds.top}px;height:${state.bounds.height}px` : `top:32px;bottom:0;${state.side}:0`};width:${width()}px;background:#1c2024;color:#ddd;z-index:40;padding:20px;box-sizing:border-box`; }
        for (const listener of listeners) listener(snapshot());
      };
      window.openfilmHost = { version: 1, name: 'Test', panel: {
        label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get assets() { return state.assets; },
        setOpen: open => { state.open = open; place(); }, setAssetsOpen: open => { state.assets = { ...state.assets, open }; place(); },
        setBounds: bounds => { state.bounds=bounds;place(); },
        setWidth: width => { state.preferredWidth = width; place(); }, setPlacement: next => { Object.assign(state,next); place(); },
        onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      } };
      addEventListener('DOMContentLoaded', place); addEventListener('resize', place);
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-work-mode="edit"]').waitFor();
    await waitForEditDock(page);
    try { await run(page); assert.deepEqual(errors, []); }
    catch (error) {
      console.error('Workspace failure:', await page.evaluate(() => ({ text: document.body.innerText.slice(-2200), profile: localStorage.getItem('openfilm.workspace.current.v3') })), errors);
      if (output) await page.screenshot({ path: join(output, 'workspace-failure.png') });
      throw error;
    }
  } finally {
    await browser?.close(); await studio?.close();
    for (const [name,value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const library = page => page.locator('[data-workspace-library]');
const menu = page => page.locator('[data-layout-menu]');
async function waitForEditDock(page) {
  /* The shell and viewer mount before the first film frame makes the timeline available. */
  await page.waitForFunction(() => {
    const view = document.querySelector('[data-viewer-pane]')?.getBoundingClientRect();
    const timeline = document.querySelector('[data-workspace-timeline]')?.getBoundingClientRect();
    return view && timeline && timeline.height > 0 && view.bottom <= timeline.top;
  });
}
async function openLayout(page) {
  const layout = menu(page);
  if (!await layout.count()) await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await layout.waitFor();
  return layout;
}
async function closeLayout(page) {
  const layout = menu(page);
  if (await layout.count()) {
    await page.keyboard.press('Escape');
    await layout.waitFor({ state: 'detached' });
  }
}
async function rect(locator) { const value = await locator.boundingBox(); assert.ok(value); return value; }
async function profile(page, mode = 'edit', { hasTree, libraryDock, changedFrom } = {}) {
  await page.waitForFunction(({ mode, hasTree, libraryDock, changedFrom }) => {
    const value = JSON.parse(localStorage.getItem('openfilm.workspace.current.v3') ?? 'null')?.arrangements?.[mode];
    return value && (hasTree === undefined || Boolean(value.tree) === hasTree)
      && (libraryDock === undefined || value.libraryDock === libraryDock)
      && (changedFrom === undefined || JSON.stringify(value) !== changedFrom);
  }, { mode, hasTree, libraryDock, changedFrom });
  return page.evaluate(mode => JSON.parse(localStorage.getItem('openfilm.workspace.current.v3')).arrangements[mode], mode);
}
async function shot(page, name) { if (output) await page.screenshot({ path: join(output,name) }); }

const editor = page => page.locator('[data-workspace-editor]');
test('the clip inspector scrolls within its pane while its tabs stay in place', { timeout: 45_000 }, async () => {
  await withWorkspace(async page => {
    await page.setViewportSize({ width: 1440, height: 620 });
    await page.locator('[data-block-id]').first().click({ position: { x: 20, y: 10 } });
    const inspector = page.locator('[data-workspace-inspector]');
    const tabs = inspector.getByRole('tablist');
    const properties = inspector.getByRole('tabpanel');
    await properties.locator('[data-section="crop"]').waitFor();
    const height = await inspector.evaluate(pane => {
      const body = pane.querySelector('[role="tabpanel"]');
      return { pane: pane.clientHeight, body: body.clientHeight, content: body.scrollHeight };
    });
    assert.ok(height.body < height.pane, `the tabs and scrollable body fit inside the pane: ${JSON.stringify(height)}`);
    assert.ok(height.content > height.body, 'the clip has properties below the visible area');
    const tabBounds = await rect(tabs);
    const bodyBounds = await rect(properties);
    await page.mouse.move(bodyBounds.x + bodyBounds.width / 2, bodyBounds.y + 30);
    await page.mouse.wheel(0, 440);
    await page.waitForFunction(() => document.querySelector('[data-workspace-inspector] [role="tabpanel"]').scrollTop > 50);
    assert.deepEqual(await rect(tabs), tabBounds);
    await page.mouse.wheel(0, -440);
    await page.waitForFunction(() => document.querySelector('[data-workspace-inspector] [role="tabpanel"]').scrollTop === 0);
  }, { hasChat: false, clips: [{ id: 'shot', src: 'assets/sample.svg', time: [0, 4] }] });
});

test('dragging the chat edge with its library open keeps the library and active workspace aligned', { timeout: 45_000 }, async () => {
  await withWorkspace(async page => {
    for (const [mode, panel, delta] of [['edit', '[data-viewer-pane]', 120], ['canvas', '[data-studio-canvas]', 160]]) {
      if (mode === 'canvas') await showWorkbench(page, 'canvas');
      await page.evaluate(() => window.openfilmHost.panel.setAssetsOpen(true));
      await library(page).waitFor();
      await page.waitForFunction(mode => JSON.parse(localStorage.getItem('openfilm.workspace.current.v3'))?.arrangements?.[mode]?.assets, mode);
      const chat = page.locator('#test-chat');
      const start = await rect(chat);
      const seam = await rect(page.getByRole('separator', { name: 'Chat', exact: true }));
      const y = seam.y + 20;
      const x = seam.x + seam.width - 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + delta, y, { steps: 6 });
      const aligned = () => page.waitForFunction(({ width, panel }) => {
        const edge = document.querySelector('#test-chat').getBoundingClientRect().right;
        return Math.abs(edge - width) <= 1
          && Math.abs(document.querySelector('[data-workspace-library]').getBoundingClientRect().right - edge) <= 1
          && Math.abs(document.querySelector(panel).getBoundingClientRect().left - edge) <= 1;
      }, { width: start.width + delta, panel }, { timeout: 3500 });
      await aligned();
      await page.mouse.up();
      await aligned();
      await page.waitForFunction(({ mode, width }) => JSON.parse(localStorage.getItem('openfilm.workspace.current.v3'))?.arrangements?.[mode]?.chatWidth === width, { mode, width: start.width + delta });
    }
    await showWorkbench(page, 'edit');
    await page.waitForFunction(() => document.querySelector('#test-chat').getBoundingClientRect().width === 540
      && document.querySelector('[data-workspace-library]').getBoundingClientRect().width === 540);
  });
});

async function beginEdit(page) { await openLayout(page); await menu(page).getByRole('button',{name:'Edit layout',exact:true}).click(); await editor(page).waitFor(); }
async function dragPanel(page, source, target, edge) {
  const grip=editor(page).locator(`[data-layout-panel=${source}]`);
  const from=await rect(grip),to=await rect(editor(page).locator(`[data-layout-panel=${target}]`));
  const x=edge==='left'?to.x+25:edge==='right'?to.x+to.width-25:to.x+to.width/2;
  const y=edge==='top'?to.y+25:edge==='bottom'?to.y+to.height-25:to.y+to.height/2;
  await page.mouse.move(from.x+from.width*.8,from.y+from.height*.55);await page.mouse.down();
  await page.mouse.move(x,y,{steps:12});
  assert.equal(await page.locator('[data-layout-drop]').getAttribute('data-layout-drop'),`${target}:${edge}`);
  await page.mouse.up();
}

test('normal panels have no new library header and every preset stays in the current work mode', { timeout:60_000 },async()=>{
  await withWorkspace(async page=>{
    assert.equal(await editor(page).count(),0);
    const layout=await openLayout(page);
    await layout.getByText('Edit layouts',{exact:true}).waitFor();
    assert.equal(await layout.getByRole('button',{name:'Canvas',exact:true}).count(),0);
    assert.equal(await layout.getByRole('switch').count(),0);
    for(const preset of ['Library','Focus','Default']) {
      await layout.getByRole('button',{name:preset,exact:true}).click();
      assert.equal(await page.locator('[data-work-mode="edit"]').count(),1);
      assert.equal(await editor(page).count(),0);
      if(preset==='Library') {
        assert.equal(await library(page).isVisible(),true);
        assert.equal(await library(page).getByRole('button',{name:'Dock left',exact:true}).count(),0);
        const nav=await rect(library(page).locator('[data-studio-library] nav').first());
        assert.ok(nav.y-(await rect(library(page))).y<3,'original category navigation starts at the top');
      }
    }
    await closeLayout(page);await showWorkbench(page, 'canvas');
    await page.waitForFunction(()=>document.querySelector('[data-studio-canvas]')?.dataset.canvasReady==='1');
    await openLayout(page);await layout.getByText('Canvas layouts',{exact:true}).waitFor();
    assert.equal(await layout.getByRole('button',{name:'Editing',exact:true}).count(),0);
    for(const preset of ['Library','Focus','Default']){
      await layout.getByRole('button',{name:preset,exact:true}).click();
      assert.equal(await page.locator('[data-work-mode="canvas"]').count(),1);
    }
    await closeLayout(page);
  });
});

test('export progress stays in the title bar as the workspace changes', { timeout: 60_000 }, async () => {
  await withWorkspace(async page => {
    await page.route('**/api/projects/*/exports?view=queue', route => route.fulfill({ json: { exports: [{
      id: 'active', label: 'Wide export', kind: 'video', status: 'running', phase: 'rendering',
      progress: 0.42, phaseProgress: 0.42, framesDone: 42, framesTotal: 100, rate: 30, etaMs: 2000, encoder: 'h264', outputs: [],
    }] } }));
    await page.reload();
    const badge = page.locator('[data-titlebar] [data-export-queue-trigger]');
    const queue = page.locator('[data-export-queue]');
    await badge.waitFor();
    assert.match(await badge.innerText(), /42%/);
    assert.equal(await queue.count(), 0, 'progress does not open an overlay by itself');

    await beginEdit(page);
    await dragPanel(page, 'chat', 'viewer', 'right');
    await editor(page).getByRole('button', { name: 'Done', exact: true }).click();
    for (const mode of ['edit', 'canvas']) {
      await page.locator(`[data-work-mode="${mode}"]`).waitFor();
      await badge.click();
      await queue.getByText('Wide export').waitFor();
      const card = await rect(queue), anchor = await rect(badge);
      assert.ok(card.y >= anchor.y + anchor.height && card.y < 60);
      assert.ok(card.x >= 12 && card.x + card.width <= page.viewportSize().width - 12);
      assert.equal(await queue.getByRole('button', { name: 'Cancel' }).evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), true, 'the chat pane cannot cover the export actions');
      await page.keyboard.press('Escape');
      await queue.waitFor({ state: 'detached' });
      if (mode === 'edit') {
        await page.setViewportSize({ width: 900, height: 640 });
        await showWorkbench(page, 'canvas');
      }
    }
  });
});

test('edit mode moves real panels into nested splits, supports undo and cancel, and never persists a draft', { timeout:60_000 },async()=>{
  await withWorkspace(async page=>{
    const before = await profile(page);
    const viewer = await rect(page.locator('[data-viewer-pane]'));
    await beginEdit(page);
    assert.equal(await page.locator('[data-work-mode="edit"]').isDisabled(),true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>Boolean(document.activeElement?.closest('[data-workspace-editor]'))),true);
    await dragPanel(page,'timeline','viewer','left');
    const timeline=await rect(page.locator('[data-workspace-timeline]')),view=await rect(page.locator('[data-viewer-pane]'));
    assert.ok(timeline.x<view.x);assert.equal(timeline.y,view.y);assert.equal(timeline.height,view.height);
    await editor(page).getByRole('switch',{name:'Library inside chat'}).click();
    await editor(page).locator('[data-layout-palette=library]').click();
    await dragPanel(page,'library','viewer','bottom');
    assert.equal(await library(page).isVisible(),true);
    assert.equal(await editor(page).locator('[data-layout-palette=library]').getAttribute('aria-pressed'),'true');
    await editor(page).getByRole('button',{name:'Hide Inspector',exact:true}).click();
    assert.equal(await page.locator('[data-workspace-inspector]').count(),0);
    await editor(page).getByRole('button',{name:'Undo layout change'}).click();
    assert.equal(await page.locator('[data-workspace-inspector]').count(),1);
    await page.keyboard.press('Meta+z');
    assert.equal(await library(page).isVisible(),true,'undoing movement keeps visibility');
    await page.keyboard.press('Meta+z');
    assert.equal(await library(page).isVisible(),false);
    await editor(page).getByRole('button',{name:'Redo layout change'}).click();
    assert.equal(await library(page).isVisible(),true);
    await editor(page).getByRole('button',{name:'Redo layout change'}).click();
    const seam=page.locator('[data-workspace-seam=""]'),edge=await rect(seam),oldChat=await rect(page.locator('#test-chat'));
    await page.mouse.move(edge.x+edge.width/2,edge.y+100);await page.mouse.down();
    await page.mouse.move(edge.x+50,edge.y+100,{steps:8});
    assert.ok((await rect(page.locator('#test-chat'))).width>oldChat.width+35,'resizing is visible before release');
    await page.mouse.up();
    assert.deepEqual(await profile(page),before,'draft changes never reach persisted profiles');
    await shot(page,'workspace-editor-redesign.png');
    await editor(page).getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal(await editor(page).count(),0);assert.equal(await library(page).isVisible(),false);
    assert.deepEqual(await rect(page.locator('[data-viewer-pane]')),viewer);
    assert.deepEqual(await profile(page),before);
    await beginEdit(page);
    const grip=editor(page).locator('[data-layout-panel=viewer]'),at=await rect(grip);
    await page.mouse.move(at.x+at.width/2,at.y+at.height/2);await page.mouse.down();await page.mouse.move(900,450,{steps:10});
    await page.keyboard.press('Escape');await page.mouse.up();
    assert.equal(await editor(page).count(),1,'Escape cancels the drag before cancelling the edit');
    assert.equal(await library(page).isVisible(),false,'cancelling a panel drag leaves visibility unchanged');
    await page.keyboard.press('Escape');assert.equal(await editor(page).count(),0);
  });
});

test('finished layouts move chat and all panel boundaries, persist and restore independently for edit and canvas', { timeout:60_000 },async()=>{
  await withWorkspace(async page=>{
    await beginEdit(page);
    await editor(page).getByRole('button',{name:'Move Chat',exact:true}).press('ArrowDown');
    await editor(page).getByRole('switch',{name:'Library inside chat'}).click();
    await editor(page).locator('[data-layout-palette=library]').click();
    await editor(page).locator('[data-layout-palette=layers]').click();
    await dragPanel(page,'layers','inspector','top');
    await editor(page).getByRole('button',{name:'Done',exact:true}).click();
    assert.equal(await editor(page).count(),0);
    const chat=await rect(page.locator('#test-chat'));
    assert.equal(chat.x,0);assert.equal(chat.width,1800);assert.equal(chat.y+chat.height,1100);
    const beforeHeight=chat.height, beforeResize=JSON.stringify(await profile(page,'edit',{hasTree:true}));
    await page.locator('[data-workspace-seam=""]').focus();await page.keyboard.press('ArrowDown');
    assert.ok((await rect(page.locator('#test-chat'))).height<beforeHeight,'a split resizes actual native chat bounds');
    const edit=await profile(page,'edit',{hasTree:true,changedFrom:beforeResize});assert.ok(edit.tree);
    await page.reload();await page.locator('[data-work-mode="edit"]').waitFor();
    assert.deepEqual(await profile(page),edit);
    assert.equal((await rect(page.locator('#test-chat'))).width,1800);
    await showWorkbench(page, 'canvas');
    await page.waitForFunction(()=>document.querySelector('[data-studio-canvas]')?.dataset.canvasReady==='1');
    assert.equal(await library(page).isVisible(),false);
    assert.equal((await profile(page,'canvas')).tree,null);
    await beginEdit(page);
    assert.equal(await editor(page).locator('[data-layout-palette]').count(),2);
    await editor(page).getByRole('switch',{name:'Library inside chat'}).click();
    await editor(page).locator('[data-layout-palette=library]').click();
    await editor(page).getByRole('button',{name:'Move Library',exact:true}).press('ArrowUp');
    await editor(page).getByRole('button',{name:'Done',exact:true}).click();
    const canvas=await profile(page,'canvas',{hasTree:true});assert.ok(canvas.tree);
    assert.equal((await rect(library(page))).y,32);
    assert.equal((await rect(library(page))).width,1800);
    assert.equal(await page.locator('.react-flow__node').count(),1);
    await page.waitForFunction(()=>{const node=document.querySelector('.react-flow__node')?.getBoundingClientRect(),canvas=document.querySelector('[data-studio-canvas]')?.getBoundingClientRect();return node&&canvas&&node.left<canvas.right&&node.right>canvas.left&&node.top<canvas.bottom&&node.bottom>canvas.top;});
    await shot(page,'workspace-canvas-redesign.png');
    await showWorkbench(page, 'edit');
    assert.deepEqual(await profile(page),edit);
    assert.equal((await rect(page.locator('#test-chat'))).width,1800);
    assert.deepEqual(await profile(page,'canvas'),canvas);
    await page.setViewportSize({width:980,height:600});
    await page.waitForFunction(() => ['#test-chat','[data-viewer-pane]','[data-workspace-timeline]','[data-workspace-library]'].every(selector => {
      const box=document.querySelector(selector)?.getBoundingClientRect();
      return box && box.left>=0 && box.top>=32 && box.right<=980 && box.bottom<=600;
    }));
    for(const selector of ['#test-chat','[data-viewer-pane]','[data-workspace-timeline]','[data-workspace-library]']){
      const box=await rect(page.locator(selector));assert.ok(box.x>=0&&box.y>=32&&box.x+box.width<=980&&box.y+box.height<=600);
    }
    assert.deepEqual(await profile(page),edit,'compact-window fitting never overwrites the saved tree');
  });
});

test('named layouts keep full split trees through updates, rename, undo deletion, import and export', { timeout:60_000 },async()=>{
  await withWorkspace(async page=>{
    await beginEdit(page);await dragPanel(page,'timeline','viewer','left');
    await editor(page).getByRole('button',{name:'Done',exact:true}).click();
    const layout=await openLayout(page);
    await layout.getByRole('button',{name:'Save current layout',exact:true}).click();
    await layout.getByRole('textbox',{name:'Layout name'}).fill('My edit');await layout.getByRole('button',{name:'Save',exact:true}).click();
    assert.equal(await layout.getByRole('button',{name:'My edit',exact:true}).getAttribute('aria-pressed'),'true');
    await layout.getByRole('button',{name:'Options for My edit'}).click();await layout.getByRole('button',{name:'Rename',exact:true}).click();
    await layout.getByRole('textbox',{name:'Layout name'}).fill('Cutting');await layout.getByRole('button',{name:'Save',exact:true}).click();
    const download=page.waitForEvent('download');await layout.getByRole('button',{name:'Export',exact:true}).click();const exported=await download;
    await layout.getByRole('button',{name:'Options for Cutting'}).click();await layout.getByRole('button',{name:'Delete',exact:true}).click();
    await layout.getByRole('button',{name:'Undo delete',exact:true}).click();
    await layout.getByRole('button',{name:'Focus',exact:true}).click();await layout.getByRole('button',{name:'Cutting',exact:true}).click();
    assert.equal(await layout.getByRole('button',{name:'Cutting',exact:true}).getAttribute('aria-pressed'),'true');
    await layout.locator('input[type=file]').setInputFiles(await exported.path());
    assert.equal(await layout.getByRole('button',{name:'Cutting',exact:true}).count(),1);
    await shot(page,'workspace-menu-redesign.png');
    await closeLayout(page);
    assert.ok((await rect(page.locator('[data-workspace-timeline]'))).x<(await rect(page.locator('[data-viewer-pane]'))).x);
  });
});

test('library placement is a reversible separate switch and visibility never changes placement', {timeout:60_000},async()=>{
  await withWorkspace(async page=>{
    for(const mode of ['edit','canvas']){
      if(mode==='canvas'){await showWorkbench(page, 'canvas');await page.waitForFunction(()=>document.querySelector('[data-studio-canvas]')?.dataset.canvasReady==='1');}
      await beginEdit(page);
      const visibility=editor(page).locator('[data-layout-palette=library]'),inside=editor(page).getByRole('switch',{name:'Library inside chat'});
      assert.equal(await inside.getAttribute('aria-checked'),'true');
      assert.equal(await editor(page).locator('[data-layout-palette] .lucide-grip-vertical').count(),0,'visibility controls are not drag handles');
      const row=await rect(editor(page).locator('[data-layout-integration]')),chips=await rect(editor(page).locator('[aria-label="Visible panels"]'));
      assert.ok(row.y>=chips.y+chips.height,'placement occupies its own row');
      await visibility.click();assert.equal(await library(page).isVisible(),true);assert.equal(await visibility.getAttribute('aria-pressed'),'true');
      assert.equal(await inside.getAttribute('aria-checked'),'true');
      await visibility.click();assert.equal(await library(page).isVisible(),false);assert.equal(await inside.getAttribute('aria-checked'),'true');
      await inside.click();assert.equal(await library(page).isVisible(),false,'placement does not force a hidden library open');
      await visibility.click();
      const outside=await rect(library(page));
      for(let i=0;i<3;i++){
        await inside.click();assert.equal(await inside.getAttribute('aria-checked'),'true');
        assert.equal(await library(page).isVisible(),true);assert.equal(await visibility.getAttribute('aria-pressed'),'true');
        assert.equal(await editor(page).locator('[data-layout-panel=library]').count(),0,'inside chat is not a separate dock');
        await visibility.click();assert.equal(await library(page).isVisible(),false);
        await visibility.click();assert.equal(await library(page).isVisible(),true);
        await inside.click();assert.equal(await inside.getAttribute('aria-checked'),'false');
        assert.deepEqual(await rect(library(page)),outside,'turning placement off restores the independent slot');
      }
      await editor(page).getByRole('button',{name:'Done',exact:true}).click();
      assert.equal((await profile(page,mode,{libraryDock:'left'})).libraryDock,'left');
      await beginEdit(page);assert.equal(await editor(page).getByRole('switch',{name:'Library inside chat'}).getAttribute('aria-checked'),'false');
      await editor(page).getByRole('button',{name:'Done',exact:true}).click();
    }
  });
});

test('preset thumbnail panel bounds match actual panels at the current window size, mode and host', { timeout: 90_000 }, async () => {
  const selectors = {
    chat: '#test-chat', viewer: '[data-viewer-pane]', canvas: '[data-studio-canvas]', library: '[data-workspace-library]',
    inspector: '[data-workspace-inspector]', layers: '[data-workspace-layers]', timeline: '[data-workspace-timeline]',
  };
  for (const hasChat of [true, false]) await withWorkspace(async page => {
    for (const viewport of [{ width: 1800, height: 1100 }, { width: 1000, height: 700 }]) {
      await page.setViewportSize(viewport);
      for (const mode of ['edit', 'canvas']) {
        await showWorkbench(page, mode);
        if (mode === 'edit') await waitForEditDock(page);
        else await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
        const layout = await openLayout(page);
        await layout.getByText(mode === 'edit' ? 'Edit layouts' : 'Canvas layouts', { exact: true }).waitFor();
        for (const preset of ['Default', 'Library', 'Focus']) {
          await layout.getByRole('button', { name: preset, exact: true }).click();
          const button = layout.getByRole('button', { name: preset, exact: true, pressed: true });
          const viewBox = `0 0 ${viewport.width} ${viewport.height}`;
          const svg = button.locator(`[data-workspace-preview][viewBox="${viewBox}"]`);
          await svg.waitFor();
          /* Measure a single render of the thumbnail and the real panels. Shell geometry can update after a preset or resize. */
          const context = { preset, viewBox, mode, hasChat, selectors };
          const settled = await page.waitForFunction(({ preset, viewBox, mode, hasChat, selectors }) => {
            const svg = document.querySelector(`[data-layout-menu] button[aria-label="${preset}"][aria-pressed="true"] [data-workspace-preview]`);
            if (svg?.getAttribute('viewBox') !== viewBox) return false;
            const preview = new Map([...svg.querySelectorAll('[data-preview-panel]')].map(panel => [panel.dataset.previewPanel, panel]));
            if (preview.has('chat') !== (hasChat && preset !== 'Focus') || preview.has('library') !== (preset === 'Library')) return false;
            if (!preview.has(mode === 'edit' ? 'viewer' : 'canvas') || (mode === 'edit' && !preview.has('timeline'))) return false;
            return Object.entries(selectors).every(([panel, selector]) => {
              const node = document.querySelector(selector);
              const box = node?.getBoundingClientRect();
              const visible = box && box.width > 0 && box.height > 0 && !node.closest('[inert]') && getComputedStyle(node).visibility === 'visible';
              const expected = preview.get(panel);
              return expected ? visible && ['x', 'y', 'width', 'height'].every(key => Math.abs(box[key] - Number(expected.getAttribute(key))) <= 2) : !visible;
            });
          }, context).catch(error => { throw new Error(`Preset panels did not match: ${mode}/${preset}/${hasChat}/${viewport.width}`, { cause: error }); });
          await settled.dispose();
        }
        await closeLayout(page);
      }
    }
  }, { hasChat });
});

test('Screening picked over the canvas is shown, the canvas kept under it', {timeout:60_000},async()=>{
  await withWorkspace(async page=>{
    await showWorkbench(page, 'canvas');
    await showWorkbench(page, 'screening');
    const screening = page.locator('[data-screening]');
    await screening.waitFor();
    const shown = await rect(screening);
    assert.ok(shown.width > 400 && shown.height > 300, `Screening is laid out (${shown.width}×${shown.height})`);
    /* the canvas stays the one left for the project, under Screening, and comes back when picked */
    await showWorkbench(page, 'canvas');
    await page.locator('[data-workspace-canvas]:not([inert])').waitFor();
  }, { plugins: { screening: true } });
});
