/**
 * What an official build must have of the New Year festival. The people who take part need it in the app they
 * download, and nothing else would say that it is missing: a page built without it looks like any other. So the
 * release looks at the pages it built, not only at the settings it built them with.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The first version that carries it, and when the last prizes are out (components/festival/schedule.ts `ended`). */
export const FESTIVAL_FROM = '0.6.2';
export const FESTIVAL_UNTIL = Date.parse('2027-01-25T00:00:00+08:00');

/** Only a live build can ask the service for the festival status, including from the retry button. */
const LIVE = ['ny27-', 'festivalStatus'];
/** The preview's made-up film (components/festival/sandbox.ts). */
export const PREVIEW = 'example:demo/winter';

const numbers = (version) => version.split(/[-+]/)[0].split('.').map(Number);
/** Whether an official build of `version` made at `now` must have the festival. @param {string} version @param {number} [now] */
export function festivalRequired(version, now = Date.now()) {
  const [a, b] = [numbers(version), numbers(FESTIVAL_FROM)];
  const differs = a.findIndex((n, i) => n !== b[i]);
  return now < FESTIVAL_UNTIL && (differs < 0 || a[differs] > b[differs]);
}

/** Both Dev pages follow the release window by default. An explicit setting takes precedence.
 * @param {Record<string, string | undefined>} env @param {string} version @param {number} [now] */
export function devFestivalFlag(env, version, now) {
  return env.VITE_OPENFILM_FESTIVAL_2027 ?? env.OPENFILM_FESTIVAL_2027 ?? (festivalRequired(version, now) ? '1' : '0');
}

/** Refuses settings no official build may have, before anything is built. @param {Record<string, string | undefined>} env @param {string} version @param {number} [now] */
export function checkFestivalSettings(env, version, now) {
  if (env.VITE_OPENFILM_FESTIVAL_PREVIEW === '1') {
    throw new Error('VITE_OPENFILM_FESTIVAL_PREVIEW=1 shows made-up festival data and is never an official build. Unset it.');
  }
  if (env.OPENFILM_FESTIVAL_2027 === '0' && festivalRequired(version, now)) {
    throw new Error(`OPENFILM_FESTIVAL_2027=0 leaves the festival out, and ${version} must have it. Unset it.`);
  }
}

/** What a built page has: the `live` festival, its `preview`, or `none`. @param {string} dir */
export function festivalIn(dir) {
  let found = 'none';
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!String(file).endsWith('.js')) continue;
    const text = readFileSync(join(dir, String(file)), 'utf8');
    if (text.includes(PREVIEW)) return 'preview';
    /* both in one file: the desktop's bridge names the question too, whether or not a page asks it */
    if (LIVE.every((word) => text.includes(word))) found = 'live';
  }
  return found;
}

/** Refuses an official build whose pages lack the festival, or have its preview. @param {Record<string, string>} pages by name, their folders @param {string} version @param {number} [now] */
export function checkFestivalPages(pages, version, now) {
  for (const [name, dir] of Object.entries(pages)) {
    const has = festivalIn(dir);
    if (has === 'preview') throw new Error(`${name} was built with the festival's preview: made-up data, never an official build (${dir}).`);
    if (has === 'none' && festivalRequired(version, now)) throw new Error(`${name} was built without the festival, and ${version} must have it (${dir}).`);
  }
}
