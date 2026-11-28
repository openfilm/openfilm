// Cut's paste of a layer (src/lib/layer-paste pastedPage) into its own page, drawn as written in the film's stage
// (the film library's, @openfilm/film/testing): a copy looks as its original and keeps what it had from its place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '@openfilm/film';
import { stageOf } from '@openfilm/film/testing';
import { cssEscape, pastedPage } from '../src/lib/layer-paste.ts';

/**
 * A paste into its own page, as the editor makes it (layerSource, afterCopy, lib/layer-paste pastedPage), the page
 * then drawn as written: per element asked, `props` of it and of its copy, and the color of every other element.
 */
async function pastedLook(css, body, id, props, at = 0.5, pseudos = []) {
  const dir = mkdtempSync(join(tmpdir(), 'of-stage-look-'));
  const page = `<!doctype html><head><style>${css}</style></head><body style="margin:0">${body}<script>window.film={duration:2,frame(){}}</script></body>`;
  writeFileSync(join(dir, 'card.html'), page);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'card.html' }] }] }));
  const stage = await stageOf(dir);
  try {
    const [layer] = await stage.ask('layerSource', { clip: 'card', of: [{ at: `#${cssEscape(id)}` }] });
    const after = await stage.ask('afterCopy', { clip: 'card', of: [{ at: `#${cssEscape(id)}` }] });
    const target = await stage.page.evaluate((id) => {
      const doc = document.querySelector('iframe').contentDocument;
      const shapeOf = (el) => ({ tag: el.localName, children: [...el.children].map(shapeOf) });
      const el = doc.getElementById(id);
      const path = [];
      const tags = [];
      for (let n = el; n !== doc.body; n = n.parentElement) { path.unshift([...n.parentElement.children].indexOf(n)); tags.unshift(n.localName); }
      return { path, tags, shape: shapeOf(el) };
    }, id);
    const out = pastedPage(page, [{ layer, target, place: after.places[0], look: after.looks[0] }], 0);
    const drawn = await stage.browser.newPage();
    try {
      await drawn.setContent(out.text);
      return await drawn.evaluate(({ id, props, at, pseudos }) => {
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = at * 1000; }
        const look = (el) => [
          ...props.map((p) => getComputedStyle(el).getPropertyValue(p)),
          ...pseudos.map((pe) => { const cs = getComputedStyle(el, pe); return `${pe} ${cs.content} ${cs.color} ${cs.fontSize}`; }),
        ];
        const deep = (el) => [...el.querySelectorAll('*')].map((n) => look(n).join(' '));
        const copy = document.getElementById(`${id}-copy`);
        const others = [...document.querySelectorAll('body *:not(script)')].filter((e) => !e.closest('[id$="-copy"]')).map((e) => `${e.id || e.localName}:${getComputedStyle(e).color}`);
        return { el: look(document.getElementById(id)), copy: look(copy), inside: [deep(document.getElementById(id)), deep(copy)], others };
      }, { id, props, at, pseudos });
    } finally { await drawn.close(); }
  } finally {
    await stage.close();
  }
}

test('a copy looks as its original where the page\'s rules give it a look by its place, and the others stay as they were', { timeout: 120_000 }, async () => {
  const col = '<div id="col"><p id="a">A<b>!</b></p><p id="b">B</p><p id="c">C</p></div>';
  const cases = [
    ['first-child, last-child, p + p', '#col p:first-child{color:red} #col p:last-child{color:green} #col > p + p{border-top:2px solid blue}', ['a', 'c'], ['color', 'border-top-width']],
    ['a heavier rule still wins', '#col p:first-child{color:red} #col #a{color:blue}', ['a'], ['color']],
    ['a rule only the copy gets: what it would inherit', '#col{color:rgb(200, 100, 0)} #col p + p{color:blue}', ['a'], ['color']],
    ['a rule only the copy gets, against a shorthand', '#col p{border:2px solid red} #col p + p{border-top-color:blue}', ['a'], ['border-top-color', 'border-top-width']],
    ['in a @media, weighed as written', '@media (min-width: 1px){ #col p:first-child{color:red} } #col p{color:blue}', ['a'], ['color']],
    ['in a @layer', '@layer base { #col p:first-child{color:red} } #col p{color:blue}', ['a'], ['color']],
    ['nested', '#col { & p:first-child{color:red} }', ['a'], ['color']],
    ['nested id rule', '#col { & #a{color:red} }', ['a'], ['color']],
    ['!important', '#col p:first-child{color:red !important} #col #a{color:blue}', ['a'], ['color']],
    ['a rule of its id, a rule naming it in :not()', '#a{font-weight:700} #col p:not(#a){color:blue}', ['a'], ['color', 'font-weight']],
    ['an id rule of what is in it, in its at-rules', '@supports (display: grid) { @layer base { #a b{color:red} } } #col b{color:blue}', ['a'], ['color']],
  ];
  for (const [name, css, ids, props] of cases) {
    for (const id of ids) {
      const before = await pastedLook(css, col, 'b', ['color']).then((x) => x.others);
      const seen = await pastedLook(css, col, id, props);
      assert.deepEqual(seen.copy, seen.el, `${name}: the copy of ${id} looks as ${id}`);
      assert.deepEqual(seen.inside[1], seen.inside[0], `${name}: and what is in it`);
      assert.deepEqual(seen.others, before, `${name}: the others as they were`);
    }
  }
});

test('an id starting with a digit: the copy\'s rules find it, its id rules are said again of it', { timeout: 60_000 }, async () => {
  const seen = await pastedLook('#col p:first-child{color:red} #\\31 st{font-weight:700}', '<div id="col"><p id="1st">A</p><p id="b">B</p></div>', '1st', ['color', 'font-weight']);
  assert.deepEqual(seen.copy, seen.el);
  assert.deepEqual(seen.el, ['rgb(255, 0, 0)', '700']);
});

test('a one-digit id, and an id with a dot: the copy keeps its id rules, and only its own', { timeout: 60_000 }, async () => {
  const one = await pastedLook('#\\31 {font-weight:700} #col p:first-child{color:red}', '<div id="col"><p id="1">A</p><p id="b">B</p></div>', '1', ['color', 'font-weight']);
  assert.deepEqual(one.copy, one.el);
  assert.deepEqual(one.el, ['rgb(255, 0, 0)', '700']);
  const dot = await pastedLook('#a\\.b{color:blue} #a{font-weight:700}', '<div id="col"><p id="a">A</p><p id="a.b">B</p></div>', 'a', ['color', 'font-weight']);
  assert.deepEqual(dot.copy, dot.el);
  assert.ok(dot.others.includes('a.b:rgb(0, 0, 255)'), 'the other one as it was');
});

test('a copy keeps the rules of its pseudo-elements: ::before, ::after, ::first-letter, ::marker, ::placeholder, ::selection', { timeout: 120_000 }, async () => {
  const pseudos = ['::before', '::after', '::first-letter', '::marker', '::placeholder', '::selection'];
  const cases = [
    ['of its id', '#a::before{content:"\\2605";color:red} #a::after{content:"!"} #a::first-letter{font-size:30px} #a::selection{color:green}', '<div id="col"><p id="a">A</p><p id="b">B</p></div>', 'a'],
    ['by its place', '#col p:first-child::before{content:"1. "} #col p + p::after{content:" (more)"}', '<div id="col"><p id="a">A</p><p id="b">B</p></div>', 'a'],
    ['a list\'s marker', '#lst li:first-child::marker{color:red}', '<ul id="lst"><li id="a">A</li><li id="b">B</li></ul>', 'a'],
    ['a field\'s placeholder', '#in::placeholder{color:red}', '<div id="col"><input id="in" placeholder="Name"></div>', 'in'],
  ];
  for (const [name, css, body, id] of cases) {
    const seen = await pastedLook(css, body, id, ['color'], 0.5, pseudos);
    assert.deepEqual(seen.copy, seen.el, `${name}: the copy's pseudo-elements as its original's`);
  }
});

test('a rule of what names an id in the copy (a label\'s for) finds the copy\'s, renamed as it is', { timeout: 60_000 }, async () => {
  const seen = await pastedLook('label[for="x"]{color:purple} a[href="#x"]{font-weight:700}', '<div id="col"><div id="f"><label for="x">Name</label><a href="#x">go</a><input id="x"></div></div>', 'f', ['color', 'font-weight']);
  assert.deepEqual(seen.inside[1], seen.inside[0]);
  assert.ok(seen.inside[0][0].startsWith('rgb(128, 0, 128)'), seen.inside[0][0]);
});

test('what a copy keeps from its original\'s place stays live: var(), currentColor and an animation', { timeout: 60_000 }, async () => {
  const css = ':root{--accent: rgb(255, 0, 0)} @keyframes in { from { opacity: 0 } to { opacity: 1 } } #col p:first-child { color: var(--accent); border: 2px solid currentColor; animation: in 1s linear both }';
  const col = '<div id="col"><p id="a">A</p><p id="b">B</p></div>';
  for (const at of [0.25, 0.75]) {
    const seen = await pastedLook(css, col, 'a', ['color', 'border-top-color', 'opacity'], at);
    assert.deepEqual(seen.copy, seen.el, `at ${at}s`);
    assert.equal(seen.el[2], String(at));
  }
});

test('a copy whose id needs escaping is found by the selector a paste says (to be selected)', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-stage-select-'));
  writeFileSync(join(dir, 'card.html'), '<!doctype html><body style="margin:0"><p id="1st-copy">A</p><p id="a:b-copy">B</p><script>window.film={duration:2,frame(){}}</script></body>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'card.html' }] }] }));
  const stage = await stageOf(dir);
  try {
    for (const id of ['1st-copy', 'a:b-copy']) {
      const layer = await stage.ask('layer', { clip: 'card', loc: `#${cssEscape(id)}`, any: true });
      assert.equal(layer?.label, id === '1st-copy' ? 'A' : 'B', id);
    }
  } finally {
    await stage.close();
  }
});
