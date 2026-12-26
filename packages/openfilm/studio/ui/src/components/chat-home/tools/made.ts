/** How what the person made themself stands in the Community: not there yet, in review, listed (lib/community-share myWorks). */
import * as React from 'react';
import { useT } from '@/i18n';
import { shareApi, worksApi, type Work } from '@/lib/community-share';
import { skillOf } from './do';
import type { Thing } from '../things';

export type Standing = 'none' | Work['state'];
export interface Made {
  of: (thing: Thing) => Work | undefined;
  standing: (thing: Thing) => Standing;
  /** in a word, with its version */
  word: (thing: Thing) => string;
  /** it waits for a review, and may be taken back from it */
  waits: (thing: Thing) => boolean;
  takeBack: (thing: Thing) => Promise<void>;
  reload: () => void;
}

const CODE = new Set<Work['kind']>(['skill', 'workbench', 'connector']);
export function useMade(): Made {
  const t = useT();
  const [works, setWorks] = React.useState<readonly Work[]>([]);
  const live = React.useRef(true);
  const reload = React.useCallback(() => { void worksApi.mine().then((read) => { if (live.current) setWorks(read.works.filter(({ kind }) => CODE.has(kind))); }, () => { /* signed out, or no line: as if none were there */ }); }, []);
  React.useEffect(() => { live.current = true; reload(); return () => { live.current = false; }; }, [reload]);
  return React.useMemo((): Made => {
    const of = (thing: Thing) => { const name = skillOf(thing)?.name.toLowerCase(); return name ? works.find(({ key }) => key.slice(key.lastIndexOf('/') + 1).toLowerCase() === name) : undefined; };
    const waits = (thing: Thing) => { const work = of(thing); return work?.state === 'reviewing' || work?.pending === 'reviewing'; };
    return {
      of, waits, reload,
      standing: (thing) => of(thing)?.state ?? 'none',
      word: (thing) => { const work = of(thing); return t(`homeTools.made_${work?.state === 'listed' && work.pending ? `next_${work.pending}` : work?.state ?? 'none'}`); },
      takeBack: async (thing) => { const work = of(thing); if (work) { await shareApi.withdraw(work.latest); reload(); } },
    };
  }, [works, reload, t]);
}
