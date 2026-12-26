// @ts-check
/**
 * What stands on the home of the app, as OpenFilm's console has it (`featured.create` in the Community's index): the
 * activities by their ids, in order, and two rows of cards, the tools worth a try, then the newest models, each by its id,
 * in order. A card may bring a name, a line and
 * a picture of its own; what it does not bring the app says and draws itself, so that most are an id alone. A row the
 * console says nothing of is null: the app has its own.
 *
 * `home-cards.json` in OpenFilm's folder on this computer stands before the index, written the same way with its
 * pictures beside it: how the rows look is seen there before they are published.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { studioHomeDir } from '../../src/locations.mjs';
import { consolePictures, said } from './community-activities.mjs';
import { listFeatured } from './examples.mjs';

/** @typedef {{ id: string, title: Record<string, string>, text: Record<string, string>, picture: string | null }} HomeCard */
/** @typedef {{ tools: HomeCard[] | null, models: HomeCard[] | null, activities: string[] | null }} HomeCards */

const MOST = 24;
const TOOL = /^(?:scene:[a-z0-9-]{1,60}|skill:[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}|connector:[a-z0-9][\w.-]{0,99}(?:\/[a-z0-9][\w.-]{0,99})?)$/;
const ACTIVITY = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MODEL = /^model:[a-z0-9][\w.-]{0,60}(?:\/[\w.-]{1,100}){1,2}$/;

/** @param {unknown} raw @param {RegExp} ids @returns {HomeCard[] | null} */
function row(raw, ids) {
  if (!Array.isArray(raw)) return null;
  const out = /** @type {HomeCard[]} */ ([]);
  for (const card of raw) {
    const id = card?.id;
    if (typeof id !== 'string' || !ids.test(id) || out.some((one) => one.id === id)) continue;
    out.push({ id, title: said(card.title, 60), text: said(card.text, 140), picture: typeof card.image === 'string' ? card.image : null });
    if (out.length >= MOST) break;
  }
  return out.length ? out : null;
}
/** The rows as they are written; a card that is not one is left out. @param {unknown} raw @returns {HomeCards} */
export function readHomeCards(raw) {
  const { tools, models, activities } = /** @type {{ tools?: unknown, models?: unknown, activities?: unknown }} */ (raw && typeof raw === 'object' ? raw : {});
  const ids = Array.isArray(activities) ? [...new Set(activities.filter((id) => typeof id === 'string' && ACTIVITY.test(id)))].slice(0, MOST) : [];
  return { tools: row(tools, TOOL), models: row(models, MODEL), activities: ids.length ? ids : null };
}

/** @param {{ get?: typeof fetch, home?: string, featured?: () => Promise<{ create?: unknown }> }} [options] */
export function homeCards({ get, home, featured = listFeatured } = {}) {
  const pictures = consolePictures(get);
  const at = () => home ?? studioHomeDir();
  const read = async () => {
    /** @type {HomeCards} */
    let own = { tools: null, models: null, activities: null };
    try { own = readHomeCards(JSON.parse(readFileSync(join(at(), 'home-cards.json'), 'utf8'))); } catch { /* none written here */ }
    const listed = readHomeCards((await featured().catch(() => null))?.create);
    return { own, rows: { tools: own.tools ?? listed.tools, models: own.models ?? listed.models, activities: own.activities ?? listed.activities } };
  };
  const told = (/** @type {HomeCard[] | null} */ cards) => cards?.map((card) => ({ ...card, picture: Boolean(card.picture) })) ?? null;
  return {
    list: async () => { const { rows } = await read(); return { tools: told(rows.tools), models: told(rows.models), activities: rows.activities }; },
    /** The picture a card brings, its bytes; null: it brings none, or none that is right. @param {string} id */
    async picture(id) {
      const { own, rows } = await read(), named = (/** @type {HomeCard[] | null} */ cards) => cards?.find((card) => card.id === id);
      const mine = named(own.tools) ?? named(own.models);
      return pictures((mine ?? named(rows.tools) ?? named(rows.models))?.picture, mine ? at() : null);
    },
  };
}
