/**
 * 技能: what the agent does when it is asked, each shown by what comes out of it. They are the cards of the home (components/chat-home), so
 * a skill is known by the same picture and words wherever it stands; a press picks one, and used
 * (skill-dialog) it is picked on the home, which takes what it needs. 我的 has the ones starred and the person's own, each with a page where it is looked at.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { OWN_SKILLS } from '@/lib/library-kinds';
import type { Shelf } from '@/lib/library-parts';
import { SKILL_KINDS, skillsOn } from '@/lib/library-skills';
import { openPlugins } from '@/lib/plugins-window';
import { isPlugin } from '@/lib/project-plugins';
import { seenSkills, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { CommunitySkillsButton } from '../CommunitySkillsButton';
import { SkillTile as SkillMark } from '../SkillTile';
import { useSkillWords } from '../PluginWords';
import { PluginsPane } from '../library/LazyPluginsPane';
import { queryCell, useDesk } from './desk';
import { Frame, Section } from './Frame';
import { useStarredOf } from './Own';
import page from './page.module.css';
import { partCell, partChips, showPart, useParted } from './parted';
import { teach } from './skill-dialog';
import { SkillTile } from './SkillTile';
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

export function SkillsPage({ at }: { at: string }) {
  return at === OWN_SKILLS ? <ToolsPage sort="skills" /> : <AllSkills />;
}

function AllSkills() {
  const t = useT();
  const desk = useDesk();
  const { projectId } = desk;
  const all = useSkills();
  const own = useOwnSkills(projectId);
  const part = partCell.use().skill ?? '';
  const starred = useStarredOf(all, idOf);
  const shelves = React.useMemo<Shelf<Skill>[]>(() => SKILL_KINDS.map((kind) => ({ id: kind, name: t(`chatHome.kind_${kind}`), things: all.filter((thing) => thing.skill.scene.kind === kind) })).filter((shelf) => shelf.things.length), [all, t]);
  const draw = (things: readonly Skill[]) => <div className={`${css.tiles} ${css.wide}`}>{things.map((thing) => <SkillTile key={thing.key} thing={thing} />)}</div>;
  const parted = useParted<Skill>({ of: 'skill', all, shelves, part: part === 'mine' ? '' : part, grid: 'wide', draw, onPart: (id) => showPart('skill', id) });
  return (
    <Frame at={`skill:${part}`} title={t('libraryKinds.skill')} say={t('libraryPage.skillSay')} more={<CommunitySkillsButton className={page.headAction} />} order={part === 'mine' ? starred : parted.order}
      chips={partChips(t('libraryPage.everything'), t('libraryPage.mine'), shelves)} chip={part} onChip={(id) => showPart('skill', id)}>
      {part === 'mine' ? <>
        {starred.length ? <><Section name={t('libraryPage.starredOnes')} />{draw(starred)}</> : null}
        {own.length ? <><Section name={t('libraryPage.ownSkills')} /><OwnSkills skills={own} /></> : null}
        <div className={page.own} data-library-own="skill">
          <p>{t(own.length ? 'libraryPage.teachNote' : 'libraryPage.noSkills')}</p>
          <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => openPlugins({ line: 'skills' })}>{t('libraryPage.othersSkills')}</button>
          <button type="button" className={`${page.button} ${page.soft}`} onClick={() => teach(desk)}>{t('libraryPage.teach')}</button>
        </div>
      </> : parted.body}
    </Frame>
  );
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
/** What each page of what is installed is called, and what it is for. */
const SORTS = {
  editors: { name: 'libraryKinds.plugin', say: 'libraryPage.pluginSay' }, skills: { name: 'libraryPage.ownSkills', say: '' },
} as const;
const NONE: readonly Skill[] = [];
/** 插件, and one's own skills: what is installed, opened, turned on and off, taken away. The search narrows it. */
export function ToolsPage({ sort }: { sort: keyof typeof SORTS }) {
  const t = useT();
  const { go, projectId } = useDesk();
  const { name, say } = SORTS[sort];
  const query = queryCell.use();
  const [opened, setOpened] = React.useState<string | null>(() => { const asked = openedCell.current; openedCell.current = null; return asked; });
  return (
    <Frame at={`tools:${sort}:${opened ?? ''}`} title={t(name)} more={sort === 'skills' && !opened ? <CommunitySkillsButton className={page.headAction} /> : undefined} say={say && !opened ? t(say) : undefined} order={NONE}
      back={opened ? { label: t(name), onBack: () => setOpened(null) } : sort === 'skills' ? { label: t('libraryKinds.skill'), onBack: () => go({ kind: 'skill', at: '' }) } : undefined}>
      <div className={page.pane} data-library-pane="tools">
        <React.Suspense fallback={null}>
          <PluginsPane line="tools" sub={sort} query={query} projectId={projectId} opened={opened} onOpen={setOpened} bare />
        </React.Suspense>
      </div>
    </Frame>
  );
}
