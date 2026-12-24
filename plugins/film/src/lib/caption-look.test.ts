import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_DEFAULTS, captionHasLook, captionLookSet, captionPresetOf, captionPresetSet, fromInspector, lookDecls, lookVars, sizeOf, toInspector, varsOf } from './caption-look.ts';

test('a caption\'s look from before (plain CSS) read as the text\'s variables, and given up for them once changed', () => {
  const rule = { font: '700 4cqmin/1.45 "PingFang SC", sans-serif', color: '#ffffff', background: 'none', '-webkit-text-stroke': '0.08em #000000', 'paint-order': 'stroke fill' };
  assert.deepEqual(varsOf(rule), {
    '--size': '4cqmin', '--weight': '700', '--font': '"PingFang SC", sans-serif', '--color': '#ffffff',
    '--stroke': '0.08em', '--stroke-color': '#000000', '--box': 'transparent', 'line-height': '1.45',
  });
  const decls = lookDecls(rule, { '--color': '#ffd400' });
  assert.equal(decls['--color'], '#ffd400');
  assert.equal(decls['--font'], '"PingFang SC", sans-serif', 'the rest of its look kept');
  assert.equal(decls.font, null);
  assert.equal(decls.color, null);
  assert.equal(decls['line-height'], '1.45', 'its lines as far apart as they were');
  assert.equal(sizeOf({ '--size': '6.5cqmin' }), 6.5);
  assert.equal(sizeOf({}), null);
  /* the inspector's % (a text's box) is a tenth of a share of the frame's short side here */
  assert.equal(toInspector('4cqmin'), '40vh');
  assert.equal(fromInspector('62vh'), '6.2cqmin');
});

test('a caption look read as the text\'s variables; what it sets on a caption leaves its size alone', () => {
  const vars = lookVars('::cue { font: 800 4cqmin/1.45 sans-serif; color: #ffd400; -webkit-text-stroke: 0.08em #000000; paint-order: stroke fill; }');
  assert.equal(vars['--color'], '#ffd400');
  assert.equal(vars['--weight'], '800');
  const set = captionLookSet(vars);
  assert.equal(set['--color'], '#ffd400');
  assert.equal(set['--box'], CAPTION_DEFAULTS['--box'], 'what it leaves unset is a caption\'s own default');
  assert.equal('--size' in set, false, 'a look keeps the caption\'s size');
});

test('a look from before made to be slow (long runs of dots and spaces) is read at once, as before', () => {
  const started = performance.now();
  assert.deepEqual(varsOf({ font: '.'.repeat(100_000) }), {});
  assert.deepEqual(varsOf({ font: `px ${'  '.repeat(50_000)}\nx\n`, '-webkit-text-stroke': `.em ${'  '.repeat(50_000)}\n` }), {});
  assert.ok(performance.now() - started < 2000, `read in ${Math.round(performance.now() - started)} ms`);
  /* the family is what ends the font on its last line; a stroke's colour likewise */
  assert.deepEqual(varsOf({ font: '600 5cqh/1.2\n Inter', '-webkit-text-stroke': '0.1em\n red' }),
    { '--size': '5cqh', '--weight': '600', '--font': 'Inter', '--stroke': '0.1em', '--stroke-color': 'red', 'line-height': '1.2' });
  assert.deepEqual(varsOf({ font: '5cqmin Inter\nArial' }), { '--size': '5cqmin' });
});

test('a caption\'s underline, case and line height go with its look where the look says them', () => {
  assert.deepEqual(varsOf({ 'text-decoration': 'underline solid', 'text-transform': 'uppercase', 'line-height': '1.6' }), { 'text-decoration': 'underline', 'text-transform': 'uppercase', 'line-height': '1.6' });
  const look = { ...CAPTION_DEFAULTS, '--color': '#ff0000', 'text-decoration': 'underline' };
  const kept = captionPresetOf(look);
  assert.equal(kept['text-decoration'], 'underline');
  assert.equal(kept['text-transform'], 'none');
  assert.equal('line-height' in kept, false, 'as usual: another caption keeps its own');
  assert.equal(captionPresetOf({ ...look, 'line-height': '1.6' })['line-height'], '1.6');
  assert.ok(captionHasLook(look, kept));
  assert.ok(!captionHasLook({ ...look, 'text-decoration': 'none' }, kept));
  /* one kept of a text in columns or on an arc: a caption has neither */
  const text = captionPresetSet({ ...kept, 'writing-mode': 'vertical-rl', '--arc': '40' });
  assert.ok(!('writing-mode' in text) && !('--arc' in text));
  /* a look that says nothing of them is the one on whatever they are */
  assert.ok(captionHasLook({ ...look, 'text-decoration': 'underline' }, { '--color': '#ff0000' }));
});
