/** What the agent can do, by what comes out of it (chat-home/Shown). */
import * as React from 'react';
import { Check, Maximize2, Star } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { pickedFirst } from '@/lib/scenes';
import { Shown } from '../chat-home/Shown';
import { useNearViewport } from '../MediaPreview';
import { useDesk, useStarred } from './desk';
import css from './tiles.module.css';
import type { ThingOf } from './things';
import { useWait } from './wait';

/** What it makes, playing under the pointer, over its name and what one will see. */
export const SkillTile = React.memo(function SkillTile({ thing }: { thing: ThingOf<'skill'> }) {
  const t = useT();
  const lang = useLanguage();
  const { chat } = useDesk();
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(700);
  const [over, setOver] = React.useState(false);
  const plays = useWait(over, 120);
  const { scene, look, gist } = thing.skill;
  const first = React.useMemo(() => pickedFirst(scene, lang), [scene, lang]);
  const starWords = t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star');
  return (
    <div ref={ref} className={css.tile} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} aria-pressed={picked} aria-label={thing.name}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className={css.picture}>
        {near ? <span className={css.sample}><Shown scene={scene} look={look ?? (scene.look && first[scene.look])} picks={first} playing={plays} /></span> : null}
        {chat ? <span className={css.tick}><Check size={14} strokeWidth={2.6} /></span> : null}
        {starred && !(chat && picked) ? <span className={css.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
        <span className={css.acts}>
          <button type="button" className={css.act} data-act="star" data-starred={starred || undefined} aria-label={starWords} title={starWords} tabIndex={-1}><Star size={14} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.8} /></button>
          <button type="button" className={css.act} data-act="enlarge" aria-label={t('libraryPage.enlarge')} title={t('libraryPage.enlarge')} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button>
        </span>
      </div>
      <p title={thing.name}>{thing.name}</p>
      <small title={gist}>{gist}</small>
    </div>
  );
});
