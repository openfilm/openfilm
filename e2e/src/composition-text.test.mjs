// What the film plugin's server says of an export, as Cut tells it to the person: the two kept in step.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compositionName } from '../../plugins/film/server/composition-summary.mjs';
import { compositionText } from '../../plugins/cut/src/lib/composition-text.ts';

const words = (language) => {
  const { exportTray } = JSON.parse(readFileSync(new URL(`../../plugins/cut/i18n/${language}.json`, import.meta.url), 'utf8'));
  return (key) => exportTray.compositionRoutes[key.replace('plugin.cut.exportTray.compositionRoutes.', '')] ?? key;
};
const done = (route, reason) => compositionName({ route, reason, state: 'completed' });

test('how an export was composed is said in the person\'s language, product names as they are', () => {
  const zh = words('zh-CN');
  assert.equal(compositionText([done('metal', 'metal'), done('browser', 'metal-fallback'), done('browser', 'stage-effects')].join(' + '), zh), 'Metal + 浏览器渲染');
  assert.equal(compositionText([done('metal', 'metal-motion'), done('composition', 'x')].join(' + '), zh), 'Metal + HTML + 图层合成');
  assert.equal(compositionText(done('compose', 'cuda-grade'), zh), 'cuda 调色');
});

test('no English is left of a route in another language', () => {
  for (const language of ['zh-CN', 'ja', 'ko', 'es']) for (const reason of ['compose', 'validated-layer-plan', 'validated-footage-plan', 'completed-chunk', 'selected-ranges']) {
    const said = compositionText(done('browser', reason), words(language));
    assert.doesNotMatch(said, /\b(?:Browser|Checkpoint|layers|footage|unavailable|Native|plugin)\b/, `${language} ${reason}`);
  }
});
