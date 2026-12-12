import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { FILM_MODELS_MOST, findModels, modelChoice, modelChoices, modelName, modelsAmong, withModel } from './film-models.ts';
import { FILM_MODEL_MAKERS } from './film-model-list.ts';
import { markOfMaker } from './model-boards.ts';
import { MARKS } from './provider-marks.ts';

test('the models offered are the twenty makers\' language models, each once, by maker, each maker\'s newest first', () => {
  const all = modelChoices();
  assert.equal(FILM_MODEL_MAKERS.length, 20);
  assert.equal(all.length, FILM_MODEL_MAKERS.reduce((n, m) => n + m.models.length, 0));
  assert.equal(all[0]!.name, 'Claude Fable 5.2');
  assert.deepEqual([...new Set(all.map((m) => m.maker))], FILM_MODEL_MAKERS.map((m) => m.maker));
  for (const { maker, models } of FILM_MODEL_MAKERS) {
    assert.ok(models.length > 0, maker);
    for (const [name, released] of models) assert.match(released, /^\d{4}-\d{2}-\d{2}$/, name);
    const days = models.map(([, released]) => released);
    assert.deepEqual(days, [...days].sort().reverse(), `${maker}: the newest first`);
  }
  assert.equal(new Set(all.map((m) => m.name.toLowerCase())).size, all.length);
  assert.ok(all.every((m) => m.name.length <= 40 && m.maker));
  /* the model alone: no effort, mode, speed tier or dated snapshot in a name */
  assert.ok(all.every((m) => !/\((max|x?high|medium|low|minimal|reasoning|non-reasoning)\)|highspeed|ultraspeed|-\d{4}$|\b\d{4}\b(?!\.)/i.test(m.name.replace(/Codestral \d\d\.\d\d/, ''))), JSON.stringify(all.filter((m) => /highspeed|ultraspeed|-\d{4}$/i.test(m.name))));
  /* only language models: none of the image, video, voice or music boards' */
  assert.equal(modelChoice('Eleven v4'), null);
  assert.equal(modelChoice('claude opus 5.5')?.name, 'Claude Opus 5.5');
  assert.equal(modelChoice('My own LoRA'), null);
});

test('a name is added once, as offered when it is, and one of one\'s own as written, up to eight', () => {
  assert.deepEqual(withModel([], ' claude   opus 5.5 '), ['Claude Opus 5.5']);
  assert.deepEqual(withModel(['Claude Opus 5.5'], 'CLAUDE OPUS 5.5'), ['Claude Opus 5.5']);
  assert.deepEqual(withModel(['Claude Opus 5.5'], '  我自己的   LoRA '), ['Claude Opus 5.5', '我自己的 LoRA']);
  assert.deepEqual(withModel([], 'x'.repeat(41)), []);
  assert.deepEqual(withModel([], 'two\u0007bells'), []);
  const full = Array.from({ length: FILM_MODELS_MOST }, (_, i) => `M${i}`);
  assert.deepEqual(withModel(full, 'GLM-5.4'), full);
  assert.equal(modelName('  '), '');
});

test('what is typed finds names that begin with it first, never one chosen; nothing typed, every one in order', () => {
  const found = findModels('qwen', []);
  assert.ok(found.length > 0 && found.every((m) => /qwen/i.test(m.name)), JSON.stringify(found));
  assert.ok(findModels('opus', []).some((m) => m.name === 'Claude Opus 5.5'));
  /* the very name first, before longer ones that begin with it */
  assert.equal(findModels('mistral large 4', [])[0]?.name, 'Mistral Large 4');
  assert.equal(findModels('gpt-5', [])[0]?.name, 'GPT-5');
  assert.equal(findModels('kimi k2', [])[0]?.name, 'Kimi K2');
  assert.ok(!findModels('opus', ['claude opus 5.5']).some((m) => m.name === 'Claude Opus 5.5'));
  assert.deepEqual(findModels('zzzz-nothing', []), []);
  assert.deepEqual(findModels('', []).map((m) => m.name), modelChoices().map((m) => m.name));
  assert.deepEqual(findModels('', ['Claude Fable 5.2'], 3).map((m) => m.name), ['Claude Mythos 5.2', 'Claude Haiku 5.5', 'Claude Sonnet 5.5']);
  /* a maker's name finds its models */
  assert.ok(findModels('anthropic', []).length > 3 && findModels('anthropic', []).every((m) => m.maker === 'Anthropic'));
});

test('every maker on the list has its mark or its logo', () => {
  const logos = new Set(readdirSync(new URL('../assets/makers/', import.meta.url)));
  const table = readFileSync(new URL('./maker-logos.ts', import.meta.url), 'utf8');
  const missing = [...new Set(modelChoices().map((m) => m.maker))].filter((maker) => {
    if (MARKS[markOfMaker(maker) as keyof typeof MARKS]) return false;
    const file = table.match(new RegExp(`^  "${maker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}": "([^"]+)",$`, 'm'))?.[1];
    return !file || !logos.has(file);
  });
  assert.deepEqual(missing, []);
});

test('the models among films: the most films first, each as the first film wrote it', () => {
  assert.deepEqual(modelsAmong([{ models: ['Kling 4.0', 'Claude Opus 5.5'] }, { models: ['claude opus 5.5'] }, {}, { models: ['Suno v6', 'Kling 4.0'] }]), ['Claude Opus 5.5', 'Kling 4.0', 'Suno v6']);
});
