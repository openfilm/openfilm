import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { checkSources } from './check-media-sources.mjs';
import { fetchFfmpeg, ffmpegAssets } from '../src/ffmpeg-runtime.mjs';
import { prepareMediaNotices, shellInfo, verifyBrowserRelease, verifyFfmpegRelease, verifyMediaNotices } from './media-notices.mjs';

const playwright = fileURLToPath(new URL('../node_modules/playwright-core/', import.meta.url));

function fixture(t) {
  const runtime = mkdtempSync(join(tmpdir(), 'of-media-'));
  t.after(() => rmSync(runtime, { force: true, recursive: true }));
  const root = join(runtime, 'ms-playwright');
  mkdirSync(root);
  return { runtime, root };
}

test('the locked Playwright version has reviewed notices for all release platforms', (t) => {
  const { runtime, root } = fixture(t);
  const { browsers } = JSON.parse(readFileSync(join(playwright, 'browsers.json'), 'utf8'));
  const extras = browsers.filter(b => ['ffmpeg', 'winldd'].includes(b.name)).map(b => join(root, `${b.name}-${b.revision}`));
  for (const dir of extras) mkdirSync(dir);
  for (const [platform, arch, target] of [
    ['darwin', 'arm64', 'mac-arm64'], ['darwin', 'x64', 'mac-x64'],
    ['linux', 'x64', 'linux64'], ['win32', 'x64', 'win64'], ['win32', 'arm64', 'win64'],
  ]) {
    prepareMediaNotices(runtime, playwright, platform, arch);
    const source = readFileSync(join(root, 'SOURCE'), 'utf8');
    for (const file of ['ABOUT', 'LICENSE.headless_shell']) assert.ok(source.includes(`chrome-headless-shell-${target}/${file}`));
    assert.ok(source.includes(`/${target}/chrome-headless-shell-${target}.zip`));
    assert.ok(extras.every(dir => !existsSync(dir)), 'no recording FFmpeg or installer diagnostics');
  }
});

test('an unreviewed Playwright revision stops packaging before touching files', (t) => {
  const { runtime, root } = fixture(t);
  writeFileSync(join(runtime, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium-headless-shell', revision: '99999' }] }));
  assert.throws(() => prepareMediaNotices(runtime, runtime, 'linux', 'x64'), /Review the new Playwright/);
  assert.equal(existsSync(join(root, 'SOURCE')), false);
});

test('packaged media checks reject missing or stale attribution and unexpected additional programs', async (t) => {
  const { runtime, root } = fixture(t);
  const ffmpeg = join(runtime, 'ffmpeg');
  mkdirSync(ffmpeg);
  for (const name of ['ffmpeg', 'ffprobe']) writeFileSync(join(ffmpeg, name), 'fixture');
  await fetchFfmpeg(ffmpeg, { platform: 'darwin', arch: 'arm64' });
  prepareMediaNotices(runtime, playwright, 'darwin', 'arm64');
  const verify = () => verifyMediaNotices(runtime, 'darwin', 'arm64');
  const source = join(ffmpeg, 'SOURCE');
  const text = readFileSync(source);
  writeFileSync(source, 'wrong build');
  assert.throws(verify, /Incorrect FFmpeg source/);
  writeFileSync(source, text);
  mkdirSync(join(root, 'ffmpeg-9999'));
  assert.throws(verify, /Unexpected browser runtime ffmpeg-9999/);
  rmSync(join(root, 'ffmpeg-9999'), { recursive: true });
  const browser = join(root, 'chromium_headless_shell-1248', 'chrome-headless-shell-mac-arm64');
  mkdirSync(browser, { recursive: true });
  writeFileSync(join(browser, 'chrome-headless-shell'), 'fixture');
  assert.throws(verify, /ABOUT/);
  writeFileSync(join(browser, 'ABOUT'), 'truncated');
  assert.throws(verify, /Unexpected media notice content.*ABOUT/);
  writeFileSync(join(root, 'SOURCE'), 'wrong build');
  assert.throws(verify, /Incorrect browser source/);
  writeFileSync(join(ffmpeg, 'LICENSE'), 'GNU GENERAL PUBLIC LICENSE');
  assert.throws(verify, /Unexpected media notice content.*LICENSE/);
});

test('Windows ARM cannot silently acquire an untracked FFmpeg distribution', (t) => {
  const { runtime } = fixture(t);
  mkdirSync(join(runtime, 'ffmpeg'));
  assert.throws(() => verifyMediaNotices(runtime, 'win32', 'arm64'), /Unexpected FFmpeg distribution/);
});

test('all target browsers have pinned contents and incomplete browser trees are rejected', async (t) => {
  const { runtime, root } = fixture(t);
  for (const [platform, arch] of [['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'x64'], ['win32', 'arm64'], ['linux', 'x64']]) {
    const info = shellInfo(platform, arch);
    assert.match(info.filesDigest, /^[a-f0-9]{64}$/);
    const browser = join(root, info.directory, info.folder);
    mkdirSync(join(browser, 'locales'), { recursive: true });
    writeFileSync(join(browser, 'locales', 'en.pak'), 'fixture');
    await assert.rejects(verifyBrowserRelease(runtime, platform, arch), /Browser files differ/);
  }
});

test('online preflight pairs original assets with their release SHA-256 and checks source links', async () => {
  const keys = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'];
  const assets = keys.flatMap(ffmpegAssets).map(asset => ({ browser_download_url: asset.url, digest: 'sha256:' + asset.sha256 }));
  const manifests = [], links = [];
  await checkSources(async (url, method) => {
    if (method === 'HEAD') return links.push(url);
    manifests.push(url);
    return { assets };
  });
  assert.equal(manifests.length, 3, 'both Mac builds have the same release');
  assert.ok(links.some(link => link.includes('/archive/945159fc5ba05803b630b64bfe62ace6d50b85ad.tar.gz')));
  assert.equal(links.filter(link => link.includes('chrome-for-testing-public/')).length, 4);
  assert.ok(!links.some(link => link.includes('/releases/download/')), 'asset requests use the releases API');
  assets.at(-1).digest = 'sha256:wrong';
  await assert.rejects(checkSources(async () => ({ assets })), /SHA-256.*essentials_build/);
});

test('an existing executable still has to match the reviewed FFmpeg distribution', async t => {
  const { runtime } = fixture(t);
  mkdirSync(join(runtime, 'ffmpeg'));
  writeFileSync(join(runtime, 'ffmpeg', 'ffmpeg'), 'not the pinned binary');
  await assert.rejects(verifyFfmpegRelease(runtime, 'darwin', 'arm64'), /Unreviewed media executable/);
});
