/** What the agent can do, by what comes out of it (chat-home/Shown). */
import * as React from 'react';
import { Heart } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { pickedFirst } from '@/lib/scenes';
import { Shown } from '../chat-home/Shown';
import { useNearViewport } from '../MediaPreview';
import { CellActs } from './cell-acts';
import { useStarred } from './desk';
import css from './tiles.module.css';
import type { ThingOf } from './things';
import { useWait } from './wait';

/** What it makes, playing under the pointer, over its name and what one will see. */
export const SkillTile = React.memo(function SkillTile({ thing }: { thing: ThingOf<'skill'> }) {
  const lang = useLanguage();
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(700);
  const [over, setOver] = React.useState(false);
  const plays = useWait(over, 120);
  const { scene, look, gist } = thing.skill;
  const first = React.useMemo(() => pickedFirst(scene, lang), [scene, lang]);
  return (
    <div ref={ref} className={css.tile} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} aria-pressed={picked} aria-label={thing.name} draggable
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className={css.picture}>
        {near ? <span className={css.sample}><Shown scene={scene} look={look ?? (scene.look && first[scene.look])} picks={first} playing={plays} /></span> : null}
        {starred ? <span className={css.starred}><Heart size={14} fill="currentColor" strokeWidth={0} /></span> : null}
        <CellActs thing={thing} starred={starred} css={css} />
      </div>
      <p title={thing.name}>{thing.name}</p>
      <small title={gist}>{gist}</small>
    </div>
  );
});
