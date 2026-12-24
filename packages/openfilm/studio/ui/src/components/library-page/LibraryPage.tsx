/**
 * The Library (资源库): what a person makes films with, whatever it is, in one place. The sidebar lists its kinds
 * (components/LibraryNavigation); this is the page of the one chosen there, or what the search found in all of them.
 * What every page shares stands around it once: the search and ＋ at its top, one's folders beside one's files, the bar
 * at the foot with what is picked, what was just done with its way back, a thing seen large, what is known of it, the
 * keys.
 */
import * as React from 'react';
import { folderOf, LOOSE, refOf, REFS, spotNamed, showLibrarySpot, useLibrarySpot } from '@/lib/library-kinds';
import { relOf } from '@/lib/library-places';
import { seesHere } from '@/lib/library-seen';
import { sideHistory } from '@/lib/side-history';
import { SidePageFrame } from '../SidePage';
import { likeCell } from './moments';
import { Ask } from './ask';
import { BinAsk } from './Bin';
import { BrandNew } from './BrandNew';
import { useColumn } from './column-here';
import { Corner } from './Corner';
import { DeskProvider } from './desk';
import { Dock } from './Dock';
import { FolderColumn } from './FolderColumn';
import { FolderJump } from './FolderJump';
import { useFolders } from './folders';
import { Info } from './Info';
import { Keys } from './Keys';
import { Large } from './Large';
import { LinkBox } from './LinkBox';
import { ThingMenu } from './menu';
import { useAsked } from './narrow';
import { Notice } from './Notice';
import { KindPage, searches, useLeaving } from './pages';
import { RoleNew } from './RoleNew';
import { SkillDialog } from './skill-dialog';
import { useTakesIn } from './take-in';
import css from './page.module.css';
import { wideCell } from './room';

export function LibraryPage({ projectId }: { projectId: string | null }) {
  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      <DeskProvider projectId={projectId}><Room /></DeskProvider>
    </SidePageFrame>
  );
}

function Room() {
  const spot = useLibrarySpot();
  const asked = useAsked();
  const field = React.useRef<HTMLInputElement>(null);

  /* the window's one history: where one is here, and going to a place of it from elsewhere. This page's own place, also
     while the Library beside the film, from which it was opened, has not made way for it yet */
  const [opening] = React.useState(() => sideHistory.pending('library'));
  React.useLayoutEffect(() => { if (opening) showLibrarySpot(spotNamed(opening.place, opening.at), 'page'); }, [opening]);
  React.useEffect(() => sideHistory.register('library', (to) => { if (to.page === 'library') showLibrarySpot(spotNamed(to.place, to.at), 'page'); }), []);
  React.useEffect(() => { sideHistory.here({ page: 'library', place: spot.kind, at: spot.at }); }, [spot]);

  useLeaving(spot, asked);
  /* what is new among one's pictures is looked at from now on, so that it is known by the time it is looked for */
  React.useEffect(() => { if (!seesHere()) return undefined; const soon = setTimeout(() => { void fetch('/api/saved/seen').catch(() => {}); }, 1200); return () => clearTimeout(soon); }, []);

  /* how wide it is, for what can stand beside its things (column-here) */
  const whole = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = whole.current!;
    const tell = () => wideCell.set(el.clientWidth);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const column = useColumn();
  const { inbox } = useFolders();
  const { dropping, leave, over } = useTakesIn(spot, whole);
  const like = likeCell.use();
  /* the place among one's files that is shown, for the folders beside them: none, while something is looked for */
  const lit = searches(spot, asked) || like ? null : refOf(spot.at) !== null ? REFS : inbox && folderOf(spot.at) === relOf(inbox) ? LOOSE : spot.at;
  return (
    <div ref={whole} className={`${css.page} ${dropping ? css.dropping : ''}`} data-library-kind-shown={spot.kind} {...over}>
      <div className={css.column}>
        <KindPage spot={spot} asked={asked} />
        {column.open ? <FolderColumn lit={lit} onOver={leave} /> : null}
        <Info />
        <Corner field={field} />
        <Dock />
        <Notice />
      </div>
      <Large />
      <ThingMenu />
      <SkillDialog />
      <RoleNew />
      <BrandNew />
      <Ask />
      <LinkBox />
      <BinAsk />
      <FolderJump />
      <Keys field={field} />
    </div>
  );
}
