import { test } from 'node:test';
import assert from 'node:assert/strict';
import { override, restore } from './overrides.mjs';

/** An element as override() uses it: its inline style, set and read back by name. */
function element() {
  const props = new Map();
  return {
    childNodes: [], children: [],
    style: {
      setProperty: (name, value, priority = '') => props.set(name, [value, priority]),
      removeProperty: (name) => props.delete(name),
      getPropertyValue: (name) => props.get(name)?.[0] ?? '',
      getPropertyPriority: (name) => props.get(name)?.[1] ?? '',
    },
    props,
  };
}

test('a custom property is set as it is named, its value as it is; a camelCase one as CSS names it', () => {
  const root = element();
  const c = { win: { document: { querySelectorAll: (at) => (at === ':root' ? [root] : []) } }, touched: new Map(), found: [] };
  override(c, [{ at: ':root', style: { '--accentColor': '#ff5746', '--count': 3, fontSize: 48 } }]);
  assert.deepEqual(root.props.get('--accentColor'), ['#ff5746', 'important'], 'case kept: custom properties are case-sensitive');
  assert.deepEqual(root.props.get('--count'), ['3', 'important'], 'no unit added');
  assert.deepEqual(root.props.get('font-size'), ['48px', 'important']);
  restore(c);
  assert.equal(root.props.size, 0, 'taken away, nothing left behind');
});

test('words of a line in a <span> of their own, moved, scaled or turned, are drawn as a box of their own: inline, they would not move', () => {
  const words = element();
  const block = element();
  const shown = new Map([[words, 'inline'], [block, 'block']]);
  const c = {
    win: { document: { querySelectorAll: (at) => (at === '#l1 > span' ? [words] : at === '#card' ? [block] : []) }, getComputedStyle: (el) => ({ display: el.props.get('display')?.[0] ?? shown.get(el) }) },
    touched: new Map(), found: [],
  };
  override(c, [{ at: '#l1 > span', t: [10, 20] }, { at: '#card', s: 2 }]);
  assert.deepEqual(words.props.get('display'), ['inline-block', 'important']);
  assert.deepEqual(words.props.get('translate'), ['10px 20px', '']);
  assert.equal(block.props.has('display'), false, 'a box already: as it is');
  /* a look alone (its color) leaves it inline */
  const other = element();
  shown.set(other, 'inline');
  const d = { win: { ...c.win, document: { querySelectorAll: () => [other] } }, touched: new Map(), found: [] };
  override(d, [{ at: 'em', style: { color: 'red' } }]);
  assert.equal(other.props.has('display'), false);
  restore(c);
  assert.equal(words.props.size, 0, 'taken away, inline again');
});
