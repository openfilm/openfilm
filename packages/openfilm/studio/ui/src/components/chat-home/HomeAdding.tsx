/**
 * What there is to put on Chat's home, on its card (HomeCard): skills, whoever made them, by what they help with, the
 * library's templates and the connectors, looked through or searched. A press puts one on or takes it off; one can be
 * taken over to the page as well, and stands where it is let go (holding.ts).
 */
import * as React from 'react';
import { ArrowUpRight, Check, Plus, Search, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { ThingId } from '@/lib/home-page';
import { CATEGORIES, type Category } from '@/lib/plugin-profile';
import { openPlugins } from '@/lib/plugins-window';
import type { Holding } from './holding';
import { ThingCover } from './ThingCover';
import { ThingIcon, categoryOf, type Thing, type Things } from './things';
import styles from './Home.module.css';

type Kind = 'skills' | 'templates' | 'connectors';
/* the skills people come for first: whole films, then what is done to a video of one's own */
const ORDER = [...CATEGORIES].sort((a, b) => rank(a) - rank(b));
function rank(category: Category): number { return ['recipe', 'edit', 'picture', 'sound', 'material', 'tool'].indexOf(category); }
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, '');

export function HomeAdding({ things, on, holding: { hold, dragged }, onToggle }: { things: Things; on: ReadonlySet<ThingId>; holding: Holding; onToggle: (thing: Thing) => void }) {
  const t = useT();
  const [kind, setKind] = React.useState<Kind>('skills');
  const [asked, setAsked] = React.useState('');
  const search = React.useRef<HTMLInputElement>(null), list = React.useRef<HTMLDivElement>(null);
  const kinds = (['skills', 'templates', 'connectors'] as const).filter((id) => things[id].length);
  const groups = React.useMemo(() => {
    const by = (all: readonly Thing[]) => ORDER.map((category) => ({ category, things: all.filter((thing) => categoryOf(thing) === category) })).filter((group) => group.things.length);
    return { skills: by(things.skills), connectors: by(things.connectors) };
  }, [things]);

  /* searched, all of them are looked through, whichever kind is open; those named so before those only told of so */
  const words = plain(asked);
  const found = !words ? [] : [...things.skills, ...things.connectors, ...things.templates].filter((thing) => plain(`${thing.name}${thing.said ?? thing.gist}${thing.id}`).includes(words)).sort((a, b) => Number(plain(b.name).includes(words)) - Number(plain(a.name).includes(words)));
  const shown: readonly { category?: Category; things: readonly Thing[] }[] = words ? [{ things: found }] : kind === 'templates' ? [] : groups[kind];
  React.useEffect(() => { list.current?.scrollTo({ top: 0 }); }, [kind, words]);

  const face = (thing: Thing) => ({ type: 'button' as const, 'aria-pressed': on.has(thing.id), 'data-add': thing.id, draggable: false, onPointerDown: (event: React.PointerEvent<HTMLElement>) => hold(event, thing), onClick: () => { if (!dragged.current) onToggle(thing); } });
  const mark = (thing: Thing) => (on.has(thing.id) ? <Check size={14} strokeWidth={2.6} aria-hidden /> : <Plus size={16} strokeWidth={2} aria-hidden />);
  return (
    <div className={styles.adding} data-home-adding="">
      <label><Search size={16} strokeWidth={1.9} aria-hidden /><input ref={search} value={asked} placeholder={t('homePage.search')} aria-label={t('homePage.search')} spellCheck={false} onChange={(event) => setAsked(event.target.value)} />
        {asked ? <button type="button" aria-label={t('homePage.clear')} onClick={() => { setAsked(''); search.current?.focus(); }}><X size={13} strokeWidth={2.2} aria-hidden /></button> : null}</label>
      <nav role="tablist" aria-label={t('homePage.add')}>{kinds.map((id) => <button key={id} type="button" role="tab" aria-selected={!words && kind === id} onClick={() => { setAsked(''); setKind(id); }} data-tab={id}>{t(`homePage.tab_${id}`)}</button>)}</nav>
      <div ref={list}>
        {kind === 'templates' && !words ? (
          <div className={styles.pictures}>{things.templates.map((thing) => <button key={thing.id} {...face(thing)}><i><ThingCover thing={thing} /><u>{mark(thing)}</u></i><b>{thing.name}</b></button>)}</div>
        ) : shown.map((group) => (
          <section key={group.category ?? 'all'}>
            {group.category ? <h3>{t(`assetDrawer.skillCat_${group.category}`)}</h3> : null}
            {group.things.map((thing) => <button key={thing.id} className={styles.line} {...face(thing)}><span data-face=""><ThingIcon thing={thing} size={42} /></span><span><b>{thing.name}</b><small>{thing.gist}</small></span><i>{mark(thing)}</i></button>)}
          </section>
        ))}
        {words && !found.length ? <p>{t('homePage.none')}</p> : null}
        {words || kind === 'templates' ? null : <button type="button" className={styles.further} onClick={() => openPlugins(kind === 'skills' ? { line: 'skills' } : { line: 'plugins', sub: 'connectors' })}>{t(`homePage.more_${kind}`)}<ArrowUpRight size={14} aria-hidden /></button>}
      </div>
    </div>
  );
}
