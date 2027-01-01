/** Desktop skills share the library's columns. Beside a film the compact picker keeps its shelves. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { COMMUNITY, communityItem, OWN_SKILLS, TOOL_PUBLISH } from '@/lib/library-kinds';
import type { Shelf } from '@/lib/library-parts';
import { answers } from '@/lib/library-search';
import { beginOwnTools, ownTools, standAs, standingOf } from '@/lib/home-tools';
import { SKILL_KINDS, skillsOn } from '@/lib/library-skills';
import { browseTools } from '@/lib/plugins-window';
import { isPlugin } from '@/lib/project-plugins';
import { seenSkills, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { CommunitySkillsButton } from '../CommunitySkillsButton';
import { SkillTile as SkillMark } from '../SkillTile';
import { useSkillWords } from '../PluginWords';
import type { GroupItem } from '../library/CommunityViews';
import type { ToolFilter } from '../library/PluginsPane';
import { SkillSwitch } from '../library/SkillSwitch';
import { PluginsPane } from '../library/LazyPluginsPane';
import { queryCell, useDesk } from './desk';
import { Frame, Section, type FrameProps } from './Frame';
import { KindMark } from './kind-mark';
import { useStarredOf } from './Own';
import page from './page.module.css';
import { partCell, partChips, showPart, useParted } from './parted';
import { teach } from './skill-dialog';
import { SkillTile } from './SkillTile';
import { ToolCommunity, ToolPublication } from './ToolCommunity';
import { SceneSkill } from './SceneSkill';
import css from './tiles.module.css';
import { skillThing, type ThingOf } from './things';

type Skill = ThingOf<'skill'>;
const idOf = (thing: Skill): string => `skill:${thing.skill.id}`;

/** All that the agent does, on the day the window was opened. */
export function useSkills(): readonly Skill[] {
  const t = useT();
  const lang = useLanguage();
  const [day] = React.useState(() => new Date());
  const skills = skillsOn(day, lang, t);
  return React.useMemo(() => skills.map(skillThing), [skills]);
}

/** The person's own, and those they added: not what OpenFilm comes with, and not the plugins. */
function useOwnSkills(projectId: string | null): readonly SkillEntry[] {
  const [skills, setSkills] = React.useState<readonly SkillEntry[]>(() => seenSkills(projectId) ?? []);
  React.useEffect(() => {
    let live = true;
    const stop = watchSkills(projectId, (list) => { if (live) setSkills(list); });
    return () => { live = false; stop(); };
  }, [projectId]);
  return React.useMemo(() => skills.filter((skill) => !skill.core && skill.installed !== false && !isPlugin(skill)), [skills]);
}

type Tabs = Pick<FrameProps, 'chips' | 'chip' | 'onChip' | 'tools'>;

export function SkillsPage({ at }: { at: string }) {
  const { place } = useDesk();
  if (place === 'page') return <ToolsPage sort="skills" at={at} />;
  return at === OWN_SKILLS ? <ToolsPage sort="skills" /> : <FilmPicker />;
}

function FilmPicker() {
  const t = useT();
  const all = useSkills();
  const part = partCell.use().skill ?? '';
  const shelves = React.useMemo<Shelf<Skill>[]>(() => SKILL_KINDS.map((kind) => ({ id: kind, name: t(`chatHome.kind_${kind}`), things: all.filter((thing) => thing.skill.scene.kind === kind) })).filter((shelf) => shelf.things.length), [all, t]);
  const starred = useStarredOf(all, idOf);
  const tabs: Tabs = {
    chips: partChips(t('libraryPage.everything'), t('libraryPage.mine'), shelves),
    chip: part,
    onChip: id => showPart('skill', id),
  };
  const draw = (things: readonly Skill[]) => <div className={`${css.tiles} ${css.wide}`}>{things.map((thing) => <SkillTile key={thing.key} thing={thing} />)}</div>;
  const parted = useParted<Skill>({ of: 'skill', all, shelves, part: part === 'mine' ? '' : part, grid: 'wide', draw, onPart: (id) => showPart('skill', id) });
  return (
    <Frame at={`skill:${part}`} title={t('libraryKinds.skill')} say={t('libraryPage.skillSay')}
      more={<CommunitySkillsButton className={page.headAction} />} order={part === 'mine' ? starred : parted.order} {...tabs}>
      {part !== 'mine' ? parted.body : <>
        {starred.length ? <><Section name={t('libraryPage.starredOnes')} />{draw(starred)}</> : null}
        <FilmSkills />
      </>}
    </Frame>
  );
}

function FilmSkills() {
  const desk = useDesk();
  const own = useOwnSkills(desk.projectId);
  const t = useT();
  return <>
    {own.length ? <><Section name={t('libraryPage.ownSkills')} /><OwnSkills skills={own} /></> : null}
    <div className={page.own} data-library-own="skill">
      <p>{t(own.length ? 'libraryPage.teachNote' : 'libraryPage.noSkills')}</p>
      <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => browseTools('skills')}>{t('libraryPage.othersSkills')}</button>
      <button type="button" className={`${page.button} ${page.soft}`} onClick={() => teach(desk)}>{t('libraryPage.teach')}</button>
    </div>
  </>;
}

/** One's own, by name: a press opens the page where each is looked at, turned off or taken away. */
function OwnSkills({ skills }: { skills: readonly SkillEntry[] }) {
  const words = useSkillWords();
  const { go } = useDesk();
  return (
    <div className={css.boxes}>{skills.map((skill) => {
      const { title, summary } = words(skill);
      return <button key={skill.uid} type="button" className={`${css.box} ${css.voice}`} style={{ textAlign: 'start', opacity: skill.off ? 0.55 : undefined }} title={summary} onClick={() => { openedCell.current = skill.uid; go({ kind: 'skill', at: OWN_SKILLS }); }}>
        <SkillMark size={36} /><span className={css.words}><b>{title}</b><small>{summary}</small></span>
      </button>;
    })}</div>
  );
}

/* the one of one's own a press asked for, taken by the page as it comes up */
const openedCell: { current: string | null } = { current: null };
const NONE: readonly Skill[] = [];

/** Installed skills and the built-ins share one list and the same status filters. */
export function ToolsPage({ sort, at = '' }: { sort: 'editors' | 'skills'; at?: string }) {
  const own = at === OWN_SKILLS;
  const community = communityItem(at);
  const t = useT();
  const { go, projectId, place } = useDesk();
  const desktop = place === 'page';
  const words = useColumnText();
  const skills = sort === 'skills';
  const [filter, setFilter] = React.useState<ToolFilter>('all');
  const selected = community !== null ? COMMUNITY : own ? 'own' : filter;
  const query = queryCell.use();
  const [opened, setOpened] = React.useState<string | null>(() => { const asked = openedCell.current; openedCell.current = null; return asked; });
  const close = React.useCallback(() => setOpened(null), []);
  React.useEffect(() => { if (desktop) close(); }, [query, desktop, close, selected]);
  const chips = skills ? [
    { id: '', label: t('libraryPage.allSkills') },
    { id: 'on', label: words('enabled') },
    { id: 'off', label: words('disabled') },
    { id: 'own', label: words('added') },
    { id: 'builtIn', label: t('assetDrawer.factBuiltIn') },
    { id: COMMUNITY, label: t('libraryPage.communitySkills') },
  ] : [
    { id: '', label: words('all_plugin') },
    { id: 'builtIn', label: t('assetDrawer.factBuiltIn') },
    { id: 'other', label: words('other_plugin') },
    { id: COMMUNITY, label: words('community') },
  ];
  const choose = (id: string) => {
    close();
    queryCell.set('');
    setFilter(id === 'builtIn' || id === 'other' || id === 'on' || id === 'off' ? id : 'all');
    const next = id === COMMUNITY ? COMMUNITY : id === 'own' ? OWN_SKILLS : '';
    if (at !== next) go({ kind: skills ? 'skill' : 'plugin', at: next });
  };
  const title = t(skills ? desktop ? 'libraryKinds.skill' : 'libraryPage.ownSkills' : 'libraryKinds.plugin');
  const all = useSkills();
  const standings = React.useSyncExternalStore(ownTools.subscribe, ownTools.get);
  React.useEffect(() => { if (desktop && skills) beginOwnTools(); }, [desktop, skills]);
  if (desktop && at === TOOL_PUBLISH) return <ToolPublication kind={skills ? 'skill' : 'plugin'} chips={chips} onChip={choose} />;
  if (desktop && skills && community !== null) return <ToolCommunity page="skills" item={community} chips={chips} onChip={choose} />;
  const scene = (thing: Skill) => `scene:${thing.skill.scene.id}` as const;
  const enabled = (thing: Skill) => standingOf(standings, scene(thing)) === 'on';
  const toggle = (thing: Skill) => <SkillSwitch id={scene(thing)} name={thing.name} on={enabled(thing)}
    change={on => standAs(scene(thing), on ? 'on' : 'off')} />;
  const terms = query.trim().split(/\s+/);
  const builtIns: GroupItem[] = desktop && skills && !own ? all
    .filter(thing => (filter !== 'on' && filter !== 'off' || enabled(thing) === (filter === 'on'))
      && (!query.trim() || answers(terms, `${thing.name} ${thing.skill.gist}`)))
    .map(thing => ({
      key: thing.key, title: thing.name, summary: thing.skill.gist,
      icon: <KindMark kind="skill" size={18} />, dim: !enabled(thing),
      onOpen: () => setOpened(thing.key), control: toggle(thing),
    })) : [];
  const detail = desktop && skills ? all.find(thing => thing.key === opened) : null;
  return (
    <Frame at={`tools:${sort}:${selected}:${opened ?? ''}`} title={title}
      chips={desktop ? chips : undefined} chip={selected === 'all' ? '' : selected} onChip={desktop ? choose : undefined}
      more={!desktop && skills && !opened ? <CommunitySkillsButton className={page.headAction} /> : undefined} order={NONE}
      back={opened ? { label: title, onBack: close } : !desktop && skills ? { label: t('libraryKinds.skill'), onBack: () => go({ kind: 'skill', at: '' }) } : undefined}>
      <div className={page.pane} data-library-pane="tools">
        {detail ? <SceneSkill key={detail.key} thing={detail} enabled={enabled(detail)} toggle={toggle(detail)} turnOn={() => standAs(scene(detail), 'on')} /> :
          <React.Suspense fallback={null}>
            <PluginsPane line="tools" sub={sort} query={query} projectId={projectId} opened={opened} onOpen={setOpened} bare
              toolFilter={desktop ? selected : undefined} builtIns={builtIns} />
          </React.Suspense>}
      </div>
    </Frame>
  );
}
