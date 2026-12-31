import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { festivalAssets } from '../../../festival-assets.ts';

test('only live and preview builds ship festival artwork, including CSS backgrounds', async t => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const input = root + 'artwork-test.js';
  const live = 'VITE_OPENFILM_FESTIVAL_2027', preview = 'VITE_OPENFILM_FESTIVAL_PREVIEW';
  for (const key of [live, preview]) {
    const value = process.env[key];
    t.after(() => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
  for (const mode of ['off', live, preview]) {
    process.env[live] = mode === live ? '1' : '0';
    process.env[preview] = mode === preview ? '1' : '0';
    const result = await build({
      root, configFile: false, envDir: false, publicDir: false, logLevel: 'error',
      plugins: [festivalAssets(), {
        name: 'festival-art-fixture',
        resolveId(id) { if (id === input) return id; },
        load(id) {
          if (id === input) return `
            import cover from './art/film.webp';
            import trailer from './art/stills/first-solo.mp4';
            import split from './art/stills/first-solo-split.webm';
            import styles from './FestivalHub.module.css';
            window.festival = [cover, trailer, split, styles.projection];
          `;
        },
      }],
      build: { write: false, rollupOptions: { input } },
    });
    const assets = result.output.flatMap(file => file.type === 'asset' ? file.names : []);
    for (const name of ['film.webp', 'first-solo.mp4', 'first-solo-split.webm', 'midnight-press.webp']) {
      assert.equal(assets.includes(name), mode !== 'off', mode + ': ' + name);
    }
  }
});
