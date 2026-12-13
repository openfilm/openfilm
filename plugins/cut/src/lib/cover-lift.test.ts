import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawnAsCover, fittedCover, liftedPast } from './cover-lift.ts';

/* what the lifted player draws its film in: Cut's viewer fits a box of the film's shape in it (ViewerZoom, CSS container
   units), and the film's Preview fits the stage to the whole px that box allows, centered */
const playerStage = (box: { left: number; top: number; width: number; height: number }, f: { w: number; h: number }) => {
  const fw = Math.min(box.width, (box.height * f.w) / f.h), fh = Math.min(box.height, (box.width * f.h) / f.w);
  const k = Math.max(0.01, Math.min(fw / f.w, fh / f.h));
  const w = Math.floor(f.w * k), h = Math.floor(f.h * k);
  return { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, w, h };
};

test('the player over a cover of the film\'s shape draws its film where and as large as the cover draws its own', () => {
  const film = { w: 1920, h: 1080 };
  /* the cover's own box at a few window sizes (River's: 862×484, a px off the shape; a part of a px off the screen's) */
  for (const r of [{ left: 626, top: 282.4921875, width: 862, height: 484 }, { left: 627, top: 282.4921875, width: 860, height: 484 },
    { left: 437.4921875, top: 272, width: 734, height: 413 },
    { left: 432.5, top: 263, width: 623, height: 350 }, { left: 438, top: 272, width: 732, height: 412 }]) {
    const box = drawnAsCover(r, film);
    assert.ok(box, `${r.width}×${r.height}`);
    const s = playerStage(box, film);
    assert.equal(s.w, r.width);
    assert.equal(s.h, r.height);
    assert.ok(Math.abs(s.left - r.left) < 1e-9 && Math.abs(s.top - r.top) < 1e-9, 'on the cover\'s box');
    assert.ok(box.width >= r.width && box.height >= r.height, 'covering it, its black outside it');
  }
  /* a cover of the film's shape at another size is drawn as large on screen */
  assert.ok(drawnAsCover({ left: 0, top: 0, width: 860, height: 484 }, { w: 3840, h: 2160 }));
});

test('the canvas and the captured frame share all four edges in a fractionally positioned dialog', () => {
  const room = { left: 444.5, top: 176.796875, width: 862, height: 732.3984375 };
  const landscape = fittedCover(room, { w: 1920, h: 1080 });
  assert.deepEqual(landscape, { left: 0.5, top: 301 - room.top, width: 862, height: 484 });
  const portrait = fittedCover(room, { w: 1080, h: 1920 });
  assert.deepEqual(portrait, { left: 670 - room.left, top: 177 - room.top, width: 411, height: 732 });
});

test('every fitted cover uses whole page pixels and the player draws into the same box', () => {
  for (const f of [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { w: 1440, h: 1080 }, { w: 1000, h: 1000 }, { w: 2560, h: 1080 }]) {
    for (let room = 300; room <= 1400; room += 0.75) {
      const area = { left: 100.5, top: 50.25, width: room, height: room * 0.6 };
      const fit = fittedCover(area, f);
      const r = { ...fit, left: area.left + fit.left, top: area.top + fit.top };
      assert.ok(Object.values(r).every(Number.isInteger));
      assert.ok(r.width <= area.width + 1e-6 && r.height <= area.height + 1e-6);
      const box = drawnAsCover(r, f);
      assert.ok(box, `${f.w}×${f.h} in ${r.width}×${r.height}`);
      const s = playerStage(box, f);
      assert.ok(s.w === r.width && s.h === r.height && Math.abs(s.left - r.left) < 1e-9 && Math.abs(s.top - r.top) < 1e-9, `${f.w}×${f.h} in ${r.width}×${r.height}`);
    }
  }
});

test('a film of another shape than the cover\'s covers its box and a little more', () => {
  const r = { left: 600.5, top: 200.25, width: 270, height: 480 };
  assert.equal(drawnAsCover(r, { w: 1920, h: 1080 }), null);
  const box = liftedPast(r, { w: 1920, h: 1080 }, 2);
  assert.equal(box.height, 484);
  assert.ok(box.width > r.width + 4);
  /* at whole px of the page: the margin less the half px that puts it there, at most */
  assert.ok(box.top <= r.top - 1.5 && box.top + box.height >= r.top + r.height + 1.5);
  assert.ok(Number.isInteger(box.left) && Number.isInteger(box.top));
});
