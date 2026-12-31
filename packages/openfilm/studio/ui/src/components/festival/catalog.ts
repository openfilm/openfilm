import { eventNames, type Category, categoryLabel } from './i18n/events';
import { festivalPrefix } from './campaign';
import { contestIds } from './prizes';
import betaBadge from './art/stills/beta-badge.webp';
import debutBadge from './art/stills/debut-badge.webp';
import film from './art/film.webp';
import whale from './art/stills/whale.webp';
import contribute from './art/stills/makers-crew.webp';
import invite from './art/stills/invite.webp';
import free from './art/free.webp';
import sale from './art/sale.webp';
import red from './art/red.webp';
import thanks from './art/thanks.webp';
import share from './art/stills/share.webp';
import promo from './art/promo.webp';
import joint from './art/stills/joint.webp';
import ideas from './art/stills/letters.webp';

// A single cover for each event, from the home carousel through to the related links.
const covers = {
  film, whale, share, promo, free, sale, red, thanks, contribute, invite, joint, ideas,
  beta: betaBadge, debut: debutBadge,
};

export { categoryLabel, type Category };

export type FestivalEvent = {
  id: string; title: string; subtitle: string; category: Category;
  image: string; badge: boolean; contest: boolean;
};

function event(id: keyof typeof covers, category: Category) {
  const localize = ([title, subtitle]: readonly [string, string]): FestivalEvent =>
    ({ id, category, title, subtitle, image: covers[id], badge: id === 'beta' || id === 'debut', contest: contestIds.includes(id) });
  return { zh: localize(eventNames.zh[id]), en: localize(eventNames.en[id]) };
}

export const dedicationTitle = (en: boolean) => eventNames[en ? 'en' : 'zh'].film[0];

const edition = [
  event('film', 'creative'),
  event('whale', 'creative'),
  event('contribute', 'special'),
  event('invite', 'special'),
  event('free', 'perks'),
  event('sale', 'perks'),
  event('thanks', 'perks'),
  event('red', 'perks'),
  event('share', 'creative'),
  event('promo', 'creative'),
  event('joint', 'special'),
  event('ideas', 'special'),
  event('beta', 'special'),
  event('debut', 'special'),
];
export const events = edition.map(item => item.zh);
const english = edition.map(item => item.en);
export const localizedEvents = (en: boolean) => en ? english : events;
export const getEvent = (id: string, en = false) => localizedEvents(en).find(event => event.id === id)!;
export const entryName = (event: FestivalEvent) =>
  event.id === 'film' || event.id === 'whale' ? event.subtitle : event.title;

// Exclude exactly the events the local festival screens already render.
const previewIds = new Set(events.map(event => festivalPrefix + event.id));
export const outsideFestival = (activity: { id: string }) => !previewIds.has(activity.id);

// Only these two editions trail newer activities. Keep the console order within each group.
const firstEditions = new Set(['2026-12-25-film-of-the-week-1', '2026-12-25-ambassador-1']);
export const firstEditionsLast = (a: { id: string }, b: { id: string }) =>
  Number(firstEditions.has(a.id)) - Number(firstEditions.has(b.id));
