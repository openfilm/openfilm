import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectorChoice, inspectorFieldVisible, inspectorPages, inspectorPlace, inspectorTabs,
} from './inspector-sections.ts';

test('tabs only hold sections the selection offers, in a stable order', () => {
  assert.deepEqual(inspectorTabs(['sound', 'position', 'adjust', 'mask', 'effects', 'timing', 'motion', 'advanced']),
    ['picture', 'sound', 'speed', 'motion', 'color', 'more']);
  assert.deepEqual(inspectorTabs(['timing', 'sound']), ['sound', 'speed']);
  assert.deepEqual(inspectorTabs(['properties', 'advanced-properties']), ['picture', 'more']);
  assert.deepEqual(inspectorTabs([]), []);
  /* a line of words opens on its words, their looks and their motion before the picture's */
  assert.deepEqual(inspectorTabs(['position', 'adjust', 'text', 'wordart', 'motion', 'time']), ['text', 'wordart', 'motion', 'picture', 'color', 'more']);
  assert.deepEqual(inspectorPlace('properties'), { tab: 'picture', page: 'basic' }, "a component's own controls come first");
});

test('a tab has the pages something is on', () => {
  const video = ['position', 'crop', 'cutout', 'mask', 'beauty', 'beauty-adjust', 'filter', 'adjust', 'hsl', 'curves', 'wheels', 'board', 'color-layers', 'sound'];
  assert.deepEqual(inspectorPages(video, 'picture'), ['basic', 'cutout', 'mask', 'beauty']);
  assert.deepEqual(inspectorPages(video, 'color'), ['filter', 'basic', 'hsl', 'curves', 'wheels', 'board']);
  assert.deepEqual(inspectorPages(video, 'sound'), ['basic']);
  assert.deepEqual(inspectorPages(['sound', 'loudness', 'speech', 'equalizer', 'sides', 'fades', 'voice', 'voices', 'scene'], 'sound'), ['basic', 'voice', 'scene']);
  assert.deepEqual(inspectorPages(['position', 'mask'], 'picture'), ['basic', 'mask']);
  assert.deepEqual(inspectorPages(['adjust'], 'color'), ['basic']);
});

test('a filter over the film is with the picture, and so is the color of words', () => {
  assert.deepEqual(inspectorPlace('filter-layer'), { tab: 'picture', page: 'basic' });
  assert.deepEqual(inspectorPages(['text', 'position', 'tone', 'tone-filter'], 'picture'), ['basic', 'color']);
  assert.deepEqual(inspectorTabs(['text', 'position', 'tone', 'speed', 'time']), ['text', 'picture', 'speed', 'more']);
});

test('what was looked at last is kept only where the next selection has it', () => {
  assert.equal(inspectorChoice('color', ['picture', 'sound']), 'picture');
  assert.equal(inspectorChoice('sound', ['picture', 'sound']), 'sound');
  assert.equal(inspectorChoice(undefined, ['picture', 'sound']), 'picture');
  assert.equal(inspectorChoice('sound', []), undefined);
});

test('Tab from number to number passes over hidden pages and folded groups', () => {
  const field = (hidden: boolean) => ({ closest: () => hidden ? {} : null });
  assert.equal(inspectorFieldVisible(field(true)), false);
  assert.equal(inspectorFieldVisible(field(false)), true);
});
