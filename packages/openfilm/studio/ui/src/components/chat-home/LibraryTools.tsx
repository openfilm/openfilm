/** Reuse Home's community listings and actions inside the Library's ordinary two-column frame. */
import * as React from 'react';
import { useT } from '@/i18n';
import { handToChat, type Handed } from '@/lib/chat-hand';
import { hold } from '@/lib/held-files';
import { homePage } from '@/lib/home-page';
import { studioHost } from '@/lib/host';
import { projectNameFrom } from '@/lib/project-name';
import { sideHistory } from '@/lib/side-history';
import { COMMUNITY } from '@/lib/library-kinds';
import { queryCell } from '../library-page/desk';
import { Frame } from '../library-page/Frame';
import type { ToolCommunityProps } from '../library-page/ToolCommunity';
import { Toast, useToast } from '../Toast';
import { ConnectorKeyDialog, useConnectorStates } from '../library/ConnectorPanel';
import { useHearing } from './hearing';
import { isKeptThing, SKILL_OF, useThings } from './things';
import { listAt, ToolsPanel, type Place } from './ToolsPanel';
import { useDoing } from './tools/do';
import { useTools } from './tools/use-tools';
import { useBegin } from './use-begin';

const NONE = {};

export function LibraryTools({ page, item, chips, onChip }: ToolCommunityProps) {
  const query = queryCell.use();
  const previous = React.useRef(query);
  const t = useT();
  const [day] = React.useState(() => new Date());
  const tools = useTools(useThings(day, NONE), useConnectorStates());
  const hearing = useHearing();
  const toast = useToast();
  const { busy, failed, begin } = useBegin();
  const [place, setPlace] = React.useState<Place>(() => {
    if (!item) return { page, sift: '' };
    const scene = Object.keys(SKILL_OF).find(id => SKILL_OF[id] === item);
    return { page, sift: '', thing: page === 'connectors' ? `connector:${item}` : scene ? `scene:${scene}` : `skill:${item}` };
  });
  React.useEffect(() => {
    if (previous.current !== query) {
      previous.current = query;
      setPlace(listAt);
    }
  }, [query]);
  const choose = (id: string) => {
    hearing.stop();
    if (id === COMMUNITY) setPlace({ page, sift: '' });
    onChip(id);
  };
  const compose = (next: Handed) => {
    hearing.stop();
    handToChat(next);
    sideHistory.open({ page: 'home' });
  };
  const doing = useDoing({
    tools, hearing, toast,
    onUse: (thing, words = '') => {
      if (isKeptThing(thing)) {
        const home = homePage.get();
        homePage.set({ ...home, keeps: { ...home.keeps, [thing.id]: thing.keep } });
      }
      compose({ files: [], words, uses: { id: thing.id } });
    },
    onWrite: words => compose({ files: [], words }),
    onSee: (thing, part) => { hearing.stop(); setPlace({ ...listAt(place), thing: thing.id, part }); },
    onPublish: (kind, thing) => { hearing.stop(); setPlace({ ...listAt(place), publish: { kind, ...(thing ? { thing: thing.id } : {}) } }); },
    onMake: make => { hearing.stop(); setPlace({ ...listAt(place), make }); },
  });
  return <>
    <ToolsPanel tools={tools} doing={doing} hearing={hearing} place={place} onPlace={setPlace} toast={toast} making={{ busy, failed }}
      onStart={(text, name, begun) => begin({ name: projectNameFrom(name, t('project.untitled')), text, skills: [], refs: [], files: [] }, () => { begun(); hearing.stop(); })}
      onGive={file => compose({ files: hold([file], f => studioHost?.folders?.pathOf(f) ?? ''), words: '' })}
      library={{ query, render: (body, { at, more, back }) => {
        const title = t(page === 'skills' ? 'libraryPage.communitySkills' : 'libraryKinds.connector');
        const fromLink = item && place.thing && !place.publish && !place.make && !query;
        return <Frame at={`community:${page}:${at}`} title={title} chips={chips} chip={COMMUNITY} onChip={choose} order={[]} more={more}
          back={back ? { label: title, onBack: fromLink ? () => choose(COMMUNITY) : back } : undefined}>
          {body}
        </Frame>;
      }}} />
    {doing.dialogs}
    {page === 'skills' && <ConnectorKeyDialog />}
    <Toast toast={toast.current} />
  </>;
}
