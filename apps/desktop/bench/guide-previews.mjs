/**
 * Refresh the welcome guide from a built desktop with
 *   node apps/desktop/bench/guide-previews.mjs [zh-CN ...]
 * Needs ffmpeg with libvpx-vp9. Uses isolated bench profiles and saved turns. No prompt, login or personal project is needed.
 */
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { saveSessions, saveTurn } from '../src/chat-store.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';
import { DESKTOP, benchDir, prepare } from './app.mjs';

const guide = join(DESKTOP, '../../packages/openfilm/studio/ui/src/components/first');
const output = join(guide, 'previews');
const source = join(guide, '../festival/art/stills/first-solo.mp4');
const stop = 3.375;
const fps = 24;
const photos = ['train', 'coast', 'latte', 'forest', 'market', 'lake', 'bicycle'];
const stories = {
  'zh-CN': {
    title: '小熊的首飞', chat: '飞出玩具房',
    projects: ['海岸慢车', '夏天的最后一天', '咖啡店的一天', '林间来信', '周末市集', '徒步日记', '单车环岛'],
    turns: [
      ['跟着纸飞机，一路飞出玩具房。', '镜头贴着机翼，穿过机库大门，一头扎进云里。'],
      ['让它变成小熊开的红色双翼机。', '变形藏在了云里。最后，小熊朝你挥了挥手。'],
    ],
  },
  en: {
    title: 'First Flight', chat: 'Out of the toy room',
    projects: ['The Coastal Train', 'Last Day of Summer', 'Morning Coffee', 'Forest Letters', 'Sunday Market', 'Trail Notes', 'Island by Bike'],
    turns: [
      ['Follow this paper plane out of the toy room.', 'We skim the wing and fly into a cloud.'],
      ['Make it a red biplane with a bear at the controls.', 'The cloud hides the cut. The bear waves at the end.'],
    ],
  },
  es: {
    title: 'El primer vuelo', chat: 'Fuera del cuarto de juegos',
    projects: ['El tren de la costa', 'El último día de verano', 'Café por la mañana', 'Cartas del bosque', 'El mercado', 'Diario de ruta', 'La isla en bici'],
    turns: [
      ['Sigue al avión de papel fuera del cuarto.', 'Rozamos el ala y entramos en una nube.'],
      ['Que salga un biplano rojo pilotado por un osito.', 'La nube oculta el cambio. Al final, el osito nos saluda.'],
    ],
  },
  ja: {
    title: 'くまの初飛行', chat: 'おもちゃの部屋から',
    projects: ['海辺の列車', '夏の終わり', '朝のカフェ', '森からの手紙', '週末の市場', '山歩き日記', '自転車で島一周'],
    turns: [
      ['この紙飛行機を追いかけて。', '翼をかすめて雲に飛び込みます。'],
      ['くまが操縦する赤い複葉機に変えて。', '雲の中で変身。最後にくまが手を振ります。'],
    ],
  },
  ko: {
    title: '꼬마 곰의 첫 비행', chat: '장난감 방을 떠나',
    projects: ['해안 열차', '여름의 마지막 날', '아침 커피', '숲에서 온 편지', '주말 시장', '산행 일기', '자전거로 섬 한 바퀴'],
    turns: [
      ['이 종이비행기를 따라가 줘.', '날개를 스치며 구름 속으로 들어가요.'],
      ['곰이 모는 빨간 복엽기로 바꿔 줘.', '구름 속에서 변신해요. 마지막엔 곰이 손을 흔들어요.'],
    ],
  },
};

function frame(time) {
  const jpg = execFileSync('ffmpeg', ['-loglevel', 'error', '-ss', String(time), '-i', source,
    '-frames:v', '1', '-vf', 'scale=288:162', '-f', 'image2pipe', '-c:v', 'mjpeg', '-']);
  return 'data:image/jpeg;base64,' + jpg.toString('base64');
}

const references = [0, 0.9, 1.45].map(t => ({ name: 'ref-' + t + '.jpg', kind: 'image', thumb: frame(t) }));

// The sidebar orders projects by creation time. Chat uses their actual posters,
// Studio expands the current project's conversation below its folder.
async function fixture(dir, { title, chat, projects, turns }) {
  const roots = [];
  const film = tracks => filmHtml({ stage: { w: 1920, h: 1080 }, tracks });
  for (const [i, photo] of photos.entries()) {
    const folder = join(dir, 'projects', projects[i]);
    await mkdir(join(folder, 'assets'), { recursive: true });
    const src = 'assets/' + photo + '.jpg';
    await copyFile(join(guide, 'samples', photo + '.jpg'), join(folder, src));
    await writeFile(join(folder, 'film.html'), film([{ clips: [{ id: photo, src, at: 0, time: [0, 4] }] }]));
    roots.push(folder);
  }
  const root = join(dir, 'projects', title);
  await mkdir(join(root, 'assets'), { recursive: true });
  const src = 'assets/flight.mp4';
  execFileSync('ffmpeg', ['-loglevel', 'error', '-i', source, '-map', '0:v:0', '-c:v', 'copy', join(root, src)]);
  // A local wind effect for the cuts. The guide itself is silent.
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
    'anoisesrc=d=6:c=pink:s=12,lowpass=f=800,tremolo=f=0.42:d=0.75,afade=t=in:d=1,afade=t=out:st=4.5:d=1.5',
    join(root, 'assets/wind.wav')]);
  await writeFile(join(root, 'film.html'), film([
    { clips: [
      { id: 'takeoff', src, at: 0, time: [0, 2] },
      { id: 'clouds', src, at: 2, time: [2, 4.5] },
      { id: 'wave', src, at: 4.5, time: [4.5, 6] },
    ] },
    { clips: [{ id: 'wind', src: 'assets/wind.wav', at: 0, time: [0, 6] }] },
  ]));
  const stamp = new Date().toISOString();
  saveSessions(root, { last: 'film', sessions: [{ id: 'film', title: chat, turns: 2, agent: 'byok', createdAt: stamp, updatedAt: stamp }] });
  for (const [i, [prompt, answer]] of turns.entries()) {
    const at = new Date(Date.now() - 1000 + i * 1000).toISOString();
    const attachments = i ? [] : references;
    saveTurn(root, {
      turn: { id: 'local:guide-' + i, sessionId: 'film', prompt, attachments, status: 'ready', createdAt: at, updatedAt: at },
      items: [{ id: 'reply-' + i, kind: 'text', text: answer }],
    });
  }
  return [...roots, root];
}

async function find(app, pathname) {
  for (let i = 0; i < 300; i++) {
    const page = app.context().pages().find(p => p.url().startsWith('http://127.0.0.1:') && new URL(p.url()).pathname === pathname);
    if (page) return page;
    await delay(100);
  }
  throw new Error('Desktop did not open ' + pathname);
}

async function capture(page, language, theme, mode) {
  await page.locator('[data-app-mode="' + mode + '"]').waitFor();
  await page.locator(mode === 'chat' ? '[data-screening-controls]' : '[data-block-id]').first().waitFor();
  await page.locator('#of-chat').getByText(stories[language].turns.at(-1)[1]).first().waitFor();
  // No nested window controls in the guide. Only the isolated capture is affected.
  await page.evaluate(() => { document.documentElement.dataset.hostTitlebarInset = 'none'; });
  await page.addStyleTag({ content: `
    [data-editor-fullscreen],
    [data-screening-controls] button[aria-pressed]:last-child,
    [data-viewer-pane] button[aria-pressed]:last-child,
    [data-timeline] button:has(.lucide-zoom-in, .lucide-zoom-out),
    [data-timeline] .tl-zoom, [data-timeline-linkage] + span { display: none !important; }
  ` });
  await page.evaluate(() => document.fonts.ready);
  if (mode === 'chat') {
    await page.waitForFunction(count => {
      const covers = [...document.querySelectorAll('[data-project-cover] img')];
      return covers.length === count && covers.every(img => img.complete && img.naturalWidth);
    }, photos.length + 1);
    const strip = page.locator('[data-screening] [role="slider"][aria-label="film"]');
    await strip.click({ position: { x: (await strip.boundingBox()).width * stop / 6, y: 16 } });
  } else {
    const ruler = page.locator('[data-timeline] [role="slider"][data-zoom-layer]');
    const first = await page.locator('[data-block-id]').first().boundingBox();
    await ruler.click({ position: { x: first.width * stop / 2, y: 8 } });
  }
  await page.mouse.move(414, 10);
  // Let the local player and timeline composite the selected frame and image strips.
  await delay(1600);
  // A single short, silent clip fits over the player of either mode. Guard
  // against stale crops if the desktop layout or translated text changes.
  const player = await page.locator(mode === 'chat' ? '[data-film-picture]' : '[data-viewer-picture] iframe').first().boundingBox();
  const expected = mode === 'chat' ? [588, 112.5, 588, 331] : [671, 86, 422, 237];
  assert.ok([player.x, player.y, player.width, player.height].every((n, i) => Math.abs(n - expected[i]) < 2),
    'Align the movie in Small.module.css with the new player bounds: ' + JSON.stringify(player));
  assert.ok((await page.locator('#of-chat img').first().boundingBox()).y >= 46, 'The first message should be fully visible');
  const places = page.locator('[data-project-sidebar] [data-navigation-page]:visible');
  assert.deepEqual(await places.evaluateAll(rows => rows.map(row => row.dataset.navigationPage)),
    ['home', 'projects', 'library', 'tools'], 'Capture the full sidebar in both workspaces');
  const screenshot = await page.screenshot({ scale: 'device' });
  assert.deepEqual([screenshot.readUInt32BE(16), screenshot.readUInt32BE(20)], [2400, 1280],
    'Capture the full 1200 × 640 desktop window at 2× for the welcome guide');
  const data = await page.evaluate(async png => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', .92);
  }, screenshot.toString('base64'));
  assert.match(data, /^data:image\/webp;/);
  const name = [language, theme, mode].join('-') + '.webp';
  await writeFile(join(output, name), Buffer.from(data.split(',')[1], 'base64'));
  console.log(name);
}

async function render(language) {
  const dir = benchDir('guide');
  prepare(dir);
  let app;
  try {
    await writeFile(join(dir, 'data/window.json'), JSON.stringify({ bounds: { x: 40, y: 32, width: 1200, height: 640 }, chatOpen: true }));
    await writeFile(join(dir, 'data/agents.json'), JSON.stringify({
      shown: { codex: false, claude: false, openfilm: false, byok: true },
      byok: { models: [{ id: 'local', name: 'DeepSeek', model: 'demo', format: 'chat', baseUrl: 'http://127.0.0.1:1/v1' }] },
    }));
    const roots = await fixture(dir, stories[language]);
    const { PATH } = await loginShellEnvironment();
    app = await electron.launch({
      executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP, '--force-device-scale-factor=2'], cwd: DESKTOP,
      env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
    });
    const home = await find(app, '/');
    await home.locator('[data-first="welcome"]').press('Escape');
    await home.locator('[data-chat-home-page]').waitFor();
    await home.evaluate(lang => {
      localStorage.setItem('openfilm.language', lang);
      localStorage.setItem('openfilm.theme', 'light');
    }, language);
    const server = JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8'));
    let id;
    for (const root of roots) {
      const response = await fetch(server.origin + '/api/projects', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': server.key },
        body: JSON.stringify({ path: root, create: false }),
      });
      assert.ok(response.ok);
      id = (await response.json()).project.id;
    }
    await home.evaluate(project => window.openfilmNative.tabs.open(project), id);
    const page = await find(app, '/projects/' + id);
    page.setDefaultTimeout(18000);
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await page.evaluate(() => {
          localStorage.setItem('openfilm.theme', 'dark');
          localStorage.setItem('openfilm.mode', 'chat');
        });
        await page.reload();
      }
      await capture(page, language, theme, 'chat');
      await page.locator('[data-app-mode-option=studio]').first().click();
      await capture(page, language, theme, 'studio');
    }
  } finally {
    await app?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}

await mkdir(output, { recursive: true });
// Show takeoff while the decoder starts, without flashing the ending first.
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', source, '-frames:v', '1',
  '-vf', 'scale=896:504', '-q:v', '3', '-update', '1', join(output, 'takeoff.jpg')]);
// The final frame is also the resting frame in both desktop captures.
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', source, '-map', '0:v:0', '-an',
  '-vf', 'fps=' + fps + ',scale=896:504', '-frames:v', String(stop * fps + 1),
  '-c:v', 'libvpx-vp9', '-threads', '4', '-row-mt', '1', '-speed', '3', '-crf', '28', '-b:v', '0',
  join(output, 'flight.webm')]);
for (const language of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(stories)) await render(language);
