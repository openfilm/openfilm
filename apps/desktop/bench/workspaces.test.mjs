/** A throwaway desktop instance verifies the native chat and independent library together. No model request. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { chromium, _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { readSessions, saveSessions, saveTurn } from '../src/chat-store.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';
import { DESKTOP, benchDir, inStudio, launch, prepare, quit, waitForCdp } from './app.mjs';

async function until(read, ms = 30_000) {
  const end = Date.now()+ms;
  while (Date.now()<end) { const result = await read().catch(()=>null); if (result) return result; await new Promise(done=>setTimeout(done,100)); }
  throw new Error('Timed out waiting for desktop workspace');
}
async function port() { const server = createServer(); await new Promise(done=>server.listen(0,'127.0.0.1',done)); const value=server.address().port; await new Promise(done=>server.close(done)); return value; }

async function chooseMode(page, mode) {
  const tab = page.locator(`[data-titlebar] [data-workbench-tab="${mode}"]`);
  if (await tab.count()) await tab.click();
  else {
    await page.locator('[data-titlebar] [data-add-workbench]').click();
    await page.locator('[data-new-workbench-page]').locator(`[data-mode-option="${mode}"]`).click();
  }
  await page.locator(`[data-titlebar] [data-workbench-tab="${mode}"][aria-selected="true"]`).waitFor();
}

async function openSidebar(page) {
  await page.bringToFront();
  const sidebar = page.locator('[data-project-sidebar]');
  if (await sidebar.isVisible()) return sidebar;
  // Down opens a temporary preview. Clicking pins the sidebar.
  await page.locator('[data-project-sidebar-trigger]').first().press('ArrowDown');
  await sidebar.waitFor();
  return sidebar;
}

async function showProjects(page) {
  const sidebar = await openSidebar(page);
  await sidebar.locator('[data-navigation-page="projects"]').click();
  await page.locator('[data-projects-page] [data-project-browser]').waitFor();
}

async function closeSidebar(page) {
  const sidebar = page.locator('[data-project-sidebar]');
  await page.mouse.move(700, 22);
  if (await sidebar.isVisible()) await page.keyboard.press('Escape');
  await sidebar.waitFor({ state: 'hidden' });
}

/** Check the painted frame with the chat docked on either side of the editor. */
async function assertDarkChatFrame(page) {
  // Measure the resting divider after the keyboard resize check.
  await page.locator('[data-add-workbench]').focus();
  const selected = page.locator('[data-workbench-tabs] [aria-selected="true"]');
  await selected.hover();
  const chat = await page.locator('#of-chat').boundingBox();
  const width = await page.evaluate(() => innerWidth);
  const onLeft = chat.x === 0;
  const edge = Math.round(onLeft ? chat.x + chat.width - 1 : chat.x);
  const chatX = Math.round(chat.x + chat.width * 0.7);
  const editorX = Math.round(onLeft ? (edge + width) / 2 : edge / 2);
  const tabList = await page.locator('[data-workbench-tabs] [role=tablist]').boundingBox();
  const firstEdge = Math.round(tabList.x);
  const tab = await selected.boundingBox();
  const tabX = Math.round(tab.x + 4);
  const bottom = chat.y - 1;
  const png = await page.screenshot({ scale: 'css', clip: { x: 0, y: 0, width, height: chat.y + 4 } });
  const colors = await page.evaluate(async ({ data, samples }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return samples.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3));
  }, { data: png.toString('base64'), samples: [
    [chatX, bottom - 1], [chatX, bottom], [chatX, bottom + 1], [chatX, bottom + 2],
    [editorX, bottom - 1], [editorX, bottom], [editorX, bottom + 1],
    [edge - 1, 2], [edge, 2], [edge + 1, 2],
    [edge - 1, bottom + 3], [edge, bottom + 3], [edge + 1, bottom + 3],
    [tabX, bottom - 1], [tabX, bottom], [tabX, bottom + 1],
    [firstEdge, 2], [firstEdge + 1, 2],
  ] });
  const surface = [25, 25, 25], bar = [32, 32, 32], line = [53, 53, 53];
  assert.deepEqual(colors.slice(0, 4), [bar, line, surface, surface], 'one line under the chat header');
  assert.deepEqual(colors.slice(4, 7), [bar, line, surface], 'one line under the editor header');
  assert.deepEqual(colors.slice(13, 16), [surface, surface, surface], 'the selected tab joins the workbench without a rule');
  assert.deepEqual(colors.slice(16), [surface, surface], 'the selected first tab has no extra leading rule');
  for (const [offset, label] of [[7, 'between titles'], [10, 'between panels']]) {
    assert.notDeepEqual(colors[offset], line, label);
    assert.deepEqual(colors[offset + 1], line, label);
    assert.notDeepEqual(colors[offset + 2], line, label);
  }
}

async function checkNavigation(page, chat, output) {
  const titlebar = page.locator('[data-titlebar]');
  const header = titlebar.locator('[data-chat-header]');
  const title = header.locator('[data-conversation-title] button');
  const trigger = page.locator('[data-project-sidebar-trigger]').first();
  const sidebar = page.locator('[data-project-sidebar]');
  const navigator = sidebar.locator('[data-project-navigator]');
  const popup = page.locator('[data-conversation-menu]');
  const edit = titlebar.locator('[data-workbench-tab="cut"]');
  const canvas = titlebar.locator('[data-workbench-tab="canvas"]');
  const actions = titlebar.locator('[data-workbench-actions]');
  const cutSettings = actions.locator('[data-plugin-settings="cut"]');
  const disclosure = navigator.locator('[data-project-tab] [data-navigation-project]').first();
  const currentProject = page.url();
  await title.waitFor();
  await page.locator('[data-viewer-pane]').waitFor();
  assert.equal(await edit.getAttribute('aria-selected'), 'true');
  assert.equal(await sidebar.isVisible(), false);
  /* Cut's layout menu once: its presets, Edit layout and the saved ones */
  assert.equal(await header.locator('[data-layout-trigger]').count() + await actions.locator('[data-layout-trigger][aria-haspopup="dialog"]').count(), 1);
  await cutSettings.waitFor();
  assert.deepEqual(await edit.evaluate(tab => {
    const style = getComputedStyle(tab.parentElement);
    return [style.minWidth, style.borderRadius];
  }), ['120px', '0px'], 'workbench tabs use the v0.4.1 shape and minimum width');
  const titleStart = (await title.boundingBox()).x;
  const divider = chat.getByRole('separator', { name: 'Resize the chat' });
  for (const key of [null, 'ArrowRight', 'ArrowLeft']) {
    if (key) await divider.press(key);
    const [bar, conversation] = await Promise.all([titlebar.boundingBox(), chat.boundingBox()]);
    assert.equal(bar.height, 36);
    assert.equal(conversation.x, 0);
    assert.equal(conversation.y, bar.y + bar.height);
    const [left, label, control] = await Promise.all([header, title, cutSettings].map(item => item.boundingBox()));
    assert.ok(label.x === titleStart && label.x + label.width <= left.x + left.width, 'the title stays aligned at the left while the chat resizes');
    assert.ok(control.x >= left.x + left.width, 'Cut settings belongs to the editor header');
  }
  const original = await chat.boundingBox();
  const viewer = page.locator('[data-viewer-pane]');
  const originalViewer = await viewer.boundingBox();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await assertDarkChatFrame(page);
  await openSidebar(page);
  assert.equal(await sidebar.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(32, 32, 32)');
  const saved = navigator.locator('[data-navigation-session="storyboard"]');
  if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  await saved.hover();
  assert.equal(await saved.getAttribute('aria-current'), 'page');
  await page.waitForFunction(() => {
    const box = document.querySelector('[data-project-sidebar]')?.getBoundingClientRect();
    return box && box.x === 0 && box.y === 0 && box.width === 224 && box.bottom === innerHeight;
  });
  assert.deepEqual(await chat.boundingBox(), original, 'previewing the sidebar keeps the conversation in place');
  assert.deepEqual(await viewer.boundingBox(), originalViewer, 'previewing the sidebar keeps the editor in place');
  if (output) await page.screenshot({ path: join(output, 'desktop-project-sidebar.png') });
  await edit.hover();
  await sidebar.waitFor({ state: 'hidden' });

  // Clicking a preview gives navigation its own column, and leaving it keeps it docked.
  await openSidebar(page);
  await trigger.click();
  const dockedSidebar = page.locator('[data-project-sidebar][data-docked]');
  await dockedSidebar.waitFor();
  const sidebarBox = await dockedSidebar.boundingBox();
  const dockedChat = await chat.boundingBox();
  assert.equal(dockedChat.x, sidebarBox.x + sidebarBox.width);
  assert.equal((await header.boundingBox()).x, dockedChat.x);
  assert.ok((await viewer.boundingBox()).x >= dockedChat.x + dockedChat.width);
  await edit.click();
  assert.equal(await dockedSidebar.isVisible(), true);
  if (output) await page.screenshot({ path: join(output, 'desktop-project-sidebar-docked.png') });

  await titlebar.locator('[data-add-workbench]').click();
  const chooser = page.locator('[data-new-workbench-page]');
  await chooser.waitFor();
  assert.equal((await chooser.boundingBox()).x, dockedChat.x + dockedChat.width);
  await chooser.locator('[data-mode-option="cut"]').click();
  assert.deepEqual(await chat.boundingBox(), dockedChat);
  assert.equal(await dockedSidebar.isVisible(), true);

  await trigger.click();
  await sidebar.waitFor({ state: 'hidden' });
  assert.deepEqual(await chat.boundingBox(), original, 'undocking restores the previous conversation bounds');
  assert.deepEqual(await viewer.boundingBox(), originalViewer, 'undocking restores the editor bounds');

  await trigger.click();
  await dockedSidebar.waitFor();
  await trigger.click();
  await sidebar.waitFor({ state: 'hidden' });
  const button = await trigger.boundingBox();
  await page.mouse.move(button.x + 3, button.y + button.height / 2);
  // Keep the pointer in the trigger past the hover delay after an explicit close.
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(await sidebar.isVisible(), false, 'the preview does not reopen under the stationary pointer');

  // ⌘K opens the search, a palette over the workspace.
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.locator('[data-search-palette]').getByRole('combobox');
  await search.fill('Work');
  await page.getByRole('option').filter({ hasText: 'Workspace' }).first().waitFor();
  await search.press('Escape');
  await search.waitFor({ state: 'hidden' });
  await trigger.press('ArrowDown');
  await navigator.waitFor();
  await page.keyboard.press('Escape');
  await sidebar.waitFor({ state: 'hidden' });

  await openSidebar(page);
  const account = sidebar.locator('[data-account-trigger]');
  assert.ok((await account.boundingBox()).y > original.height * .75);
  await account.click();
  const accountMenu = page.locator('[data-app-menu]');
  await accountMenu.waitFor();
  await page.keyboard.press('Escape');
  await accountMenu.waitFor({ state: 'hidden' });
  await closeSidebar(page);

  await cutSettings.click();
  const settings = page.getByRole('dialog', { name: 'Cut settings' });
  assert.equal(await settings.getByRole('button', { name: 'Layout', exact: true }).count(), 0);
  await settings.getByRole('button', { name: 'Developer', exact: true }).click();
  await settings.getByRole('switch', { name: 'Show playback stats' }).waitFor();
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'hidden' });

  await title.click();
  assert.equal(await popup.isVisible(), false);
  const name = header.getByRole('textbox', { name: 'Rename' });
  await name.fill('Discard this rename');
  await name.press('Escape');
  await header.getByRole('button', { name: 'Storyboard', exact: true }).waitFor();

  await openSidebar(page);
  if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  await navigator.locator('[data-navigation-session="rough-cut"]').click();
  await sidebar.waitFor({ state: 'hidden' });
  await header.locator('[data-conversation-title="rough-cut"]').waitFor();
  await title.click();
  await name.fill('Rough cut updated');
  await name.press('Enter');
  await header.getByRole('button', { name: 'Rough cut updated' }).waitFor();

  // Projects stays open when picked twice. More on Home opens the community films.
  await showProjects(page);
  assert.equal(await page.getByRole('dialog').count(), 0, 'projects are managed in the main window');
  await showProjects(page);
  await openSidebar(page);
  assert.equal(await navigator.locator('[data-navigation-page="community"]').count(), 0);
  await navigator.locator('[data-navigation-page="home"]').click();
  await page.locator('[data-home-inspiration] [data-inspiration-browse]').click();
  await page.locator('[data-community-films]').waitFor();
  await openSidebar(page);
  await navigator.locator('[data-navigation-session="rough-cut"]').click();
  await page.locator('[data-side-page-host]').waitFor({ state: 'detached' });

  // Creating a blank project opens its own view. Closing it restores the original conversation.
  await showProjects(page);
  await page.locator('[data-projects-new] [data-start="new"]').click();
  const opened = await until(async () => page.context().pages().find(p => p.url() !== currentProject && /\/projects\//.test(p.url())));
  await opened.locator('[data-titlebar] [data-workbench-tab="cut"][aria-selected="true"]').waitFor();
  // Until the new view is raised the pointer still belongs to the previous page.
  await opened.waitForFunction(() => document.hasFocus());
  const otherSidebar = await openSidebar(opened);
  const openedId = new URL(opened.url()).pathname.split('/').pop();
  await otherSidebar.locator(`[data-navigation-project="${openedId}"]`).hover();
  await otherSidebar.locator(`[data-project-more="${openedId}"]`).click();
  await opened.getByRole('menuitem', { name: 'Remove project', exact: true }).click();
  await until(async () => opened.isClosed());
  await openSidebar(page);
  await navigator.locator(`[data-navigation-project="${openedId}"]`).waitFor({ state: 'detached' });
  await navigator.locator('[data-navigation-session="rough-cut"][aria-current="page"]').waitFor();
  await closeSidebar(page);
  await header.locator('[data-conversation-title="rough-cut"]').waitFor();
  const closeCanvas = titlebar.locator('[data-close-workbench="canvas"]');
  const selectedEdit = titlebar.locator('[data-workbench-tab="cut"][aria-selected="true"]');
  await divider.press('ArrowRight');
  const resized = await chat.boundingBox();
  assert.ok(resized.width > original.width);
  const add = titlebar.locator('[data-add-workbench]');
  const newTab = titlebar.locator('[data-new-workbench-tab]');
  const picker = page.locator('[data-new-workbench-page]');
  await add.click();
  await picker.waitFor();
  assert.equal(await newTab.getAttribute('aria-selected'), 'true');
  assert.equal(await edit.getAttribute('aria-selected'), 'false');
  assert.deepEqual(await chat.boundingBox(), resized, 'the picker keeps the resized conversation in place');
  await edit.click();
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await newTab.getAttribute('aria-selected'), 'false');
  await newTab.click();
  await picker.waitFor();
  await page.keyboard.press('Escape');
  await newTab.waitFor({ state: 'detached' });
  await selectedEdit.waitFor();

  await add.click();
  await picker.locator('[data-mode-option="cut"]').click();
  await newTab.waitFor({ state: 'detached' });
  assert.equal(await edit.count(), 1, 'choosing an open workbench reuses its tab');

  await chooseMode(page, 'canvas');
  await newTab.waitFor({ state: 'detached' });
  await page.locator('[data-studio-canvas]').waitFor();
  assert.deepEqual(await chat.boundingBox(), resized, 'opening another editor keeps the resized conversation in place');
  assert.equal((await header.boundingBox()).width, resized.width);
  assert.equal(await edit.getAttribute('aria-selected'), 'false');
  if (output) await page.screenshot({ path: join(output, 'workspace-canvas-tabs.png') });

  // Closing an inactive tab leaves the selection alone, and closing the active tab returns to its neighbor.
  await divider.press('ArrowRight');
  const canvasSize = await chat.boundingBox();
  await chooseMode(page, 'cut');
  assert.deepEqual(await chat.boundingBox(), canvasSize, 'dragging or resizing in Canvas carries back to Edit');
  await divider.press('ArrowLeft');
  await divider.press('ArrowLeft');
  await canvas.hover();
  await closeCanvas.click();
  await canvas.waitFor({ state: 'detached' });
  await selectedEdit.waitFor();
  await chooseMode(page, 'canvas');
  await canvas.hover();
  await closeCanvas.click();
  await canvas.waitFor({ state: 'detached' });
  await selectedEdit.waitFor();
  assert.deepEqual(await chat.boundingBox(), original);
  // The last editor closes too: the new tab is left, alone, and the editor picked there has its tab again.
  await edit.hover();
  await titlebar.locator('[data-close-workbench="cut"]').click();
  await picker.waitFor();
  assert.equal(await edit.count(), 0);
  assert.equal(await titlebar.locator('[data-close-new-workbench]').isDisabled(), true, 'the new tab alone cannot be closed');
  await picker.locator('[data-mode-option="cut"]').click();
  await newTab.waitFor({ state: 'detached' });
  await selectedEdit.waitFor();

  await chooseMode(page, 'canvas');
  await add.click();
  await canvas.hover();
  await closeCanvas.click();
  await canvas.waitFor({ state: 'detached' });
  assert.equal(await newTab.getAttribute('aria-selected'), 'true', 'closing a background editor keeps the picker open');
  await titlebar.locator('[data-close-new-workbench]').click();
  await selectedEdit.waitFor();
  assert.deepEqual(await chat.boundingBox(), original);
  if (output) await page.screenshot({ path: join(output, 'workspace-editor-tabs.png') });
}

/** Pixel-check adjacent pane edges, with panel contents hidden to distinguish chrome from film imagery. */
async function assertThinSeams(page,label) {
  const samples=await page.evaluate(()=>{
    const selectors={chat:'#of-chat',library:'[data-workspace-library]',viewer:'[data-viewer-pane]',layers:'[data-workspace-layers]',inspector:'[data-workspace-inspector]',timeline:'[data-workspace-timeline]',canvas:'[data-studio-canvas]'};
    const panes=Object.entries(selectors).flatMap(([name,selector])=>{const el=document.querySelector(selector);if(!el?.checkVisibility({checkVisibilityCSS:true}))return[];const r=el.getBoundingClientRect();return[{name,x:r.left,y:r.top,width:r.width,height:r.height}];});
    const nativeBounds=document.getElementById('of-chat')?.hasAttribute('data-workspace-bounds');
    const bands=[];
    for(let i=0;i<panes.length;i++)for(let j=i+1;j<panes.length;j++){
      const a=panes[i],b=panes[j],[left,right]=a.x<=b.x?[a,b]:[b,a],[top,bottom]=a.y<=b.y?[a,b]:[b,a];
      const overlapY=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
      const overlapX=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x);
      if(Math.abs(left.x+left.width+1-right.x)<.01&&overlapY>20)bands.push({name:`${left.name}|${right.name}`,vertical:true,x:Math.round(left.x+left.width),y:Math.floor(Math.max(a.y,b.y)+overlapY*.47)});
      const isColumn = pane => pane.name === 'chat' || pane.name === 'library';
      if (!nativeBounds && Math.abs(left.x + left.width - right.x) < .01 && overlapY > 20 && (isColumn(left) || isColumn(right))) {
        bands.push({name: `${left.name}|${right.name}`, frame: true, vertical: true,
          x: Math.round(isColumn(left) ? left.x + left.width - 1 : right.x), y: Math.floor(Math.max(a.y,b.y) + overlapY * .47)});
      }
      if (top.name === 'library' && bottom.name === 'chat' && Math.abs(top.y + top.height - bottom.y) < .01 && overlapX > 20) {
        bands.push({name: 'library/chat', frame: true, vertical: false, x: Math.floor(top.x + overlapX * .47), y: Math.round(bottom.y - 1)});
      }
      if(Math.abs(top.y+top.height+1-bottom.y)<.01&&overlapX>20)bands.push({name:`${top.name}/${bottom.name}`,vertical:false,x:Math.floor(Math.max(a.x,b.x)+overlapX*.47),y:Math.round(top.y+top.height)});
    }
    const style=document.createElement('style');style.id='divider-pixel-fixture';
    const all=Object.values(selectors).join(',');
    style.textContent=`${all}{background:rgb(70,80,90)!important;box-shadow:none!important;} ${Object.values(selectors).map(selector=>`${selector} > *`).join(',')}{visibility:hidden!important;} .workspace-resize-handle{visibility:visible!important;}`;
    document.head.append(style);
    const theme = getComputedStyle(document.documentElement);
    return {bands, panes, color: theme.getPropertyValue('--dock-line').trim(), frame: theme.getPropertyValue('--frame-line').trim()};
  });
  try {
    assert.ok(samples.bands.length>=2,`${label}: multiple boundaries are exercised`);
    await page.locator('[data-titlebar] [data-add-workbench]').focus();await page.mouse.move(800,16);
    const read=async()=>{
      const png=await page.screenshot({scale:'css'});
      return page.evaluate(async({data,bands,color,frame})=>{
        const img=new Image();img.src=`data:image/png;base64,${data}`;await img.decode();
        const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d');
        const rgba = value => { ctx.fillStyle=value; ctx.fillRect(0,0,1,1); return [...ctx.getImageData(0,0,1,1).data]; };
        const line=rgba(color), frameLine=rgba(frame);
        ctx.drawImage(img,0,0);
        return {line,frameLine,bands:bands.map(b=>({...b,pixels:Array.from({length:7},(_,i)=>[...ctx.getImageData(b.x+(b.vertical?i-3:0),b.y+(b.vertical?0:i-3),1,1).data])}))};
      },{data:png.toString('base64'),...samples});
    };
    const check = result => {
      for (const band of result.bands) {
        const line = band.frame ? result.frameLine : result.line;
        for (let i = 0; i < 7; i++) {
          assert.deepEqual(band.pixels[i], i === 3 ? line : [70, 80, 90, 255],
            `${label} ${band.name}: expected a single-pixel divider at (${band.x}, ${band.y}), offset ${i - 3}; panes ${JSON.stringify(samples.panes)}`);
        }
      }
    };
    check(await read());
    // The enlarged drag target must stay invisible even when hovered.
    await page.mouse.move(samples.bands[0].x,samples.bands[0].y);check(await read());
  } finally {await page.evaluate(()=>document.getElementById('divider-pixel-fixture')?.remove());}
}

test('desktop sidebar folds, reorders and returns pinned chats, and shows reply toolbars on hover', { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'of-desktop-pinned-'));
  let app, browser;
  try {
    prepare(dir);
    const first = join(dir, 'projects', 'First film');
    const second = join(dir, 'Second film');
    const stamp = new Date().toISOString();
    const saved = (id, title, flags = {}) => ({ id, title, turns: 1, createdAt: stamp, updatedAt: stamp, ...flags });
    for (const [root, sessions] of [
      [first, [saved('storyboard', 'Storyboard', { turns: 2 }), saved('notes', 'Notes')]],
      [second, [saved('rough-cut', 'Rough cut', { pinned: true }), saved('old-take', 'Old take', { pinned: true, archived: true })]],
    ]) {
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
      saveSessions(root, { last: sessions[0].id, sessions });
    }
    for (const [index, label] of ['Earlier', 'Latest'].entries()) {
      const createdAt = new Date(Date.parse(stamp) - (2 - index) * 5000).toISOString();
      saveTurn(first, {
        turn: { id: `local:sidebar-${index}`, sessionId: 'storyboard', prompt: `${label} prompt.`, status: 'ready', createdAt, updatedAt: createdAt },
        items: [{ id: 'reply', kind: 'text', text: `${label} reply.` }],
      });
    }
    app = await launch({ dir, cdpPort: await port() });
    await waitForCdp(app.cdp);
    browser = await chromium.connectOverCDP(app.cdp);
    const context = browser.contexts()[0];
    await context.addInitScript(() => localStorage.setItem('openfilm.language', 'en'));
    const run = await until(async () => JSON.parse(await readFile(join(dir, 'home', 'run.json'), 'utf8')));
    /* Switch once from the home page. inStudio would force Studio again when Chat loads its preview frames. */
    const home = await until(async () => context.pages().find(page => page.url().startsWith(run.origin)));
    /* `prepare` leaves the window's settings of someone who used the app before: the welcome is not for them */
    await home.locator('[data-chat-home-page]').waitFor();
    assert.equal(await home.locator('[data-first]').count(), 0);
    await home.locator('[data-app-mode-option="studio"]').click();
    await home.locator('[data-app-mode="studio"]').waitFor();
    const checkStart = async pane => {
      const prompt = pane.locator('[data-prompt-shell]');
      await prompt.waitFor();
      await until(async () => pane.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const card = element.querySelector('[data-prompt-shell]').getBoundingClientRect();
        return bounds.y === 0 && Math.abs(bounds.bottom - innerHeight) < 1 &&
          !document.querySelector('[data-chat-header]') &&
          Math.abs(card.y + card.height / 2 - bounds.height / 2) < bounds.height * 0.1;
      }), 3000);
      await until(async () => pane.locator('[data-prompt-editor]').evaluate(editor => editor === document.activeElement), 3000);
    };
    /* with no project, New is the page a film is begun on */
    await home.locator('[data-chat-home-page] [data-chat-home-composer]').waitFor();
    assert.equal(await home.locator('[data-navigation-page="home"]').getAttribute('aria-current'), 'page');
    await home.locator('[data-project-sidebar-trigger]').first().click();
    await home.locator('[data-project-sidebar][data-docked]').waitFor({ state: 'hidden' });
    const register = async root => {
      const response = await fetch(`${run.origin}/api/projects`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
        body: JSON.stringify({ path: root, create: false }),
      });
      assert.equal(response.ok, true);
      return (await response.json()).project.id;
    };
    const firstId = await register(first);
    await home.waitForFunction(() => window.openfilmNative?.tabs);
    await home.evaluate(id => window.openfilmNative.tabs.open(id), firstId);
    const page = await until(async () => context.pages().find(page => new URL(page.url()).pathname === `/projects/${firstId}`));

    page.setDefaultTimeout(8000);
    await page.locator('[data-chat-header] [data-conversation-title="storyboard"]').waitFor();
    assert.equal(await page.evaluate(async () => (await window.openfilmHost.developer.get()).logs), false);
    const opacity = locator => locator.evaluate(element => getComputedStyle(element).opacity);
    const earlierReply = page.getByText('Earlier reply.', { exact: true });
    const latestReply = page.getByText('Latest reply.', { exact: true });
    await latestReply.waitFor();
    const earlierToolbar = page.locator('[data-turn-footer]').first();
    const latestToolbar = page.locator('[data-turn-footer]').last();
    const composer = page.locator('[data-prompt-editor]');
    for (const [reply, toolbar] of [[earlierReply, earlierToolbar], [latestReply, latestToolbar]]) {
      await composer.hover();
      await until(async () => (await opacity(toolbar)) === '0', 2000);
      await reply.hover();
      await until(async () => (await opacity(toolbar)) === '1', 2000);
      await composer.hover();
      await until(async () => (await opacity(toolbar)) === '0', 2000);
    }

    const secondId = await register(second);
    const openProjects = () => page.evaluate(async () => (await window.openfilmNative.tabs.list()).tabs.map(tab => tab.projectId));
    const openBefore = await openProjects();
    assert.ok(!openBefore.includes(secondId), 'the second project has no open tab');
    const trigger = page.locator('[data-project-sidebar-trigger]').first();
    await trigger.click();
    const sidebar = page.locator('[data-project-sidebar][data-docked]');
    const pinned = sidebar.getByRole('region', { name: 'Pinned' });
    const pinnedToggle = pinned.getByRole('button', { name: 'Pinned', exact: true });
    const projectsToggle = sidebar.locator('h2').getByRole('button', { name: 'Projects', exact: true });
    const group = name => sidebar.locator('[data-navigation-project-group]').filter({
      has: page.locator('[data-navigation-project]').filter({ hasText: name }),
    });
    const firstGroup = group('First film');
    const secondGroup = group('Second film');
    const firstRow = firstGroup.locator('[data-navigation-project]');
    const secondRow = secondGroup.locator('[data-navigation-project]');
    const storyboard = '[data-navigation-session="storyboard"]';
    const roughCut = '[data-navigation-session="rough-cut"]';
    const notes = '[data-navigation-session="notes"]';
    const sessionsOf = list => list.locator('[data-navigation-session]').evaluateAll(rows => rows.map(row => row.dataset.navigationSession));
    const projectOrder = () => sidebar.locator('[data-navigation-project]').evaluateAll(rows => rows.map(row => row.dataset.navigationProject));
    // Give Electron pointer moves between drag start and drop, including over a folded section.
    const top = { targetPosition: { x: 20, y: 3 }, steps: 6 };
    await pinned.locator(roughCut).waitFor();
    const pinnedArrow = pinnedToggle.locator('svg');
    const projectsArrow = projectsToggle.locator('svg');
    assert.equal(await opacity(pinnedArrow), '0');
    assert.equal(await opacity(projectsArrow), '0');
    await pinnedToggle.hover();
    assert.equal(await opacity(pinnedArrow), '1');
    assert.equal(await opacity(projectsArrow), '0');
    await projectsToggle.hover();
    assert.equal(await opacity(pinnedArrow), '0');
    assert.equal(await opacity(projectsArrow), '1');
    /* a project's folder is open while its conversations show, shut while folded, and stays a folder pointed at */
    const folder = firstRow.locator('[data-navigation-disclosure]');
    const shape = () => folder.evaluate(icon => icon.classList.contains('lucide-folder-open') ? 'open' : icon.classList.contains('lucide-folder-closed') ? 'shut' : 'other');
    if (await firstRow.getAttribute('aria-expanded') === 'false') await firstRow.click();
    assert.equal(await shape(), 'open');
    await firstRow.hover();
    assert.equal(await shape(), 'open');
    assert.equal(await opacity(folder), '1');
    await firstRow.click();
    assert.equal(await shape(), 'shut');
    await firstRow.click();
    assert.equal(await shape(), 'open');
    /* a conversation's name lines up with its project's */
    await firstGroup.locator(storyboard).waitFor();
    const nameX = async locator => (await locator.boundingBox()).x;
    assert.ok(Math.abs(await nameX(firstRow.getByText('First film', { exact: true })) - await nameX(firstGroup.locator(storyboard).getByText('Storyboard', { exact: true }))) <= 1);
    await pinnedToggle.click();
    await pinned.locator(roughCut).waitFor({ state: 'hidden' });
    assert.equal(await firstRow.isVisible(), true);
    await projectsToggle.click();
    await firstRow.waitFor({ state: 'hidden' });
    await page.reload();
    await pinnedToggle.waitFor();
    assert.equal(await pinnedToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await projectsToggle.getAttribute('aria-expanded'), 'false');
    await pinnedToggle.press('Enter');
    await pinned.locator(roughCut).waitFor();
    assert.equal(await firstRow.isVisible(), false);
    await pinned.locator(roughCut).dragTo(projectsToggle, { steps: 6 });
    await firstRow.waitFor();
    assert.equal(await pinned.locator(roughCut).isVisible(), true);
    if (await secondRow.getAttribute('aria-expanded') === 'true') await secondRow.click();
    assert.ok((await pinned.boundingBox()).y < (await firstRow.boundingBox()).y);
    await sidebar.locator('[data-navigation-session="old-take"]').waitFor({ state: 'detached' });

    /* a project's conversations, dragged into another order, keep it after a reload */
    if (await firstRow.getAttribute('aria-expanded') === 'false') await firstRow.click();
    await firstGroup.locator(notes).waitFor();
    const [upper, lower] = await sessionsOf(firstGroup);
    await firstGroup.locator(`[data-navigation-session="${lower}"]`).dragTo(firstGroup.locator(`[data-navigation-session="${upper}"]`), top);
    await until(async () => (await sessionsOf(firstGroup)).join() === [lower, upper].join(), 3000);
    /* and the projects too: the second dragged above the first */
    const projectsBefore = await projectOrder();
    const [firstListed, secondListed] = projectsBefore;
    const heading = id => sidebar.locator(`[data-navigation-project="${id}"]`);
    await heading(secondListed).dragTo(heading(firstListed), top);
    await until(async () => (await projectOrder()).slice(0, 2).join() === [secondListed, firstListed].join(), 3000);
    await page.reload();
    await firstGroup.locator(notes).waitFor();
    assert.deepEqual(await sessionsOf(firstGroup), [lower, upper]);
    const reordered = await projectOrder();
    assert.deepEqual(reordered.slice(0, 2), [secondListed, firstListed]);
    await sidebar.locator('[data-app-mode-option="chat"]').click();
    await sidebar.locator('[data-app-mode="chat"]').waitFor();
    const assets = page.locator('#of-chat').getByRole('button', { name: 'Assets', exact: true }).and(page.locator('.openfilm-composer-tool'));
    await assets.locator('[data-library-icon]').waitFor();
    assert.equal(await assets.innerText(), '', 'the Chat composer Assets button shows only the icon');
    assert.deepEqual(await projectOrder(), reordered, 'Chat keeps the project order dragged in Studio');
    assert.equal(await firstRow.getAttribute('aria-current'), 'page');
    assert.equal(await secondRow.getAttribute('aria-current'), null);
    for (const selector of ['[data-navigation-pinned]', '[data-navigation-session]', '[data-navigation-disclosure]', '[data-navigation-project][aria-expanded]', '[data-project-new-chat]']) {
      assert.equal(await sidebar.locator(selector).count(), 0, `Chat omits ${selector}`);
    }
    /* The project's history is still available from the conversation itself. */
    await page.locator('[data-chat-header] [data-conversation-more]').click();
    await page.getByRole('menuitem', { name: 'Chat history', exact: true }).click();
    const history = page.locator('[data-conversation-menu]');
    await history.getByRole('button', { name: 'Notes', exact: true }).waitFor();
    await history.getByRole('button', { name: 'Storyboard', exact: true }).click();
    await history.waitFor({ state: 'detached' });
    await heading(firstListed).dragTo(heading(secondListed), top);
    await until(async () => (await projectOrder()).join() === projectsBefore.join(), 3000);
    await sidebar.locator('[data-app-mode-option="studio"]').click();
    await firstGroup.locator(notes).waitFor();
    await pinned.locator(roughCut).waitFor();
    assert.deepEqual(await sessionsOf(firstGroup), [lower, upper], 'Studio restores the conversation order');
    await firstGroup.locator(`${storyboard}[aria-current="page"]`).waitFor();
    assert.deepEqual(await projectOrder(), projectsBefore, 'Studio keeps the project order dragged in Chat');

    const pinMenu = page.locator('#ctxmenu-pin');
    await firstGroup.locator(storyboard).click({ button: 'right' });
    assert.match(await pinMenu.innerText(), /^Pin\b/);
    await pinMenu.click();
    const pinnedStory = pinned.locator(storyboard);
    await pinnedStory.waitFor();
    assert.equal(await pinnedStory.getAttribute('aria-current'), 'page');
    assert.equal(await firstGroup.locator(storyboard).count(), 0);
    await until(async () => readSessions(first).sessions.find(session => session.id === 'storyboard').pinned === true);

    /* a conversation dragged onto Pinned is pinned where it is dropped; the pinned reorder among themselves */
    await firstGroup.locator(notes).dragTo(pinned.locator(roughCut), top);
    await pinned.locator(notes).waitFor();
    await until(async () => readSessions(first).sessions.find(session => session.id === 'notes').pinned === true);
    const pinnedNow = await sessionsOf(pinned);
    assert.ok(pinnedNow.indexOf('notes') < pinnedNow.indexOf('rough-cut'), `dropped above Rough cut: ${pinnedNow}`);
    const last = pinnedNow.at(-1);
    await pinned.locator(`[data-navigation-session="${last}"]`).dragTo(pinned.locator(`[data-navigation-session="${pinnedNow[0]}"]`), top);
    await until(async () => (await sessionsOf(pinned))[0] === last, 3000);
    await pinned.locator(notes).dragTo(firstRow);
    await firstGroup.locator(notes).waitFor();
    await until(async () => readSessions(first).sessions.find(session => session.id === 'notes').pinned === false);

    if (await firstRow.getAttribute('aria-expanded') === 'true') await firstRow.click();
    await pinnedStory.dragTo(secondRow);
    assert.equal(await pinnedStory.count(), 1, 'another project rejects the drop');
    await pinnedStory.dragTo(firstRow);
    await firstGroup.locator(storyboard).waitFor();
    assert.equal(await pinnedStory.count(), 0);
    await until(async () => readSessions(first).sessions.find(session => session.id === 'storyboard').pinned === false);

    await pinned.locator(roughCut).dragTo(secondRow);
    await secondGroup.locator(roughCut).waitFor();
    await pinned.waitFor({ state: 'hidden' });
    await until(async () => readSessions(second).sessions.find(session => session.id === 'rough-cut').pinned === false);
    assert.deepEqual(await openProjects(), openBefore, 'dragging back leaves the open tabs alone');

    await assets.locator('[data-library-icon]').waitFor();
    assert.equal(await assets.innerText(), '', 'the Studio composer Library button shows only the icon');
    await assets.click();
    await page.locator('[data-workspace-library]').waitFor();
    assert.equal(await assets.getAttribute('aria-pressed'), 'true');
    await assets.click();
    await page.locator('[data-workspace-library]').waitFor({ state: 'hidden' });

    await page.evaluate(() => { document.documentElement.lang = 'zh-CN'; });
    const beforeDraft = await sessionsOf(firstGroup);
    /* a new conversation of the project open: from the search */
    const newChat = async () => {
      await page.keyboard.press('Meta+k');
      await page.locator('[data-search-line="new-chat"]').click();
    };
    const column = page.locator('#of-chat');
    const regularWidth = (await column.boundingBox()).width;
    await newChat();
    const start = page.locator('[data-studio-start]');
    await checkStart(start);
    const rail = await sidebar.boundingBox();
    const chat = await start.boundingBox();
    const windowWidth = await page.evaluate(() => window.innerWidth);
    assert.ok(Math.abs(rail.x + rail.width - chat.x) <= 1 && Math.abs(chat.x + chat.width - windowWidth) <= 1,
      'New chat fills the whole space right of the sidebar');
    assert.equal(await page.locator('[data-editor-fullscreen]').isVisible(), false);
    assert.equal(await start.locator('[data-start-project]').innerText(), 'First film');
    assert.deepEqual(await sessionsOf(firstGroup), beforeDraft, 'unsent drafts stay out of the sidebar');
    assert.deepEqual(await openProjects(), openBefore);
    await page.keyboard.type('An unsent draft');
    await firstRow.click();
    await start.waitFor({ state: 'hidden' });
    await page.locator('[data-chat-header]').waitFor();
    await until(async () => Math.abs((await column.boundingBox()).width - regularWidth) <= 1, 3000);
    assert.equal(await composer.innerText(), 'An unsent draft');
    await newChat();
    await checkStart(start);
    assert.equal(await composer.innerText(), 'An unsent draft');
    const starterAssets = page.locator('[data-project-starters]').getByRole('button', { name: '资产', exact: true });
    const composerAssets = page.locator('#of-chat').getByRole('button', { name: '资产', exact: true }).and(page.locator('.openfilm-composer-tool'));
    await starterAssets.locator('[data-library-icon]').waitFor();
    await composerAssets.locator('[data-library-icon]').waitFor();
    await starterAssets.click();
    await page.locator('[data-workspace-library]').waitFor();
    assert.equal(await composerAssets.getAttribute('aria-pressed'), 'true');
  } finally {
    await browser?.close();
    if (app) await quit(app.child);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('Remove project hides only the sidebar row until the project is reopened, with or without an open tab', { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'of-desktop-sidebar-remove-'));
  let app, browser;
  try {
    prepare(dir);
    app = await launch({ dir, cdpPort: await port() });
    await waitForCdp(app.cdp);
    browser = await chromium.connectOverCDP(app.cdp);
    const context = browser.contexts()[0];
    await context.addInitScript(() => localStorage.setItem('openfilm.language', 'en'));
    const run = await until(async () => JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8')));
    await inStudio(context, run.origin);
    const pageAt = path => until(async () => context.pages().find(p => p.url().startsWith(run.origin) && new URL(p.url()).pathname === path));
    const home = await pageAt('/');
    await home.locator('[data-chat-home-page]').waitFor();
    const response = await fetch(`${run.origin}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key }, body: JSON.stringify({ name: 'Sidebar film' }),
    });
    assert.ok(response.ok);
    const { project: { id } } = await response.json();
    const row = `[data-navigation-project="${id}"]`;
    const card = home.locator(`[data-browser-item="project:${id}"]`);
    const open = async () => {
      await card.dblclick();
      const page = await pageAt(`/projects/${id}`);
      await page.locator(`[data-project-tab] ${row}`).waitFor();
      return page;
    };

    // A listed project with no tab can be removed via the row's context menu.
    await home.reload();
    await home.locator('[data-project-sidebar-trigger]').first().click();
    await showProjects(home);
    await card.waitFor();
    await home.locator(row).click({ button: 'right' });
    await home.getByRole('menuitem', { name: 'Remove project', exact: true }).click();
    await home.locator(row).waitFor({ state: 'detached' });
    const page = await open();

    // The same command in More closes the tab, leaving its card available in Projects.
    await page.locator(row).hover();
    await page.locator(`[data-project-more="${id}"]`).click();
    const remove = page.getByRole('menuitem', { name: 'Remove project', exact: true });
    assert.equal(await remove.evaluate(button => button.previousElementSibling?.getAttribute('role')), 'separator');
    await remove.click();
    await until(async () => page.isClosed());
    await home.locator('[data-project-sidebar][data-docked]').waitFor();
    await home.locator(row).waitFor({ state: 'detached' });
    assert.deepEqual(await home.evaluate(async () => (await window.openfilmNative.tabs.list()).tabs), []);
    await showProjects(home);
    await open();
  } finally {
    await browser?.close();
    if (app) await quit(app.child);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('deleting the current project in Projects shows the remaining films without opening one', { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'of-desktop-project-deletion-'));
  let app, browser;
  try {
    prepare(dir);
    app = await launch({ dir, cdpPort: await port() });
    await waitForCdp(app.cdp);
    browser = await chromium.connectOverCDP(app.cdp);
    const context = browser.contexts()[0];
    await context.addInitScript(() => localStorage.setItem('openfilm.language', 'en'));
    const run = await until(async () => JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8')));
    await inStudio(context, run.origin);
    const pageAt = path => until(async () => context.pages().find(p => p.url().startsWith(run.origin) && new URL(p.url()).pathname === path));
    const home = await pageAt('/');
    // The project browser reads the empty library. It must refresh when the deleted tab gives way to it.
    await showProjects(home);
    const open = async name => {
      const response = await fetch(`${run.origin}/api/projects`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key }, body: JSON.stringify({ name }),
      });
      assert.ok(response.ok);
      const { project } = await response.json();
      await home.evaluate(id => window.openfilmNative.tabs.open(id), project.id);
      const page = await pageAt(`/projects/${project.id}`);
      await page.locator(`[data-project-navigation-ready="${project.id}"]`).waitFor();
      return { id: project.id, page };
    };
    const other = await open('Surviving film');
    const current = await open('Deleted film');
    await showProjects(current.page);
    const card = id => `[data-browser-item="project:${id}"]`;
    await current.page.locator(card(current.id)).click({ button: 'right' });
    await current.page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    // A slow delete response leaves the project event stream as the first notice the desktop receives.
    const releaseDelete = Promise.withResolvers();
    await current.page.route(`**/api/projects/${current.id}`, async route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      const response = await route.fetch();
      await releaseDelete.promise;
      if (!current.page.isClosed()) await route.fulfill({ response });
    });
    try {
      await current.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
      await until(async () => (await home.evaluate(() => window.openfilmNative.tabs.list())).tabs.length === 1);
    } finally { releaseDelete.resolve(); }
    const tabs = await home.evaluate(async () => (await window.openfilmNative.tabs.list()).tabs);
    assert.deepEqual(tabs.map(tab => [tab.projectId, tab.active]), [[other.id, false]]);
    await home.locator(card(other.id)).waitFor();
    assert.equal(await home.locator(card(current.id)).count(), 0);
    await home.locator(card(other.id)).dblclick();
    await until(async () => (await home.evaluate(() => window.openfilmNative.tabs.list())).tabs[0]?.active);
  } finally {
    await browser?.close();
    if (app) await quit(app.child);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('desktop Cut keeps its docked panels and Canvas has a simpler toolbar', { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(),'of-desktop-workspace-'));
  let app, browser, page;
  const errors = [], logs = [];
  try {
    prepare(dir);
    const root=join(dir,'projects','Workspace');
    await mkdir(join(root,'.openfilm'),{recursive:true});
    await writeFile(join(root,'film.html'),filmHtml({stage:{w:1280,h:720},tracks:[]}));
    await writeFile(join(root,'.openfilm','canvas.json'),JSON.stringify({nodes:[{id:'note',x:0,y:0,w:350,h:200,text:'Canvas layout'}],edges:[]}));
    const createdAt = new Date().toISOString();
    saveSessions(root, { last: 'storyboard', sessions: [
      { id: 'storyboard', title: 'Storyboard', turns: 1, createdAt, updatedAt: createdAt },
      { id: 'rough-cut', title: 'Rough cut', turns: 1, createdAt, updatedAt: createdAt },
    ] });
    app=await launch({dir,cdpPort:await port(),log:line=>logs.push(line)});
    await waitForCdp(app.cdp);
    browser=await chromium.connectOverCDP(app.cdp);
    const run=await until(async()=>JSON.parse(await readFile(join(dir,'home','run.json'),'utf8')),60_000);
    await inStudio(browser.contexts()[0], run.origin);
    // Start in English on every host. Keep the explicit switch to Chinese on the last reload.
    await browser.contexts()[0].addInitScript(origin => {
      if (window === window.top && location.origin === origin && !localStorage.getItem('openfilm.language')) {
        localStorage.setItem('openfilm.language', 'en');
      }
    }, run.origin);
    // The Studio service can be ready before Home subscribes to open requests.
    const response=await fetch(`${run.origin}/api/open`,{method:'POST',headers:{'content-type':'application/json','x-studio-key':run.key},body:JSON.stringify({path:root,fallback:0,pages:1})});
    assert.equal(response.ok,true);
    page=await until(async()=>browser.contexts()[0].pages().find(p=>/\/projects\//.test(p.url())));
    page.setDefaultTimeout(10_000);
    page.on('pageerror',error=>errors.push(error.message));
    const lib=page.locator('[data-workspace-library]');
    const chat=page.locator('#of-chat');
    await chat.locator('[data-prompt-editor]').waitFor();
    const output = process.env.OPENFILM_WORKSPACE_SCREENSHOTS;
    if (output) await mkdir(output, { recursive: true });
    await checkNavigation(page, chat, output);

    const meter = page.getByRole('button', { name: 'Audio meters', exact: true });
    const moveMeter = page.getByRole('menuitem', { name: 'Move to right of timeline', exact: true });
    const hideMeter = page.getByRole('menuitem', { name: 'Hide audio meters', exact: true });
    await meter.click();
    await moveMeter.waitFor();
    await hideMeter.waitFor();
    assert.equal(await meter.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('[data-audio-meters="popover"]').count(), 0);
    assert.deepEqual(await meter.locator('canvas').evaluate(canvas => [canvas.clientWidth, canvas.clientHeight]), [18, 14]);
    await meter.click();
    await moveMeter.waitFor({ state: 'hidden' });
    await meter.press('Enter');
    await moveMeter.waitFor();
    await moveMeter.click();
    const timelineMeter = page.locator('[data-audio-meters="timeline"]');
    await timelineMeter.waitFor();
    await timelineMeter.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move beside timecode', exact: true }).click();
    await meter.waitFor();

    assert.equal(await lib.isVisible(),false);
    assert.equal(await chat.getAttribute('data-assets-open'),null);
    const toolbar = page.locator('[data-workbench-actions]');
    const history = toolbar.getByRole('button', { name: 'Version history', exact: true });
    await history.waitFor();
    const divider = await chat.locator('.workspace-chat-divider').boundingBox();
    const seamX = divider.x + divider.width / 2, seamY = divider.y + divider.height / 2;
    const initialChat = await chat.boundingBox();
    await page.mouse.move(seamX, seamY);
    await page.mouse.down();
    await page.mouse.move(seamX + 48, seamY, {steps: 6});
    await page.mouse.up();
    const customChat = await chat.boundingBox();
    assert.ok(customChat.width > initialChat.width + 40, 'the chat\'s own divider changes its width');
    assert.equal(await chat.getAttribute('data-workspace-bounds'), null, 'the chat is never in a workbench\'s tree');
    await page.waitForFunction(right => document.querySelector('[data-viewer-pane]').getBoundingClientRect().left >= right - 1, customChat.x + customChat.width);
    const navigationToggle = page.locator('[data-project-sidebar-trigger]');
    await navigationToggle.click();
    const docked = page.locator('[data-project-sidebar][data-docked]');
    const offset = (await docked.boundingBox()).width;
    assert.equal((await chat.boundingBox()).x, offset, 'the workspace uses the docked sidebar as its left edge');
    await navigationToggle.click();
    await docked.waitFor({ state: 'hidden' });
    assert.deepEqual(await chat.boundingBox(), customChat, 'undocking restores the chat position');
    await chooseMode(page, 'canvas');
    assert.equal((await chat.boundingBox()).width, customChat.width, 'the chat is as wide in every workbench');
    await chooseMode(page, 'cut');
    assert.deepEqual(await chat.boundingBox(), customChat, 'switching back finds the chat as it was');
    const currentProject = page.url();
    // The chat's … menu places the assets: above the chat, the column split in two, the same in every workbench.
    const more=page.locator('[data-conversation-more]');
    const pick=async name=>{await more.click();await page.getByRole('menuitem',{name,exact:true}).click();};
    await pick('Show the Assets above the chat');
    await lib.waitFor();
    assert.equal(await chat.getAttribute('data-assets-open'),null,'the whole conversation still shows, under the assets');
    assert.equal(await chat.locator('.workspace-chat-divider').isVisible(),true,'the chat keeps its own divider');
    await page.waitForFunction(()=>{const chat=document.getElementById('of-chat').getBoundingClientRect(),lib=document.querySelector('[data-workspace-library]').getBoundingClientRect();return Math.abs(lib.left-chat.left)<=1&&Math.abs(lib.bottom-chat.top)<=1;});
    const apart=await lib.boundingBox(),beside=await chat.boundingBox();
    assert.ok(Math.abs(apart.width-beside.width)<=1,'the assets as wide as the chat, above it');
    assert.equal(await lib.getByRole('button',{name:'Dock left',exact:true}).count(),0);
    const navigation=await lib.locator('[data-film-kind="film"]').first().boundingBox();
    assert.ok(navigation.y-apart.y<56,`the kinds of assets at the top of the pane (${navigation.y-apart.y})`);
    await chooseMode(page, 'canvas');
    assert.equal(page.url(), currentProject, 'opening a plugin keeps the same project selected');
    await page.waitForFunction(()=>document.querySelector('[data-studio-canvas]')?.dataset.canvasReady==='1');
    assert.deepEqual(await lib.boundingBox(),apart,'every workbench has the assets in the same place');
    assert.equal(await chat.getAttribute('data-workspace-bounds'),null);
    assert.equal(await toolbar.locator('[data-layout-trigger], [data-plugin-settings="canvas"]').count(), 0);
    assert.equal(await history.count(), 0);
    const canvasRect=await page.locator('[data-studio-canvas]').boundingBox();
    assert.ok(canvasRect.x>=apart.x+apart.width-1,'the canvas in the room the chat\'s column leaves');
    await page.waitForFunction(()=>{const node=document.querySelector('.react-flow__node')?.getBoundingClientRect(),canvas=document.querySelector('[data-studio-canvas]')?.getBoundingClientRect();return node&&canvas&&node.left<canvas.right&&node.right>canvas.left&&node.top<canvas.bottom&&node.bottom>canvas.top;});
    if(output)await page.screenshot({path:join(output,'workspace-desktop-canvas-redesign.png')});
    await chooseMode(page, 'cut');
    await history.waitFor();
    assert.deepEqual(await lib.boundingBox(),apart);
    await pick('Show the Assets in the chat');
    await page.waitForFunction(()=>document.getElementById('of-chat')?.hasAttribute('data-assets-open'));
    await page.evaluate(()=>window.openfilmHost.panel.setAssetsOpen(false));
    await lib.waitFor({state:'hidden'});
    await pick('Move chat to the right');
    await page.waitForFunction(() => document.getElementById('of-chat')?.dataset.side === 'right');
    await page.reload();
    await page.waitForFunction(() => document.getElementById('of-chat')?.dataset.side === 'right');
    await page.locator('[data-workspace-timeline]').waitFor();
    await page.locator('[data-viewer-pane]').waitFor();
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await assertThinSeams(page, `docked-right-chat/${theme}`);
    }
    await assertDarkChatFrame(page);
    await pick('Move chat to the left');
    await pick('Show the Assets above the chat');
    const besideChat=()=>page.waitForFunction(()=>{const chat=document.getElementById('of-chat').getBoundingClientRect(),lib=document.querySelector('[data-workspace-library]')?.getBoundingClientRect(),view=document.querySelector('[data-viewer-pane]')?.getBoundingClientRect();
      return lib&&view&&!document.getElementById('of-chat').hasAttribute('data-workspace-bounds')&&Math.abs(lib.left-chat.left)<=1&&Math.abs(lib.bottom-chat.top)<=1&&view.left>=chat.right-1;});
    await besideChat();
    await page.reload();await page.locator('[data-viewer-pane]').waitFor();
    await page.evaluate(()=>window.openfilmHost.panel.setAssetsOpen(true));
    await besideChat();
    for(const mode of ['cut','canvas']){
      if(mode==='canvas'){await chooseMode(page, 'canvas');await page.waitForFunction(()=>document.querySelector('[data-studio-canvas]')?.dataset.canvasReady==='1');}
      for(const theme of ['light','dark']){await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);await assertThinSeams(page,`${mode}/${theme}`);}
      if(output)await page.screenshot({path:join(output,`workspace-dividers-${mode}.png`)});
    }
    await chooseMode(page, 'cut');
    await page.evaluate(()=>localStorage.setItem('openfilm.language','zh-CN'));
    await page.reload();
    await page.locator('[data-titlebar] [data-workbench-tab="cut"][aria-selected="true"]').waitFor();
    await page.locator('[data-plugin-settings="cut"]').click();
    const settings = page.getByRole('dialog', { name: '剪辑设置' });
    assert.equal(await settings.getByRole('button', { name: '布局', exact: true }).count(), 0);
    await settings.getByRole('button', { name: '开发者', exact: true }).click();
    await settings.getByRole('switch', { name: '显示播放统计' }).waitFor();
    if (output) await page.screenshot({ path: join(output, 'workspace-desktop-developer-zh.png') });
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    assert.equal(logs.some(line=>line.includes('flushSync was called from inside a lifecycle method')),false);
  } catch(error) {
    console.error(logs.slice(-12).join(''));
    if(page) { console.error(await page.evaluate(()=>document.body.innerText.slice(-1800))); await page.screenshot({path:join(dir,'failed.png')}).catch(()=>{}); }
    throw error;
  } finally {
    await browser?.close();if(app)await quit(app.child);
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
});

test('a failed project offers to skip preview once and can reopen while Studio retries a slow read', { timeout: 90_000 }, async () => {
  const dir = benchDir('page-failure');
  const release = Promise.withResolvers();
  let app;
  try {
    prepare(dir);
    const { PATH } = await loginShellEnvironment();
    app = await electron.launch({
      executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP], cwd: DESKTOP,
      env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
    });
    const context = app.context();
    const run = await until(async () => JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8')));
    await inStudio(context, run.origin);
    const home = await until(async () => context.pages().find(p => p.url().startsWith(run.origin)));
    await home.locator('[data-chat-home-page]').waitFor();
    const response = await fetch(`${run.origin}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
      body: JSON.stringify({ name: 'Slow film' }),
    });
    assert.ok(response.ok);
    const { project: { id } } = await response.json();

    // Fail the document twice. Choose the suggested recovery once, then dismiss.
    await app.evaluate(({ dialog, session }, id) => {
      globalThis.failures = [];
      dialog.showMessageBox = async (_window, { buttons, cancelId, detail }) => {
        globalThis.failures.push({ buttons, cancelId, detail });
        return { response: globalThis.failures.length === 1 ? 0 : cancelId };
      };
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://127.0.0.1/open*'] }, ({ url }, done) => {
        done({ cancel: new URL(url).searchParams.get('to') === '/projects/' + id });
      });
    }, id);
    const open = () => home.evaluate(id => window.openfilmNative.tabs.open(id), id);
    await open();
    const [first, second] = await until(() => app.evaluate(() => globalThis.failures.length >= 2 && globalThis.failures));
    assert.equal(first.buttons.length, 2);
    assert.deepEqual(second.buttons, [first.buttons[first.cancelId]]);
    assert.equal(second.cancelId, 0);
    assert.notEqual(second.detail, first.detail);
    assert.equal(await home.evaluate(async () => (await window.openfilmNative.tabs.list()).tabs[0].active), false);

    // Let the document load but hold the project read until its retry screen actually replaces Home.
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest(null));
    await context.route(`**/api/projects/${id}`, async route => { await release.promise; await route.continue(); });
    await home.evaluate(() => { window.openfilmNative.tabs.onCovered(() => { window.covered = true; }); });
    await open();
    const page = await until(async () => context.pages().find(p => new URL(p.url()).pathname === '/projects/' + id));
    await page.locator(`[data-project-opening="${id}"]`).waitFor({ state: 'attached' });
    await until(() => home.evaluate(() => window.covered));
    assert.equal(await page.locator('[data-project-navigation-ready]').count(), 0);
    release.resolve();
    await page.locator(`[data-project-navigation-ready="${id}"]`).waitFor();
    assert.equal(await page.evaluate(async () => (await window.openfilmNative.hello()).previewPaused), true);
    assert.equal(await app.evaluate(() => globalThis.failures.length), 2);
  } finally {
    release.resolve();
    await app?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('a project can start without preview, reload safely, then resume from the editor', { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'of-desktop-recovery-'));
  let app, browser;
  try {
    prepare(dir);
    app = await launch({ dir, cdpPort: await port() });
    await waitForCdp(app.cdp);
    browser = await chromium.connectOverCDP(app.cdp);
    const context = browser.contexts()[0];
    const run = await until(async () => JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8')));
    // Pausing and resuming the preview uses Studio's Cut viewer.
    await inStudio(context, run.origin);
    const home = await until(async () => context.pages().find(p => p.url().startsWith(run.origin)));
    await home.locator('[data-chat-home-page]').waitFor();
    await home.evaluate(() => localStorage.setItem('openfilm.language', 'en'));
    const response = await fetch(`${run.origin}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
      body: JSON.stringify({ name: 'Recovery film' }),
    });
    assert.ok(response.ok);
    const { project: { id } } = await response.json();
    await home.reload();
    await showProjects(home);
    await home.locator(`[data-browser-item="project:${id}"]`).click({ button: 'right' });
    await home.getByRole('menuitem', { name: 'Open without preview', exact: true }).click();
    const page = await until(async () => context.pages().find(p => new URL(p.url()).pathname === `/projects/${id}`));
    await page.locator('[data-preview-paused]').waitFor();
    assert.equal(await page.locator('[data-viewer-picture] iframe').count(), 0);
    assert.equal(await home.evaluate(async () => (await window.openfilmNative.hello()).previewPaused), false);
    await page.reload();
    await page.locator('[data-resume-preview]').click();
    await page.waitForFunction(async () => !(await window.openfilmNative.hello()).previewPaused);
    assert.equal(await page.locator('[data-preview-paused]').count(), 0);
    await home.evaluate(id => window.openfilmNative.tabs.openWithoutPreview(id), id);
    await page.locator('[data-preview-paused]').waitFor();
    assert.equal(await page.locator('[data-viewer-picture] iframe').count(), 0);
  } finally {
    await browser?.close();
    if (app) await quit(app.child);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
