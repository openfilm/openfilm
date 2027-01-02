// @ts-check
/**
 * The exports: renderSvg draws every task's card and the wires between them from a layout; renderHtml holds every
 * task id, embeds the data the side panel reads, and references nothing from the network (the SVG namespace, which no
 * browser fetches, is the only http(s):// in the page). Every expected word is read from the plugin's zh-CN dictionary (this
 * file holds no prose of its own), so the test runs against the real words.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSvg } from './render-svg.mjs';
import { renderHtml } from './render-html.mjs';
import { demoFile } from './demo.mjs';
import baseZh from './i18n/zh-CN.json' with { type: 'json' };
import contentZh from './i18n/zh-CN.json' with { type: 'json' };

/** The plugin's words, zh-CN: what the workbench's words() answers. */
const words = (key, vars) => {
  const inTree = (root) => key.split('.').reduce((a, x) => (a == null ? a : a[x]), root);
  let s = inTree(baseZh) ?? inTree(contentZh) ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = String(s).replaceAll(`{${k}}`, String(v));
  return s;
};

const D = contentZh.demo;
const file = demoFile(words);
const plan = file.plans[0];

/** A hand-made layout: a column per dependency layer would do as well; a grid is enough here. */
const layout = () => {
  const nodes = {};
  plan.tasks.forEach((t, i) => {
    nodes[t.id] = { x: 44 + (i % 9) * 190 + 20, y: 100 + Math.floor(i / 9) * 120, w: 140, h: 66, col: i % 9, row: Math.floor(i / 9) };
  });
  return {
    nodes,
    cols: 9,
    width: 44 * 2 + 9 * 190,
    height: 640,
    stages: [
      { name: words('stage.prep'), x0: 44, x1: 278, done: 2, total: 2 },
      { name: words('stage.footage'), x0: 278, x1: 658, done: 3, total: 3 },
      { name: words('stage.post'), x0: 658, x1: 1418, done: 2, total: 10 },
      { name: words('stage.deliver'), x0: 1418, x1: 1794, done: 0, total: 3 },
    ],
    ports: {},
  };
};

test('renderSvg draws a card per task and a wire per dependency', () => {
  const svg = renderSvg(file, plan, { layout: layout(), theme: 'light', words });
  for (const t of plan.tasks) assert.ok(svg.includes(`data-id="${t.id}"`), `${t.id} has its card`);
  // 23 wires, each an arrow marker
  const deps = plan.tasks.reduce((n, t) => n + t.deps.length, 0);
  assert.equal((svg.match(/marker-end=/g) ?? []).length, deps);
  assert.ok(svg.includes('stroke-dasharray="5 4"'), 'the wire out of a stuck task is dashed');
  assert.ok(svg.includes(words('stage.prep')), 'the bands read the words');
});

test('renderSvg needs a layout and answers standalone XML', () => {
  assert.throws(() => renderSvg(file, plan, { words }), /layout/);
  const svg = renderSvg(file, plan, { layout: layout(), theme: 'dark', words });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(svg.includes('#141414'), 'the dark theme paints its own ground');
});

test('renderHtml holds every task id, its data, and the OpenFilm command hint', () => {
  const html = renderHtml(file, plan, { layout: layout(), words, theme: 'light', project: D.project });
  for (const t of plan.tasks) {
    assert.ok(html.includes(t.id), `${t.id} is on the page`);
    assert.ok(html.includes(`"ref":"${t.externalRef ?? t.id}"`), `${t.id}'s data embedded`);
  }
  assert.ok(html.includes('openfilm plan prompt T006') === false, 'the hint names the ref per task, from data, not one hardcoded id');
  assert.ok(html.includes('openfilm plan prompt'), 'the footer command is there, built per task by the page script');
  const metaBefore = words('export.page.meta').split('{time}')[0];
  assert.ok(metaBefore.length > 0 && html.includes(metaBefore), 'the grey export line');
  assert.ok(html.includes('openfilm plan prompt') && html.includes('<code>'), 'the command line is shown as code');
});

test('renderHtml references nothing from the network', () => {
  const html = renderHtml(file, plan, { layout: layout(), words, theme: 'light' });
  const urls = [...html.matchAll(/https?:\/\/[^"'\s<>)]+/g)].map((m) => m[0]);
  for (const url of urls) assert.match(url, /^http:\/\/www\.w3\.org\/2000\/svg$/, `only the SVG namespace, never ${url}`);
  assert.ok(!/src\s*=/.test(html), 'no fetched pictures or scripts');
  assert.ok(!/<link/.test(html), 'no fetched stylesheets');
});

test('renderHtml escapes a hostile title and keeps the page working', () => {
  const hostile = {
    ...plan,
    tasks: [
      { ...plan.tasks[0], title: '<script>alert(1)</script> & "quotes"' },
      ...plan.tasks.slice(1),
    ],
  };
  const html = renderHtml(file, hostile, { layout: layout(), words, theme: 'light' });
  assert.ok(!html.includes('<script>alert(1)</script> &'), 'the raw tags never reach the page');
  assert.ok(html.includes('&lt;script&gt;'), 'the title is escaped where it is written');
  const json = html.match(/<script type="application\/json" id="plan-data">([\s\S]*?)<\/script>/);
  assert.ok(json, 'the data block is there');
  assert.ok(!json[1].includes('</script>'), 'the data block cannot close its own tag');
});

test('renderHtml works without a project name and in the dark theme', () => {
  const html = renderHtml(file, plan, { layout: layout(), words, theme: 'dark' });
  assert.ok(!html.includes('undefined'), 'no missing words leak in');
  assert.ok(html.includes('body class="dark"'));
  assert.ok(html.includes('>7/18<'), 'the header counts the demo board 7/18');
});
