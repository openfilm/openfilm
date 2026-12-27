import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { inputsChanged, inputsOf, readCanvasDoc, type CanvasDoc } from './canvas.ts';
import { cameraOf, cameraText } from './canvas-camera.ts';
import { EFFECTS, STYLES } from './canvas-library.ts';
import { builtInTemplates, notedAsMade } from './canvas-templates.ts';

const all = builtInTemplates((key) => key);
const stale = (doc: CanvasDoc) => doc.nodes.filter((n) => n.make && inputsChanged(n, inputsOf(doc, n.id, () => 'image'))).map((n) => n.id);

test('the templates OpenFilm comes with are boards as kept: wired rightwards, every node read, each in its group and over no other', () => {
  for (const template of all) {
    const { nodes, edges } = readCanvasDoc(template.doc);
    assert.equal(nodes.length, template.doc.nodes.length, template.id);
    assert.equal(edges.length, template.doc.edges.length, template.id);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    assert.ok(nodes[0]?.group, `${template.id} begins with its groups`);
    const at = (id: string) => { const n = byId.get(id)!, p = n.parent ? byId.get(n.parent)! : { x: 0, y: 0 }; return { x: n.x + p.x, y: n.y + p.y, w: n.w ?? 0, h: n.h ?? 0 }; };
    for (const n of nodes) {
      assert.ok(n.w && n.h, `${template.id} ${n.id} has a size`);
      const p = n.parent ? byId.get(n.parent) : null;
      if (p) assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w! <= p.w! && n.y + n.h! <= p.h!, `${template.id}: ${n.id} is inside ${p.id}`);
    }
    /* cards of one group, and what is in none: none over another */
    for (const a of nodes) for (const b of nodes) {
      if (a.id >= b.id || a.parent !== b.parent) continue;
      const [p, q] = [at(a.id), at(b.id)];
      assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `${template.id}: ${a.id} over ${b.id}`);
    }
    for (const e of edges) assert.ok(at(e.from).x + at(e.from).w <= at(e.to).x, `${template.id}: ${e.id} runs rightwards`);
  }
});

test('a finished template shows only files that come with it, and every one of them is shown', () => {
  const kept = readdirSync(new URL('../../samples', import.meta.url)).filter((f) => f !== 'README.md').sort();
  const shown = new Set(all.flatMap((t) => t.doc.nodes.flatMap((n) => (n.make ? n.versions ?? [] : n.path ? [n.path] : []))));
  assert.deepEqual([...shown].sort(), kept);
  for (const { id, made, doc } of all) {
    assert.equal(Boolean(made), doc.nodes.some((n) => n.path), id);
    if (!made) continue;
    /* nothing left empty but the voice-over, whose words are there */
    assert.deepEqual(doc.nodes.filter((n) => n.make && !n.path).map((n) => n.make), id === 'builtin:clip' ? ['tts'] : []);
    for (const n of doc.nodes) {
      if (n.text != null) assert.ok(n.text, n.id);
      if (n.opts?.style) assert.ok(STYLES.some((s) => s.id === n.opts!.style), n.opts.style);
      if (n.opts?.effect) assert.ok(EFFECTS.some((s) => s.id === n.opts!.effect), n.opts.effect);
      if (n.opts?.camera) assert.equal(cameraText(cameraOf(n.opts.camera)), n.opts.camera);
    }
  }
});

test('a finished template is as asked until something is changed: then what is made from that says so', () => {
  const film = notedAsMade(readCanvasDoc(all.find((t) => t.id === 'builtin:clip')!.doc));
  assert.deepEqual(stale(film), []);
  const looked = { ...film, nodes: film.nodes.map((n) => (n.id === 'look' ? { ...n, text: 'a watercolor' } : n)) };
  assert.deepEqual(stale(looked), ['train', 'hiker', 'town', 'sunrise']);
  const picture = { ...film, nodes: film.nodes.map((n) => (n.id === 'hiker' ? { ...n, path: 'snow.webp', versions: ['snow.webp'] } : n)) };
  assert.deepEqual(stale(picture), ['hikerClip']);
});
