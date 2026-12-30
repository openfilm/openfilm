/** An offline desktop panel. Real download events, synthetic original, no account or network. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const shell = `
  import {createRoot} from 'react-dom/client';
  import {FestivalBadge} from './FestivalBadge';
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  window.show = owner => {
    window.owner = owner;
    root.render(<FestivalBadge key={owner} id="debut" en onClose={()=>root.render(null)} />);
  };
  window.reads = [];
  window.fetch = async (path,init) => {
    window.reads.push([path,init.headers['x-openfilm-account']]);
    if (path.endsWith('badges')) return Response.json({badges:[window.owner === 'recipient' ? 'premiere' : 'prelude']});
    if (window.owner !== 'recipient') throw new Error('No permission');
    return new Response('synthetic original', {headers:{'content-type':path.endsWith('.glb')?'model/gltf-binary':'image/webp'}});
  };
`;

test('anyone can flip a badge, only the recipient sees downloads for the selected side and the model', async () => {
  const script = await bundleFestival(shell);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ offline: true });
    await page.addScriptTag({ content: script });
    const button = name => page.getByRole('button', { name, exact: true });
    await page.evaluate(() => window.show(null));
    await button('Back').click();
    assert.equal(await button('Back').getAttribute('aria-pressed'), 'true');
    assert.equal(await button('3D model · GLB').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.reads), []);
    await page.evaluate(() => window.show('visitor'));
    await page.waitForFunction(() => window.reads.length > 0);
    assert.equal(await button('3D model · GLB').count(), 0);
    await page.evaluate(() => window.show('recipient'));
    for (const [label, file] of [['Image · Front', 'premiere.webp'], ['Image · Back', 'premiere-back.webp'], ['3D model · GLB', 'premiere.glb']]) {
      if (label.endsWith('Back')) await button('Back').click();
      const [item] = await Promise.all([page.waitForEvent('download'), button(label).click()]);
      assert.equal(item.suggestedFilename(), 'OpenFilm-' + file);
      assert.deepEqual(await page.evaluate(() => window.reads.at(-1)), ['/api/festival/badges/' + file, 'recipient']);
      await item.delete();
    }
    await page.evaluate(() => window.show(null));
    await button('Front').waitFor();
    assert.equal(await button('3D model · GLB').count(), 0);
  } finally {
    await browser.close();
  }
});
