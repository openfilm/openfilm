// @ts-check
/**
 * A template's clips (a group of the library) laid out for a picture, and what else of the library has a place on it.
 * One module, so the edit putting a template in a film (the page, src/lib/library-clips.ts) and a film begun from one
 * (the server, server/template-film.mjs) lay it out alike.
 */

/**
 * The box of a thing made to go low on the picture (a name, a place) in a film with captions: over where they are read.
 * @param {{ x: number, y: number, w: number, h: number }} box @param {{ h: number }} stage
 */
export const overCaptions = (box, stage) => ({ ...box, y: Math.max(0, Math.min(box.y, Math.round(stage.h * 0.83) - box.h)) });

/** Where a template's clip goes on any picture (its `data-place`): its middle, and its height of the picture's. */
export const PLACE_ATTR = 'data-place';

/** @typedef {{ track: number, at: number, clip: Record<string, unknown> & { attrs?: Record<string, string> } }} GroupClip */

/**
 * The clips made for this picture: one with a place of its own (`data-place`, `{"x":0.5,"y":0.82,"fit":0.18}` with its
 * page's own `size`) gets a box there at that share of the picture's height, at most as wide as the picture, so one
 * template fits wide and tall films alike; the attribute goes.
 * @template {GroupClip} C
 * @param {readonly C[]} clips @param {{ w: number, h: number }} stage @returns {C[]}
 */
export function placedGroup(clips, stage) {
  return clips.map((c) => {
    const raw = c.clip.attrs?.[PLACE_ATTR];
    const size = /** @type {{ w: number, h: number } | undefined} */ (c.clip.size);
    if (!raw) return c;
    const { [PLACE_ATTR]: _place, ...attrs } = /** @type {Record<string, string>} */ (c.clip.attrs);
    /** @type {C['clip']} */
    const clip = { ...c.clip };
    if (Object.keys(attrs).length) clip.attrs = attrs; else delete clip.attrs;
    /** @type {{ x?: number, y?: number, fit?: number }} */
    let place;
    try { place = JSON.parse(raw); } catch { return { ...c, clip }; }
    if (!size?.w || !size.h) return { ...c, clip };
    let h = Math.round(stage.h * (place.fit ?? 0.3));
    let w = Math.round(h * (size.w / size.h));
    const most = Math.round(stage.w * 0.92);
    if (w > most) { w = most; h = Math.round(w * (size.h / size.w)); }
    const x = Math.round(stage.w * (place.x ?? 0.5) - w / 2), y = Math.round(stage.h * (place.y ?? 0.5) - h / 2);
    return { ...c, clip: { ...clip, box: { x: Math.max(0, Math.min(stage.w - w, x)), y: Math.max(0, Math.min(stage.h - h, y)), w, h }, size: { w, h } } };
  });
}
