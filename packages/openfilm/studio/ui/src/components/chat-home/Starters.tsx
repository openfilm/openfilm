/**
 * Under the place to write on Chat's home: the activity that is on, and beside it two rows of cards, tools and the newest
 * models. OpenFilm's console says which and in what order (lib/home-cards), and each person which of them they see. What the files held are good for stands before the first row while
 * they are.
 */
import { useLanguage, useT } from '@/i18n';
import { inLanguage, useActivities } from '@/lib/activities';
import type { HomePart } from '@/lib/home-page';
import { cardPicture, offerNow, offersFirst, useHomeCards, type HomeCard } from '@/lib/home-cards';
import { CREDITS } from '@/lib/models';
import { outsideFestival } from '../festival/catalog';
import { useFestival } from '../festival/campaign';
import { communityOpen } from '../festival/schedule';
import { ActivityDeck, onHome } from './ActivityDeck';
import { ToolRail, type RailCard } from './ToolRail';
import type { Thing, Things } from './things';
import { runs } from './use-thing';
import styles from './Starters.module.css';

/* as its maker prices it, unless one's own key runs it: that is paid there */
function offerOf(thing: Thing) {
  if (thing.kind !== 'model') return null;
  const ours = thing.entry.ways.find(({ via }) => via === CREDITS), way = runs(thing);
  return ours && (!way || way.via === CREDITS) ? offerNow(thing.entry.key, ours.offer) : null;
}

export function Starters({ things, using, hints, hides, sheets, onPress }: {
  things: Things;
  /** those in what is being written */
  using: readonly string[];
  hints: readonly Thing[];
  /** the parts of the home put away */
  hides: readonly HomePart[];
  /** what its cards are made of (Home.module.css .sheets) */
  sheets: { className: string | undefined };
  onPress: (thing: Thing) => void;
}) {
  const t = useT(), language = useLanguage();
  const rows = useHomeCards(), all = useActivities() ?? [];
  const { visible: festivalPreview, selected } = useFestival();
  const eligible = festivalPreview ? all.filter(one => outsideFestival(one) && communityOpen(one, selected)) : all;
  const activities = hides.includes('activities') ? [] : onHome(eligible, rows.activities);
  const hasDeck = activities.length > 0 || (festivalPreview && !hides.includes('activities'));
  const cards = (row: readonly HomeCard[]): RailCard[] => row.flatMap(({ id, title, text, picture }) => {
    const thing = things.of(id);
    if (!thing || (thing.kind === 'scene' && thing.scene.archived)) return [];
    return [{ thing, name: inLanguage(title ?? {}, language) || thing.name, line: inLanguage(text ?? {}, language) || thing.gist, cover: picture ? cardPicture(id) : undefined, offer: offerOf(thing) }];
  });
  const led = new Set(hints.map(({ id }) => id));
  const tools = [...hints.map((thing): RailCard => ({ thing, name: thing.name, line: thing.gist, hint: true })), ...cards(rows.tools).filter(({ thing }) => !led.has(thing.id))];
  /* one that is put away, or has nothing in it, takes no room */
  const lines = [{ id: 'tools', cards: tools }, { id: 'models', cards: offersFirst(rows.models, cards(rows.models)) }].filter(({ id, cards }) => cards.length && !hides.includes(id as HomePart));
  if (!lines.length && !hasDeck) return null;
  return (
    <section {...sheets} className={`${styles.starts} ${sheets.className}`} data-lines={lines.length} aria-label={t('homePage.starters')} data-home-starters="" data-home-hints={hints.length ? '' : undefined} data-alone={hasDeck ? undefined : ''}>
      {hasDeck ? <ActivityDeck key={festivalPreview ? 'festival' : 'community'} activities={activities} /> : null}
      {lines.length ? <ToolRail rows={lines} using={using} onPress={onPress} /> : null}
    </section>
  );
}
