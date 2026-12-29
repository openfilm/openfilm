/** What every subject and every brand has at the right alike: the row of what is done with it, whose it is and since when. */
import * as React from 'react';
import { Check, Ellipsis, LoaderCircle, Plus } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { usePublicMaker } from '@/lib/community-profiles';
import { makerName } from '@/lib/library';
import { useDesk } from './desk';
import info from './info.module.css';
import { menuCell } from './menu';
import { useStanding } from './standing';
import { useSaid } from './subject-acts';
import { makerOf, OPENFILM } from './subject-ready';
import { licenseWord } from '@/i18n/subject-pages';
import css from './subjects.module.css';
import { useTake } from './Take';
import type { Thing } from './things';

/** The one main thing, then all the rest behind a mark. */
export function FootOf({ thing, data, children }: { thing: Thing; data?: 'role' | 'brand'; children: React.ReactNode }) {
  const t = useT();
  const more = t('libraryKinds.more');
  return <div className={info.foot} {...(data === 'role' ? { 'data-library-role-foot': '' } : {})}><div className={info.acts} data-library-acts="" role="toolbar">
    {children}
    <button type="button" className={info.act} aria-label={more} title={more} aria-haspopup="menu" data-library-info-more="" {...(data ? { [`data-library-${data}-more`]: '' } : {})}
      onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); menuCell.set({ x: box.right, y: box.bottom + 6, top: box.top - 6, things: [thing], of: event.currentTarget.closest('[data-library-info]'), end: true }); }}><Ellipsis size={16} strokeWidth={1.8} /></button>
  </div></div>;
}
/** A ready-made one's: put among one's own; then one's own copy is opened from here. */
export function ReadyFoot({ thing }: { thing: Thing }) {
  const t = useT();
  const desk = useDesk();
  const take = useTake(thing);
  if (!take) return null;
  const { own, busy, turn } = take;
  return <FootOf thing={thing}>{own
    ? <button type="button" className={info.main} data-library-take-open="" onClick={() => desk.go({ kind: thing.kind === 'brand' ? 'brand' : 'role', at: own.id })}><Check size={15} strokeWidth={2} />{t('libraryPage.openIt')}</button>
    : <button type="button" className={info.main} disabled={busy} data-library-take-main="" onClick={() => void turn()}>{busy ? <LoaderCircle size={15} strokeWidth={1.8} className="animate-spin" /> : <Plus size={15} strokeWidth={2} />}{t('homeTools.add')}</button>}</FootOf>;
}

/** Who made it, how one's own stands in the Community, and since when it is here. */
export function Whence({ thing, drawn, created, license }: { thing: Thing; drawn?: boolean | undefined; created?: number; license?: string | undefined }) {
  const { words } = useSaid();
  const lang = useLanguage();
  const by = thing.kind === 'role' ? makerOf(thing.role) : thing.kind === 'brand' ? makerOf(thing.brand) : '';
  const maker = usePublicMaker(by && by !== OPENFILM ? by : '');
  const standing = useStanding(thing);
  const from = by ? by === OPENFILM ? 'OpenFilm' : maker?.displayName || makerName(by) : thing.kind === 'role' ? words(drawn ? 'fromDrawn' : 'fromOwn') : '';
  return <>
    {from ? <p className={css.fact}><span>{words(by ? 'maker' : 'from')}</span><em>{from}</em></p> : null}
    {license ? <p className={css.fact}><span>{words('license')}</span><em>{licenseWord(lang, license)}</em></p> : null}
    {standing ? <p className={css.fact}><span>{words('standing')}</span><em data-standing={standing.work.state}>{standing.word}</em></p> : null}
    {created ? <p className={css.fact}><span>{words('made')}</span><em>{new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', day: 'numeric' }).format(created)}</em></p> : null}
  </>;
}
