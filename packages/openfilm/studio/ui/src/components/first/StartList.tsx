/**
 * The first steps, at the sidebar's foot: put something in, have a film made, mark what is to be changed, save it. A line
 * goes to where that is done and points at it; only doing it ticks the line. Folded by its head, put away when all of it
 * was done or at any time before.
 */
import { ChevronDown, Circle, CircleCheck, X } from 'lucide-react';
import { useT } from '@/i18n';
import { DEEDS, firstTime, useFirstTime, type Deed } from '@/lib/first-time';
import { api } from '@/api';
import { pickedNow } from '@/lib/library-picked';
import { openProject } from '@/lib/navigate';
import { sideHistory } from '@/lib/side-history';
import { Unfold } from '../Unfold';
import { held } from '../library-page/begin';
import { tellAgent } from '../library-page/tell-agent';
import type { Thing, ThingOf } from '../library-page/things';
import { clipsOf, useHasFiles } from './deeds';
import { showLibrarySpot } from '@/lib/library-kinds';
import css from './first.module.css';

/** How many films to look through for one to continue. */
const FILMS = 6;

/** A film with something in it: this window's, else the one opened last. */
async function aFilm(project: string | null): Promise<string | null> {
  if (project && (await clipsOf(project)).length) return project;
  const all = await api.projects().catch(() => []);
  const last = all.filter((one) => !one.missing && one.id !== project).sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).slice(0, FILMS);
  for (const one of last) if ((await clipsOf(one.id)).length) return one.id;
  return null;
}

async function goTo(deed: Deed, project: string | null, words: string): Promise<void> {
  if (deed === 'put') {
    showLibrarySpot({ kind: 'files', at: '' }, 'page');
    sideHistory.open({ page: 'library', place: 'files', at: '' });
    firstTime.point('put');
    return;
  }
  if (deed === 'make') {
    /* Keep any existing draft intact. */
    if (document.querySelector('[data-chat-home-composer][data-composing]')) { firstTime.point('send'); return; }
    const visible = document.querySelector('[data-side-page-host="library"]');
    const selected = visible ? pickedNow<Thing>('page').list.filter((one): one is ThingOf<'file'> => one.kind === 'file') : [];
    tellAgent({ projectId: null }, words, true, await held(selected));
    firstTime.point('send');
    return;
  }
  const film = await aFilm(project);
  if (!film) { firstTime.point('before'); return; }
  if (film === project) sideHistory.leave(); else openProject(film);
  firstTime.point(deed);
}

export function StartList({ projectId }: { projectId: string | null }) {
  const now = useFirstTime();
  return now.done ? <List done={now.done} shut={now.shut} projectId={projectId} /> : null;
}
function List({ done, shut, projectId }: { done: readonly Deed[]; shut: boolean; projectId: string | null }) {
  const t = useT();
  useHasFiles(!done.includes('put'));
  const all = done.length === DEEDS.length;
  return (
    <section className={css.start} aria-label={t('firstTime.start')} data-first-list="" data-shut={shut || undefined}>
      <div className={css.head}>
        <button type="button" aria-expanded={!shut} data-first-fold="" onClick={() => firstTime.fold(!shut)}>
          <b>{t(all ? 'firstTime.learnt' : 'firstTime.start')}</b>
          <span className={css.along}><i style={{ width: `${(done.length / DEEDS.length) * 100}%` }} /></span>
          <small>{done.length}/{DEEDS.length}</small>
          <ChevronDown size={12} strokeWidth={2} aria-hidden />
        </button>
        <button type="button" className={css.away} aria-label={t('firstTime.putAway')} title={t('firstTime.putAway')} data-first-away="" onClick={firstTime.putAway}><X size={12} strokeWidth={2} aria-hidden /></button>
      </div>
      <Unfold open={!shut}>
        {all ? <p>{t('firstTime.learntSay')}<button type="button" onClick={firstTime.putAway}>{t('firstTime.putAway')}</button></p> : DEEDS.map((deed) => {
          const did = done.includes(deed);
          const Mark = did ? CircleCheck : Circle;
          return (
            <button key={deed} type="button" className={css.line} data-first-do={deed} data-done={did || undefined} title={t(`firstTime.do_${deed}`)}
              onClick={() => void goTo(deed, projectId, t('firstTime.firstWords'))}>
              <Mark size={14} strokeWidth={1.8} aria-hidden /><span>{t(`firstTime.do_${deed}`)}</span>
            </button>
          );
        })}
      </Unfold>
    </section>
  );
}
