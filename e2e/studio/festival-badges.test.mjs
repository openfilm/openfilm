/** An offline desktop panel. Real download events, synthetic original, no account or network. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const shell = `
  import {createRoot} from 'react-dom/client';
  import {FestivalBadge} from './FestivalBadge';
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  window.show = (owner, id='debut', en=true) => {
    window.owner = owner;
    root.render(<FestivalBadge key={owner+id} id={id} en={en} onClose={()=>root.render(null)} />);
  };
  window.reads = [];
  const load = window.fetch;
  window.fetch = async (path,init) => {
    if (path.startsWith('data:')) { await window.hold; return load(path,init); }
    window.reads.push([path,init.headers['x-openfilm-account']]);
    if (path.endsWith('badges')) return Response.json({badges:[window.owner === 'recipient' ? 'premiere' : window.owner === 'maker' ? 'makers' : 'prelude']});
    if (window.owner !== 'recipient' && window.owner !== 'maker') throw new Error('No permission');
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

test('a short drag makes a fine adjustment, a deliberate sweep flips the badge without snapping on release', async t => {
  const browser = await chromium.launch({headless:true});
  t.after(() => browser.close());
  const page = await browser.newPage({offline:true});
  await page.addScriptTag({content:await bundleFestival(shell)});
  await page.evaluate(() => window.show(null));
  const stage = page.locator('[data-badge-preview] button[aria-describedby]');
  const angle = () => stage.evaluate(el => parseFloat(el.style.getPropertyValue('--turn')));
  const face = await stage.locator(':scope > span').boundingBox();
  const x = face.x + face.width * .15, y = face.y + face.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 16, y + 2);
  const fine = await angle();
  assert.ok(fine > 1 && fine < 9, String(fine));
  await page.mouse.up();
  assert.equal(await angle(), fine);
  await stage.press('Home');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + .68 * face.width, y, {steps:10});
  await page.mouse.up();
  assert.ok(Math.abs(await angle() - 180) < 2);
  await stage.press('ArrowLeft');
  assert.ok(Math.abs(await angle() - 175) < 2);
  await stage.press('Home');
  await stage.click();
  assert.equal(Math.abs(await angle() % 360), 180);
});

test('Community Maker visitors can turn both faces but only this award holder can download the originals', async t => {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true });
  await page.addScriptTag({ content:await bundleFestival(shell) });
  const button = name => page.getByRole('button', { name, exact:true });
  await page.evaluate(() => window.show('recipient', 'contribute', false));
  await page.getByRole('dialog', { name:'社区共创者徽章' }).waitFor();
  await button('背面').click();
  await page.waitForFunction(() => window.reads.length > 0);
  assert.equal(await page.getByRole('button', {name:/GLB/}).count(), 0);
  await page.evaluate(() => window.show('maker', 'contribute'));
  await page.getByRole('dialog', { name:'Community Maker badge' }).waitFor();
  for (const [label, suffix] of [['Image · Front', '.webp'], ['Image · Back', '-back.webp'], ['3D model · GLB', '.glb']]) {
    if (label.endsWith('Back')) await button('Back').click();
    const [file] = await Promise.all([page.waitForEvent('download'), button(label).click()]);
    assert.equal(file.suggestedFilename(), 'OpenFilm-makers' + suffix);
    assert.deepEqual(await page.evaluate(() => window.reads.at(-1)), ['/api/festival/badges/makers' + suffix, 'maker']);
    await file.delete();
  }
});

test('the preview is a photograph, then the medal in its place unseen, and a flat coin when 3D is gone', async t => {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true, reducedMotion:'reduce' });
  await page.addScriptTag({ content:await bundleFestival(shell, {}, false, true) });
  const disc = page.locator('[data-badge-preview] button[aria-describedby] > span');
  // What the disc covers on the screen, and its picture, with the photograph, the canvas (relief) or the coin.
  const drawn = async what => {
    await disc.evaluate((el, what) => { el.dataset.drawn = what; }, what);
    const box = await disc.boundingBox(), room = box.width * .2;
    const clip = { x:box.x - room, y:box.y - room, width:box.width + 2 * room, height:box.height + 2 * room };
    const shot = await page.screenshot({ clip });
    await disc.evaluate(el => { el.style.visibility = 'hidden'; el.classList.add('gone'); });
    await page.addStyleTag({ content:'.gone * { visibility:hidden !important; }' });
    const bare = await page.screenshot({ clip });
    await disc.evaluate(el => { el.style.visibility = ''; el.classList.remove('gone'); });
    return page.evaluate(async shots => {
      const [a, b] = await Promise.all(shots.map(async shot => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + shot;
        await image.decode();
        const at = new OffscreenCanvas(image.width, image.height).getContext('2d');
        at.drawImage(image, 0, 0);
        return at.getImageData(0, 0, image.width, image.height);
      }));
      let left = a.width, right = 0, top = a.height, bottom = 0;
      const light = [];
      for (let i = 0; i < a.data.length; i += 4) {
        light.push((a.data[i] + a.data[i + 1] + a.data[i + 2]) / 3);
        if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) < 60) continue;
        const x = i / 4 % a.width, y = Math.floor(i / 4 / a.width);
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      return { width:right - left, height:bottom - top, middle:(left + right) / 2, light };
    }, [shot.toString('base64'), bare.toString('base64')]);
  };
  const apart = (a, b) => a.light.reduce((sum, n, i) => sum + Math.abs(n - b.light[i]), 0) / a.light.length;
  const stage = page.locator('[data-badge-preview] button[aria-describedby]');
  for (const id of ['beta', 'debut', 'invite', 'contribute']) {
    await page.evaluate(id => { window.hold = new Promise(done => { window.release = done; }); window.show(null, id); }, id);
    await page.locator('[data-badge-preview="' + id + '"] span[data-drawn="photo"]').waitFor();
    await disc.locator(':scope > img').evaluate(img => img.decode());
    const photo = await drawn('photo');
    await page.evaluate(() => window.release());
    await page.locator('[data-badge-preview="' + id + '"] span[data-drawn="relief"]').waitFor({ timeout:20000 });
    const relief = await drawn('relief'), coin = await drawn('coin');
    t.diagnostic(id + ' photograph to medal ' + apart(photo, relief).toFixed(2) + ', across ' + photo.width + ' and ' + relief.width);
    for (const key of ['width', 'height', 'middle']) assert.ok(Math.abs(relief[key] - photo[key]) <= 2, id + ' ' + key + ' stays: ' + photo[key] + ', then ' + relief[key]);
    assert.ok(apart(photo, relief) < 2, id + ' does not change to the eye: ' + apart(photo, relief));
    for (const key of ['width', 'height', 'middle']) assert.ok(Math.abs(relief[key] - coin[key]) < coin.width * .03, id + ' ' + key + ': ' + relief[key] + ', the coin ' + coin[key]);
    assert.ok(apart(relief, coin) < 18, id + ' shows the same face: ' + apart(relief, coin));
    // Turned the way the coin turns.
    await stage.press('Shift+ArrowRight');
    const right = await drawn('relief'), like = await drawn('coin');
    await stage.press('Home');
    await stage.press('Shift+ArrowLeft');
    const unlike = await drawn('coin');
    t.diagnostic(id + ' front ' + apart(relief, coin).toFixed(1) + ', turned ' + apart(right, like).toFixed(1) + ', the other way ' + apart(right, unlike).toFixed(1));
    assert.ok(apart(right, like) < apart(right, unlike), id + ' turns the same way');
    await disc.evaluate(el => { el.dataset.drawn = 'relief'; });
  }
  await page.evaluate(() => document.querySelector('[data-badge-preview] canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.locator('[data-badge-preview] span[data-drawn="coin"]').waitFor();
});
