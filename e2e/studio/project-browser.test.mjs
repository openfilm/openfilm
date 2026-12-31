/** Exercise the project manager against a real Studio with an isolated library. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const screenshotDir = process.env.OPENFILM_PROJECT_SCREENSHOTS;

test(
  'project browser selects directly, navigates folders, and moves and deletes mixed selections',
  { timeout: (process.env.OPENFILM_BROWSER_TIMEOUT_MS ? 180_000 : 90_000) },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'of-project-browser-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
    const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    let studio, browser;
    try {
      await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
      const projects = [];
      for (const name of [
        'Alpine launch',
        'Brand story',
        'Coastal journal',
        'Design in motion',
        'Evening light',
        'Field notes',
      ]) {
        const root = join(process.env.OPENFILM_LIBRARY, name);
        await mkdir(root, { recursive: true });
        await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
        projects.push(await openProject(root));
      }
      studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
      const api = async (path, method = 'GET', body) => {
        const response = await fetch(`${studio.origin}/api/${path}`, {
          method,
          headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        assert.ok(response.ok, `${method} ${path}: ${response.status}`);
        return response.json();
      };
      const { folder: clients } = await api('projects/folders', 'POST', { name: 'Clients' });
      const { folder: archive } = await api('projects/folders', 'POST', { name: 'Archive' });
      const { folder: nested } = await api('projects/folders', 'POST', { name: 'Campaigns', parentId: clients.id });
      await api(`projects/${projects[5].id}/folder`, 'PUT', { folderId: nested.id });
      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({
        viewport: { width: 1440, height: 960 },
        locale: 'en-US',
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 8000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', response => {
        if (response.status() === 403) errors.push('Forbidden: ' + new URL(response.url()).pathname);
      });
      await page.addInitScript(() => {
        if (!localStorage.getItem('openfilm.language')) localStorage.setItem('openfilm.language', 'en');
        /* Studio's windows: someone new starts in Chat, whose window with no project is its home (studio/ui lib/app-mode) */
        if (!localStorage.getItem('openfilm.mode')) localStorage.setItem('openfilm.mode', 'studio');
        window.openedProjects = [];
        let update = null;
        const listeners = new Set();
        window.setUpdate = value => { update = value; for (const listener of listeners) listener(value); };
        window.openfilmHost = {
          version: 1,
          update: {
            onChange(listener) {
              listeners.add(listener);
              listener(update);
              return () => listeners.delete(listener);
            },
            async restart() {
              window.setUpdate({ ...update, waiting: 'exporting' });
              return { ok: false, error: 'exporting' };
            },
          },
          /* The desktop window with no project open starts on Home. */
          conversations: {
            get: () => null,
            subscribe: () => () => {},
            list: async () => ({ current: null, sessions: [] }),
            open: async () => {},
            setTitleSlot: () => {},
            setManagerSlot: () => {},
          },
          settings: { onOpen: (listener) => { window.openAccountSettings = listener; return () => {}; } },
          tabs: {
            list: async () => ({ self: null, tabs: [] }),
            onChange: () => () => {},
            onPick: () => () => {},
            report: () => {},
            open: (id) => window.openedProjects.push(id),
            openRequest: () => {},
            show: () => {},
            close: () => {},
            move: () => {},
          },
        };
      });
      if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().includes('404')) console.error(message.text());
      });
      // Use one landscape poster to check cropping without rendering any frames.
      await page.route('**/api/projects/*/poster*', route =>
        new URL(route.request().url()).pathname === `/api/projects/${projects[0].id}/poster`
          ? route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="teal"/></svg>',
          })
          : route.fulfill({ status: 404, body: '' }));
      const services = Promise.withResolvers();
      const identity = { source: 'file', accountId: '0123456789abcdef', env: 'OPENFILM_API_KEY', account: 'editor@example.com', keysUrl: 'https://openfilm.dev/account' };
      const signingIn = { provider: null, error: null, errorFor: null };
      const other = { id: 'fixture-other', account: 'other@example.com', profile: { name: 'Other editor', avatar: null } };
      let others = [other];
      const accountState = () => ({ providers: [{ id: 'openfilm', name: 'OpenFilm', verbs: [], models: {}, ...identity, profile: { name: 'Studio editor', avatar: null }, others }], signingIn });
      const profile = { name: 'fixture-editor', displayName: 'Studio editor', bio: '', avatar: '/fixture-account-avatar.svg', since: '' };
      await page.route((url) => url.pathname === '/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile } }));
      // Only the window has a test account. Its Home and inbox must not ask the guest Studio.
      const home = {
        '/api/examples': { examples: [] },
        '/api/activities': { activities: [] },
        '/api/community/stats': { stats: {} },
        '/api/community/tutorials': { tutorials: [] },
        '/api/community/featured': { featured: { shelves: [], makers: [] } },
        '/api/community/badges/inbox': { cards: [], badges: [] },
        '/api/community/share': { shares: [] },
        '/api/community/service': { state: 'available' },
        '/api/community/notifications': { signedIn: true, notifications: [], unread: 0 },
        '/api/community/notifications/unread': { signedIn: true, unread: 0 },
        '/api/community/submissions': { signedIn: true, submissions: [] },
        '/api/community/social': { items: {} },
        '/api/community/social/mine': { signedIn: true, liked: [] },
      };
      await page.route(url => Object.hasOwn(home, url.pathname), route => {
        const request = route.request();
        if (request.method() !== 'GET') return route.fallback();
        return route.fulfill({ json: home[new URL(request.url()).pathname] });
      });
      await page.route((url) => url.pathname === profile.avatar, (route) => route.fulfill({
        contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>',
      }));
      await page.route((url) => url.pathname === '/api/providers/openfilm/account', (route) => route.fulfill({ json: { account: { ...identity, others }, signingIn } }));
      await page.route((url) => url.pathname === '/api/providers', async (route) => {
        await services.promise;
        await route.fulfill({ json: accountState() });
      });
      const otherAccountPath = `/api/providers/openfilm/accounts/${other.id}`;
      await page.route((url) => url.pathname === otherAccountPath, async (route) => {
        assert.equal(route.request().method(), 'DELETE');
        others = [];
        await route.fulfill({ json: accountState() });
      });
      await page.goto(`${studio.origin}/?key=${studio.key}`);
      const projectsPage = page.locator('[data-projects-page]');
      const projectBrowser = projectsPage.locator('[data-project-browser]');
      const sidebarToggle = page.locator('[data-project-sidebar-trigger]').first();
      const showProjects = async () => {
        const docked = await page.locator('[data-project-sidebar][data-docked]').isVisible();
        if (!docked) await sidebarToggle.click();
        await page.locator('[data-navigation-page="projects"]').click();
        if (!docked) await sidebarToggle.click();
        await projectBrowser.waitFor();
      };
      try {
        await showProjects();
        await page.evaluate(() => window.openAccountSettings());
        /* the page beside the side: its title's bar, and what is under it */
        const account = page.getByRole('dialog').locator('nav + div').filter({ has: page.getByRole('heading', { name: 'Account', exact: true }) });
        await account.getByText('e••••@example.com').waitFor();
        assert.equal(await account.getByText(identity.account).count(), 0);
        await account.getByRole('button', { name: 'Show email' }).click();
        await account.getByText(identity.account).waitFor();
        await account.getByRole('button', { name: 'Hide email' }).click();
        const avatar = account.locator(`img[src="${profile.avatar}"]`);
        await avatar.evaluate((image) => image.decode());
        services.resolve();
        await account.getByText('Studio editor', { exact: true }).waitFor();
        await account.getByRole('link', { name: 'Manage account' }).waitFor();
        const signOut = account.getByRole('button', { name: 'Sign out', exact: true });
        const scoped = '/api/providers/openfilm/accounts/' + identity.accountId;
        let signOutRequests = 0;
        await page.route((url) => url.pathname === scoped, (route) => {
          signOutRequests++;
          const state = accountState();
          const [own] = state.providers;
          return route.fulfill({ json: { ...state, providers: [
            { ...own, source: null, account: null, accountId: undefined, profile: undefined, others: [] },
          ] } });
        });
        const confirmation = page.getByRole('dialog', { name: 'Sign out of OpenFilm?' });
        const cancel = confirmation.getByRole('button', { name: 'Cancel' });
        const original = await signOut.boundingBox();
        await signOut.click();
        await cancel.waitFor();
        assert.deepEqual(await signOut.boundingBox(), original);
        assert.equal(await confirmation.evaluate(node => node.matches(':modal')), true);
        assert.ok(await cancel.evaluate(button => button === document.activeElement));
        await page.keyboard.press('Escape');
        await confirmation.waitFor({ state: 'hidden' });
        assert.ok(await signOut.evaluate(button => button === document.activeElement));
        await signOut.click();
        await cancel.click();
        await confirmation.waitFor({ state: 'hidden' });
        assert.equal(signOutRequests, 0);
        assert.equal(await account.getByText(other.account, { exact: true }).count(), 0);
        assert.equal(await account.getByRole('button', { name: 'Add account', exact: true }).count(), 0);
        const settings = page.getByRole('dialog');
        const nav = settings.getByRole('navigation');
        /* the account is the first of the places, and named as they are */
        assert.deepEqual((await nav.getByRole('button').allTextContents()).slice(0, 2), ['Account', 'General']);
        assert.equal(await nav.getByRole('button', { name: 'Usage and billing' }).count(), 0);
        const website = account.getByRole('link', { name: 'View usage on website' });
        assert.equal(await website.getAttribute('href'), 'https://openfilm.dev/account#usage');
        assert.equal(await account.getByRole('link', { name: 'Manage account' }).getAttribute('href'), 'https://openfilm.dev/account#account');
        assert.deepEqual(await account.getByRole('heading', { level: 3 }).allTextContents(), ['Usage and billing', 'Account management']);
        assert.equal(await settings.locator('iframe').count(), 0);
        await nav.getByRole('button', { name: 'General', exact: true }).click();
        await settings.getByRole('heading', { name: 'Appearance' }).waitFor();
        assert.equal(await settings.getByRole('link', { name: 'Manage account' }).count(), 0);
        for (const query of ['invoices', 'usage', 'billing']) {
          await nav.getByRole('textbox').fill(query);
          await settings.getByRole('heading', { name: 'Account', exact: true }).waitFor();
          await website.waitFor();
        }
        await nav.getByRole('textbox').fill('appearance');
        await settings.getByRole('heading', { name: 'Appearance' }).waitFor();
        assert.equal(await settings.getByText('Auto versions', { exact: true }).count(), 0);
        assert.equal(await settings.getByRole('link', { name: 'Examples', exact: true }).count(), 0);
        await settings.getByRole('link', { name: 'GitHub', exact: true }).waitFor();
        await settings.getByRole('button', { name: 'Done', exact: true }).click();
        await settings.waitFor({ state: 'detached' });
        await page.evaluate(() => window.openAccountSettings());
        await account.getByRole('link', { name: 'View usage on website' }).waitFor();
        assert.equal(await nav.getByRole('textbox').inputValue(), '');
        await signOut.click();
        const cleared = page.waitForResponse((r) => new URL(r.url()).pathname === scoped && r.request().method() === 'DELETE');
        await confirmation.getByRole('button', { name: 'Sign out', exact: true }).click();
        await cleared;
        await confirmation.waitFor({ state: 'hidden' });
        assert.equal(signOutRequests, 1);
        /* signed out, Account stays first and says what can be done without one */
        await settings.getByRole('heading', { name: /OpenFilm is completely free/i }).waitFor();
        assert.equal(await nav.getByRole('button').first().innerText(), 'Account');
        assert.equal(await settings.getByRole('link', { name: 'Manage account' }).count(), 0);
        await settings.getByRole('button', { name: 'Done', exact: true }).click();
      } finally { services.resolve(); }
      // The next window starts signed in again, with a second saved account.
      await page.reload();
      await showProjects();
      const accountMenu = page.locator('[data-sidebar-account]');
      await sidebarToggle.click();
      await accountMenu.locator(`img[src="${profile.avatar}"]`).waitFor();
      await accountMenu.click();
      await page.getByRole('menuitem', { name: 'Creator Studio' }).waitFor();
      await page.locator('[data-account-head="switch"]').click();
      const accounts = page.locator('[data-accounts-menu]');
      await accounts.getByRole('menuitemradio', { name: 'Other editor' }).waitFor();
      await accounts.getByRole('menuitem', { name: 'Add account' }).waitFor();
      const signedOut = page.waitForResponse((response) => new URL(response.url()).pathname === otherAccountPath);
      await accounts.getByRole('menuitem', { name: 'Sign out of Other editor' }).click();
      assert.ok((await signedOut).ok());
      await accountMenu.click();
      await page.locator('[data-account-head="switch"]').click();
      await accounts.getByRole('menuitemradio', { checked: true, name: 'Studio editor' }).waitFor();
      assert.equal(await accounts.getByRole('menuitemradio', { name: 'Other editor' }).count(), 0);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      if (await accountMenu.isVisible()) await sidebarToggle.click();

      const item = (name) => projectBrowser.getByRole('option', { name, exact: true });
      const chooseView = async (label, mode) => {
        await projectBrowser.getByRole('button', { name: /^(View|查看)$/ }).click();
        const choice = page.getByRole('menuitem', { name: label, exact: true });
        await choice.waitFor();
        assert.equal(await page.getByRole('menuitem').count(), 4, 'three icon sizes and a list are offered');
        await choice.click();
        await projectsPage.locator(`[data-project-browser][data-icon-size="${mode}"]`).waitFor();
      };
      const selected = () => projectBrowser.locator('[data-browser-item][aria-selected=true]');
      const surface = projectBrowser.locator('[tabindex="0"][aria-label="Folder contents"]').first();
      const search = projectBrowser.getByRole('searchbox');
      const chooseSort = async name => {
        await projectBrowser.locator('[data-projects-sort]').click();
        await page.getByRole('menuitem', { name, exact: true }).click();
      };
      const currentFolder = projectBrowser.getByRole('navigation', { name: 'Folder path', exact: true }).locator('[aria-current="page"]');
      const title = projectBrowser.getByRole('heading', { level: 1 });
      await item('Alpine launch').waitFor();
      assert.equal(await projectBrowser.getByRole('button', { name: 'Select', exact: true }).count(), 0);
      assert.equal(await title.textContent(), 'Projects');
      assert.equal(await projectBrowser.getAttribute('data-icon-size'), 'small', 'projects start with small icons');
      assert.equal(await page.locator('[data-chat-home-page]').count(), 0, 'Projects has its own page');
      assert.equal(await search.isVisible(), true);
      const starts = projectBrowser.locator('[data-projects-new]');
      assert.equal(await starts.locator('[data-start="new"]').count(), 1);
      const checkNewMenu = async () => {
        await starts.locator('[aria-haspopup="menu"]').click();
        for (const name of ['Open folder', 'Get from GitHub', 'Examples']) {
          await page.getByRole('menuitem', { name, exact: true }).waitFor();
        }
        await page.keyboard.press('Escape');
      };
      await checkNewMenu();
      const cards = projectBrowser.getByRole('option');
      assert.equal(await cards.count(), 7);
      await surface.dispatchEvent('wheel', { ctrlKey: true, deltaY: -120 });
      await chooseSort('Name (A–Z)');
      assert.equal(await cards.first().getAttribute('aria-label'), 'Archive');
      await chooseSort('Recently opened');
      assert.equal(await projectBrowser.getAttribute('data-icon-size'), 'small', 'zooming and sorting keep the small icon layout');
      const poster = item('Alpine launch').locator('img');
      assert.equal(await poster.evaluate(image => getComputedStyle(image).objectFit), 'cover');
      const fallback = item('Brand story').locator('[data-project-placeholder] svg[aria-label="OpenFilm"][fill="currentColor"]');
      const coverWidth = async () => {
        const cover = await poster.locator('..').boundingBox();
        assert.ok(cover.width > 0 && Math.abs(cover.width - cover.height) < 1, 'the project cover is square');
        const mark = await fallback.boundingBox();
        assert.ok(Math.abs(mark.width - cover.width * 0.4) < 1, 'a project without a poster uses the solid mark at 40% of the cover');
        assert.equal(mark.height, mark.width);
        return cover.width;
      };
      const small = await coverWidth();
      assert.ok(small >= 120 && small < 168, 'small icons are more compact than the previous 168px minimum');
      await chooseView('Medium icons', 'medium');
      const medium = await coverWidth();
      await chooseView('Large icons', 'large');
      const large = await coverWidth();
      assert.ok(small < medium && medium < large, 'each size produces larger square covers');
      await chooseView('Small icons', 'small');
      assert.equal(await coverWidth(), small);
      await item('Alpine launch').click();
      assert.equal(await selected().count(), 1);
      assert.deepEqual(await page.evaluate(() => window.openedProjects), [], 'a click selects without opening a tab');
      await item('Brand story').click({ modifiers: ['Meta'] });
      assert.equal(await selected().count(), 2);
      await page.keyboard.press('Escape');
      assert.equal(await selected().count(), 0, 'Escape clears selection first');
      assert.equal(await projectBrowser.isVisible(), true);

      const cardLayout = async (name) => {
        const card = item(name);
        const box = await card.boundingBox();
        const title = await card.getByText(name, { exact: true }).boundingBox();
        const meta = await card.locator(':scope > :last-child').boundingBox();
        const more = await card.getByRole('button', { name: 'More', exact: true }).boundingBox();
        return [title.x - box.x, title.y - box.y, meta.x - box.x, meta.y - box.y, box.x + box.width - more.x, more.y - box.y];
      };
      const projectLayout = await cardLayout('Alpine launch');
      assert.ok((await cardLayout('Clients')).every((offset, i) => Math.abs(offset - projectLayout[i]) < 1),
        'folder and project cards align their titles, metadata, and menus');
      const editName = async name => {
        await item(name).getByText(name, { exact: true }).dblclick();
        return item(name).getByRole('textbox');
      };
      const projectName = await editName('Alpine launch');
      await projectName.fill('Discard this change');
      await projectName.press('Escape');
      await projectName.waitFor({ state: 'detached' });
      await item('Alpine launch').getByText('Alpine launch', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.openedProjects), [], 'editing the name never opens the film');
      await item('Clients').click();
      assert.equal(await item('Clients').getAttribute('aria-selected'), 'true');
      assert.equal(await item('Campaigns').count(), 0, 'one click selects a folder without opening it');
      await item('Clients').getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Move to folder', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      const toolbarLayout = () => Promise.all([
        starts, search, projectBrowser.locator('[data-projects-sort]'), projectBrowser.getByRole('button', { name: 'View', exact: true }),
        projectBrowser.locator('[data-projects-new-folder]'), projectBrowser.locator('[data-open-recycle-bin]'),
      ].map(control => control.boundingBox()));
      const rootLayout = await toolbarLayout();
      await item('Clients').press('Enter');
      await item('Campaigns').waitFor();
      assert.deepEqual(await toolbarLayout(), rootLayout, 'the new project button and toolbar stay in place in a folder');
      await checkNewMenu();
      const saveFolderName = async (input, value) => {
        await input.fill(value);
        const saved = page.waitForResponse(r => r.url().endsWith(`/api/projects/folders/${nested.id}`) && r.request().method() === 'PATCH');
        await input.press('Enter');
        assert.ok((await saved).ok());
      };
      await saveFolderName(await editName('Campaigns'), 'Campaign drafts');
      await item('Campaign drafts').locator(':scope > :first-child').dblclick();
      await item('Field notes').waitFor();
      assert.equal(await title.textContent(), 'Campaign drafts', 'double-clicking the cover opens the renamed folder');
      await title.dblclick({ position: { x: 12, y: 12 } });
      const headingInput = projectBrowser.locator('[data-side-page-head]').getByRole('textbox');
      await headingInput.waitFor();
      assert.deepEqual(await toolbarLayout(), rootLayout, 'editing the folder title does not shift the controls');
      await saveFolderName(headingInput, 'Campaigns');
      assert.equal(await title.textContent(), 'Campaigns');
      assert.equal(await currentFolder.textContent(), 'Campaigns');
      await projectBrowser.getByRole('navigation', { name: 'Folder path', exact: true }).getByRole('button', { name: 'Projects', exact: true }).click();

      await chooseView('List', 'list');
      await fallback.waitFor();
      await projectBrowser.getByRole('button', { name: 'Name', exact: true }).click();
      assert.equal(await projectBrowser.getByRole('option').first().getAttribute('aria-label'), 'Archive');
      await projectBrowser.getByRole('button', { name: 'Name', exact: true }).click();
      assert.equal(
        await projectBrowser.getByRole('option').first().getAttribute('aria-label'),
        'Clients',
        'clicking the column again reverses its sort',
      );
      await projectBrowser.getByRole('button', { name: 'Name', exact: true }).click();
      await item('Alpine launch').click();
      await item('Design in motion').click({ modifiers: ['Shift'] });
      assert.equal(await selected().count(), 4, 'Shift selects the contiguous visible range');
      await page.keyboard.press('Control+a');
      assert.equal(await selected().count(), 7, 'select all includes folders and projects');
      await page.keyboard.press('Escape');
      await sidebarToggle.click();
      const sidebar = page.locator('[data-project-sidebar]');
      const sidebarName = (name) => sidebar.locator(`[data-navigation-project="${projects[1].id}"]`).getByText(name, { exact: true });
      /* The Projects heading toggles the list. New project sits beside it. */
      assert.equal(await sidebar.getByRole('button', { name: 'Search projects', exact: true }).count(), 0);
      const section = sidebar.getByRole('heading', { name: 'Projects', exact: true }).getByRole('button');
      const treeState = () => sidebar.locator('[data-navigation-project]').evaluateAll(rows =>
        rows.map(row => [row.dataset.navigationProject, row.getAttribute('aria-expanded')]));
      await sidebarName('Brand story').click();
      await sidebar.locator('[data-navigation-page="projects"]').click();
      await projectBrowser.waitFor();
      const treeBefore = await treeState();
      // The editor owns confirmation. Only an unchanged timeline drag from this page should reach it.
      const timelineDrop = (row, folder, mode = 'local') => row.evaluate(async (element, { projectId, folder, mode }) => {
        const dataTransfer = new DataTransfer();
        const type = 'application/x-openfilm-timeline-copy';
        dataTransfer.setData(type, JSON.stringify({ projectId, folder }));
        const send = (name, target = element) =>
          target.dispatchEvent(new DragEvent(name, { dataTransfer, bubbles: true, cancelable: true }));
        const copies = [];
        const copy = event => copies.push(event.detail);
        window.addEventListener('openfilm:copy-timeline-to', copy);
        try {
          if (mode !== 'external') send('dragstart', document.body);
          if (mode === 'cancelled') send('dragend', document.body);
          send('dragover');
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const highlighted = !!element.closest('[data-timeline-over]');
          if (mode === 'changed') dataTransfer.setData(type, JSON.stringify({ projectId, folder: 'other' }));
          send('drop');
          return { highlighted, copies };
        } finally {
          send('dragend', document.body);
          window.removeEventListener('openfilm:copy-timeline-to', copy);
        }
      }, { projectId: projects[0].id, folder, mode });
      const copied = folder => ({ highlighted: true, copies: [{ projectId: projects[0].id, folder, targetId: projects[1].id }] });
      const ignored = { highlighted: false, copies: [] };
      const dropTarget = sidebarName('Brand story');
      assert.deepEqual(await timelineDrop(sidebar.locator(`[data-navigation-project="${projects[0].id}"]`), ''), ignored);
      assert.deepEqual(await timelineDrop(dropTarget, '', 'external'), ignored);
      assert.deepEqual(await timelineDrop(dropTarget, '', 'cancelled'), ignored);
      assert.deepEqual(await timelineDrop(dropTarget, '', 'changed'), { highlighted: true, copies: [] });
      assert.deepEqual(await timelineDrop(dropTarget, ''), copied(''));
      assert.deepEqual(await treeState(), treeBefore);
      await section.click();
      assert.equal(await section.getAttribute('aria-expanded'), 'false');
      await section.click();
      assert.deepEqual(await treeState(), treeBefore);

      // A downloaded update stays above the account even in the narrowest sidebar.
      const edge = sidebar.locator('[data-sidebar-edge]');
      await edge.press('ArrowLeft');
      await edge.press('ArrowLeft');
      const notice = sidebar.locator('[data-update-notice]');
      assert.equal(await notice.count(), 0);
      await sidebarToggle.click();
      await page.evaluate(() => {
        localStorage.setItem('openfilm.update.later', '1.1.0'); // An earlier dismissal must not hide the button.
        window.setUpdate({ status: 'ready', version: '1.1.0' });
      });
      await sidebarToggle.click();
      const restart = notice.getByRole('button', { name: 'Restart to update', exact: true });
      await restart.waitFor();
      assert.equal(await notice.getByRole('button').count(), 1);
      assert.equal(await notice.innerText(), 'Restart to update');
      assert.ok(await notice.evaluate(row => {
        const footer = document.querySelector('[data-navigation-footer]').getBoundingClientRect();
        return row.getBoundingClientRect().bottom <= footer.top && footer.bottom <= innerHeight && row.scrollWidth <= row.clientWidth;
      }));
      await restart.click();
      await notice.getByRole('status').filter({ hasText: /export is running/ }).waitFor();
      await page.evaluate(() => window.setUpdate({ status: 'installing', version: '1.1.0' }));
      await notice.getByRole('status').filter({ hasText: 'Restarting' }).waitFor();
      assert.equal(await notice.getByRole('button').count(), 0);
      await page.evaluate(() => window.setUpdate(null));
      await notice.waitFor({ state: 'detached' });

      await edge.press('ArrowRight');
      await edge.press('ArrowRight');

      await sidebarName('Brand story').hover();
      await sidebar.locator(`[data-project-more="${projects[1].id}"]`).click();
      await page.getByRole('menuitem', { name: /^Rename\b/ }).click();
      await sidebar.getByRole('textbox').fill('Brand story cut');
      await page.keyboard.press('Enter');
      await item('Brand story cut').waitFor();
      await item('Brand story cut').click();
      await page.keyboard.press('F2');
      const rename = item('Brand story cut').getByRole('textbox');
      await rename.press('Escape');
      await editName('Brand story cut');
      await rename.fill('Brand story final');
      await page.keyboard.press('Enter');
      await item('Brand story final').waitFor();
      await sidebarName('Brand story final').waitFor();
      await sidebarToggle.click();
      assert.deepEqual(
        await page.evaluate(() => window.openedProjects),
        [],
        'committing a rename does not open the project',
      );
      await item('Brand story final').click({ button: 'right' });
      const removeFromList = page.getByRole('menuitem', { name: 'Remove from list', exact: true });
      await removeFromList.waitFor();
      assert.equal(await page.getByRole('menuitem', { name: 'Cut', exact: true }).count(), 0);
      assert.equal(await page.getByRole('menuitem', { name: 'Delete', exact: true }).count(), 1);
      assert.equal(await page.getByRole('menuitem', { name: 'Select', exact: true }).count(), 0);
      await page.keyboard.press('Escape');
      await item('Brand story final').getByRole('button', { name: 'More', exact: true }).focus();
      await page.keyboard.press('Space');
      await removeFromList.waitFor();
      assert.deepEqual(await page.evaluate(() => window.openedProjects), [], 'Space on the menu button opens its menu');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+F10');
      await removeFromList.waitFor();
      await page.keyboard.press('Escape');

      await item('Clients').dblclick();
      await item('Campaigns').waitFor();
      assert.equal(await item('Field notes').count(), 0, 'double click stops in the intended folder');
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await item('Clients').waitFor();
      await page.getByRole('button', { name: 'Forward', exact: true }).click();
      await item('Campaigns').dblclick();
      await item('Field notes').waitFor();
      await search.fill('no such project');
      assert.equal(await projectBrowser.getByRole('option').count(), 0);
      assert.equal(await title.textContent(), 'Campaigns');
      assert.equal(await currentFolder.textContent(), 'Campaigns');
      await search.press('Escape');
      await item('Field notes').waitFor();
      assert.equal(await search.inputValue(), '', 'Escape clears the query');
      /* one level up: the folder before it on the path */
      await projectBrowser.getByRole('navigation', { name: 'Folder path', exact: true }).getByRole('button', { name: 'Clients', exact: true }).click();
      await item('Campaigns').waitFor();
      await projectBrowser
        .getByRole('navigation', { name: 'Folder path', exact: true })
        .getByRole('button', { name: 'Projects', exact: true })
        .click();

      await item('Clients').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to folder', exact: true }).click();
      const folderPicker = page.getByRole('dialog', { name: 'Move “Clients”', exact: true });
      await folderPicker.getByRole('treeitem', { name: 'Archive', exact: true }).waitFor();
      assert.equal(await folderPicker.getByRole('treeitem', { name: 'Campaigns', exact: true }).count(), 0);
      await page.keyboard.press('Escape');

      await item('Brand story final').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to folder', exact: true }).click();
      const projectPicker = page.getByRole('dialog', { name: 'Move “Brand story final”', exact: true });
      const rootRow = projectPicker.getByRole('treeitem', { name: /^Projects\b/ });
      const rootIcon = rootRow.locator('svg.lucide-folders');
      await rootIcon.waitFor();
      const root = await rootRow.boundingBox();
      const glyph = await rootIcon.boundingBox();
      const child = await projectPicker.getByRole('treeitem', { name: 'Archive', exact: true }).locator('svg').boundingBox();
      assert.ok(glyph.x - root.x < 12, 'the root icon aligns to the start of its row');
      assert.ok(child.x - glyph.x > 16, 'the first folder is nested one level below Projects');
      const moved = page.waitForResponse((r) => r.url().endsWith(`/api/projects/${projects[1].id}/folder`) && r.request().method() === 'PUT');
      await projectPicker.getByRole('treeitem', { name: 'Archive', exact: true }).dblclick();
      assert.ok((await moved).ok());
      await item('Archive').dblclick();
      await item('Brand story final').waitFor();
      assert.equal((await api('projects')).projects.find((p) => p.id === projects[1].id).folderId, archive.id);
      await projectBrowser
        .getByRole('navigation', { name: 'Folder path', exact: true })
        .getByRole('button', { name: 'Projects', exact: true })
        .click();

      // Real HTML drag/drop files a project into a folder, without opening it.
      await item('Alpine launch').dragTo(item('Clients'));
      await page.waitForFunction(
        (id) => !document.querySelector(`[data-browser-item="project:${id}"]`),
        projects[0].id,
      );
      assert.equal((await api('projects')).projects.find((p) => p.id === projects[0].id).folderId, clients.id);
      const searchTop = (await search.boundingBox()).y;
      await search.fill('Field');
      await item('Field notes').waitFor();
      assert.equal(await projectBrowser.getByRole('option').count(), 1);
      assert.equal(await title.textContent(), 'Projects');
      assert.equal(await currentFolder.textContent(), 'Projects');
      assert.equal(await projectBrowser.getAttribute('data-icon-size'), 'list');
      assert.equal((await search.boundingBox()).y, searchTop);
      await search.fill('Campaign');
      await item('Campaigns').waitFor();
      await search.press('Escape');
      await item('Archive').waitFor();

      // Empty-space marquee selects intersecting rows, and clearing it leaves the browser focused.
      const first = await item('Archive').boundingBox();
      const third = await item('Coastal journal').boundingBox();
      const surfaceBox = await surface.boundingBox();
      await page.mouse.move(surfaceBox.x + 3, first.y + 2);
      await page.mouse.down();
      await page.mouse.move(third.x + third.width - 3, third.y + third.height - 2, { steps: 8 });
      await page.mouse.up();
      assert.ok((await selected().count()) >= 3, 'dragging empty space selects intersecting items');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+Shift+n');
      const newFolder = item('Untitled folder').getByRole('textbox');
      await newFolder.fill('Deliverables');
      await page.keyboard.press('Enter');
      await item('Deliverables').waitFor();

      await chooseView('Small icons', 'small');
      if (screenshotDir) {
        await mkdir(screenshotDir, { recursive: true });
        await page.screenshot({ path: join(screenshotDir, 'projects-grid.png') });
      }
      await page.mouse.move(10, 940);
      await chooseView('List', 'list');
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'projects-list.png') });
      await page.reload();
      await showProjects();
      await item('Deliverables').waitFor();
      assert.equal(
        await projectBrowser.getAttribute('data-icon-size'),
        'list',
        'view preference survives reopening',
      );

      if (screenshotDir) {
        await page.evaluate(() => localStorage.setItem('openfilm.language', 'zh-CN'));
        await page.reload();
        await showProjects();
        await item('Clients').waitFor();
        await page.mouse.move(10, 940);
        await page.screenshot({ path: join(screenshotDir, 'projects-list-zh.png') });
        await chooseView('小图标', 'small');
        await page.mouse.move(10, 940);
        await page.screenshot({ path: join(screenshotDir, 'projects-grid-zh.png') });
        await page.setViewportSize({ width: 600, height: 780 });
        assert.equal(
          await projectsPage.evaluate((el) => el.scrollWidth > el.clientWidth),
          false,
          'the projects page fits a narrow window',
        );
        await page.setViewportSize({ width: 1440, height: 960 });
        await chooseView('列表', 'list');
        await page.evaluate(() => localStorage.setItem('openfilm.language', 'en'));
        await page.reload();
        await showProjects();
        await item('Clients').waitFor();
      }

      // A mixed selection asks once, includes nested projects, and can be cancelled.
      await item('Clients').click();
      await item('Coastal journal').click({ modifiers: ['Meta'] });
      await page.keyboard.press('Delete');
      const confirm = page.getByRole('dialog', { name: 'Delete selected items?', exact: true });
      await confirm.waitFor();
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal((await api('projects')).projects.length, 6);
      await surface.focus();
      await page.keyboard.press('Delete');
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
      await item('Clients').waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.querySelectorAll('[data-browser-item]').length === 4);
      await page.waitForFunction(async () => (await (await fetch('/api/projects')).json()).projects.length === 3);
      const remaining = (await api('projects')).projects.map((p) => p.id);
      assert.ok(
        !remaining.includes(projects[0].id) &&
          !remaining.includes(projects[2].id) &&
          !remaining.includes(projects[5].id),
        'folder descendants and individually selected projects are deleted',
      );
      assert.equal(
        (await api('projects/folders')).folders.some((f) => f.id === nested.id),
        false,
      );

      const hidden = projects.slice(3, 5);
      const films = await Promise.all(hidden.map((project) => readFile(join(project.path, 'film.html'), 'utf8')));
      await item('Design in motion').click();
      await item('Evening light').click({ modifiers: ['Meta'] });
      await item('Evening light').click({ button: 'right' });
      await removeFromList.click();
      await item('Evening light').waitFor({ state: 'detached' });
      await page.reload();
      await showProjects();
      await item('Archive').waitFor();
      const listed = (await api('projects')).projects.map((p) => p.id);
      assert.ok(hidden.every((project) => !listed.includes(project.id)), 'removed projects stay off the list after a rescan');
      assert.deepEqual(await Promise.all(hidden.map((project) => readFile(join(project.path, 'film.html'), 'utf8'))), films);
      const { project: reopened } = await api('projects', 'POST', { path: projects[4].path, create: false });
      assert.equal(reopened.id, projects[4].id);
      await page.reload();
      await showProjects();

      /* The toolbar can also create folders. The bin shares the project browser’s history. */
      await projectBrowser.locator('[data-projects-new-folder]').click();
      await newFolder.fill('Final cuts');
      await page.keyboard.press('Enter');
      await item('Final cuts').waitFor();
      await projectBrowser.locator('[data-open-recycle-bin]').click();
      await projectsPage.locator('[data-recycle-bin]').waitFor();
      assert.equal(await page.locator('[data-chat-home-page]').count(), 0);
      await page.keyboard.press('Meta+[');
      await item('Evening light').dblclick();
      await page.waitForFunction(() => window.openedProjects.length === 1);
      assert.deepEqual(
        await page.evaluate(() => window.openedProjects),
        [projects[4].id],
        'double click opens the project once',
      );
      await page.reload();
      await showProjects();
      const destination = await item('Final cuts').getAttribute('data-browser-folder');
      await item('Final cuts').dblclick();
      await projectBrowser.getByRole('heading', { name: 'Final cuts', exact: true }).waitFor();
      await starts.locator('[data-start="new"]').click();
      await page.waitForFunction(() => window.openedProjects.length === 1);
      const opened = await page.evaluate(() => window.openedProjects[0]);
      assert.equal((await api('projects')).projects.find(p => p.id === opened).folderId, destination,
        'the primary New project action creates the film inside the current folder');
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await studio?.close();
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  },
);
