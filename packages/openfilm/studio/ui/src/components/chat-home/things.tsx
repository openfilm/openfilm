/**
 * What stands on Chat's home (lib/home-page) as it is drawn and used: skills and connectors, each with its name, what
 * it does, and its icon. A skill is a skill, whoever made it: OpenFilm's own (lib/scene-cards), which are said in the
 * conversation, and those the Community has made stand in one list, look alike and are used alike. An icon is what its
 * maker gave it, never coloured or drawn again here (components/AppIcon, SceneIcon).
 */
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import type { ThingId } from '@/lib/home-page';
import { useSkillWords } from '../SkillPage';
import { usePluginWords } from '../library/PluginsPane';
import { AppIcon } from '../AppIcon';
import { triesFor } from '@/lib/home-tries';
import { categoryOfPlugin, categoryOfSkill, type Category } from '@/lib/plugin-profile';
import { isConnector, usePlugins, usePluginsKnown, type Plugin, type PluginExample } from '@/lib/plugins';
import { seenSkills, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { itemByCid, posterUrl, previewUrl, useLibraryIndex } from '@/lib/library';
import { SCENES, cardsOn, templateScene } from '@/lib/scene-cards';
import { byWanted, type Scene } from '@/lib/scenes';
import { NamedIcon, SceneIcon, isNamed } from './SceneIcon';

/** The skill one of OpenFilm's own works by, where that is published too: its icon and cover are its, and it is named in the message. */
const SKILL_OF: Readonly<Record<string, string>> = { 'follow-video': 'openfilm/video-remake' };

interface Seen { id: ThingId; name: string; gist: string; /** all that is said of it, where the gist is but its beginning: it is found by that too */ said?: string }
export type Thing = Seen & (
  | { kind: 'scene'; scene: Scene; skill: SkillEntry | undefined; /** its picture and its film, where it has its own (a template) */ cover?: string; film?: string }
  | { kind: 'skill'; skill: SkillEntry }
  | { kind: 'plugin'; plugin: Plugin; skill: SkillEntry | undefined }
);

const NONE: readonly SkillEntry[] = [];
/** Every skill known here: seen last, then read again; null while they are read the first time. */
function useSkills(): readonly SkillEntry[] | null {
  const [skills, setSkills] = React.useState<readonly SkillEntry[] | null>(() => seenSkills() ?? null);
  React.useEffect(() => watchSkills(null, setSkills), []);
  return skills;
}

export interface Things {
  /** `skills`: OpenFilm's own, the most wanted first, then the Community's; `popular`: what people come to have made, those
   *  with a picture of their own first; `scenes`: what can be made of files in hand (lib/scenes madeOf) */
  skills: readonly Thing[]; templates: readonly Thing[]; connectors: readonly Thing[]; popular: readonly Thing[]; scenes: readonly Scene[];
  /** by its id; undefined: not known on this computer (now) */
  of: (id: ThingId) => Thing | undefined;
  /** the Community's and the connectors are still being read: one not known yet may be */
  waiting: boolean;
}

/* whether words are in the script of the person's language: a skill of the Community has only those its maker wrote */
const SCRIPTS: Readonly<Partial<Record<Language, RegExp>>> = { 'zh-CN': /\p{Script=Han}/u, ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, ko: /\p{Script=Hangul}/u };
const reads = (words: string, language: Language) => (SCRIPTS[language] ? SCRIPTS[language].test(words) : !Object.values(SCRIPTS).some((script) => script.test(words)));

/** What one is for: a summary says that before its colon, and after it how. One that has but its name there is told by the rest. */
function gistOf(summary: string, name: string): string {
  const at = /：\s*|:\s+/.exec(summary);
  if (!at) return summary;
  const what = summary.slice(0, at.index).trim(), how = summary.slice(at.index + at[0].length);
  return what && what !== name ? what : how.charAt(0).toLocaleUpperCase() + how.slice(1);
}

/* how many of the popular have a picture before those that have none yet */
const PICTURED = 7;

/** All there is to put on the home on `day`, each kind in the order it is offered in. */
export function useThings(day: Date): Things {
  const t = useT();
  const language = useLanguage();
  const read = useSkills(), skills = read ?? NONE, plugins = usePlugins(), index = useLibraryIndex(), waiting = !usePluginsKnown() || !read;
  const skillWords = useSkillWords(), pluginWords = usePluginWords();
  return React.useMemo(() => {
    const bySkill = new Map(skills.map((skill) => [skill.uid, skill]));
    const ofScene = (scene: Scene): Thing => {
      const [title = '', gist = ''] = scene.words[language] ?? scene.words.en ?? [];
      return { id: `scene:${scene.id}`, kind: 'scene', scene, skill: bySkill.get(SKILL_OF[scene.id] ?? ''), name: title, gist: scene.id === 'follow-video' ? t('homePage.remakeGist') : gist };
    };
    const first = (scene: Scene) => Number(scene.id === 'follow-video');
    const scenes = byWanted(cardsOn(day, language), day).sort((a, b) => first(b) - first(a)).map(ofScene);
    /* those that show in the conversation: one with a page of its own is a workbench, and those OpenFilm comes with are always at hand */
    const named = skills.filter((skill) => !skill.core && !skill.surface && !skill.page && !skill.inApp && !skill.connector && !skill.revoked && !skill.waits && !skill.off && !skill.elsewhere && !Object.values(SKILL_OF).includes(skill.uid))
      .map((skill): Thing => { const { title, summary } = skillWords(skill); return { id: `skill:${skill.uid}`, kind: 'skill', skill, name: title, gist: gistOf(summary, title), said: summary }; });
    const connectors = plugins.filter((plugin) => isConnector(plugin) && !plugin.soon)
      .map((plugin): Thing => { const { title, summary } = pluginWords(plugin); return { id: `plugin:${plugin.id}`, kind: 'plugin', plugin, skill: bySkill.get(`openfilm/${plugin.id}`), name: title, gist: gistOf(summary, title), said: summary }; });
    /* the library's templates, each with the picture it has there */
    const ofTemplate = (scene: Scene): Thing => {
      const item = itemByCid(`template/${scene.template}`);
      return { id: `scene:${scene.id}`, kind: 'scene', scene, skill: undefined, name: (scene.words[language] ?? scene.words.en)?.[0] ?? '', gist: t('chatHome.templateGist'), ...(item ? { cover: posterUrl(item), film: previewUrl(item) } : {}) };
    };
    const laid = (index?.items ?? []).filter((item) => item.cat === 'template' && item.cid).map(templateScene);
    const templates = byWanted(laid, day).map(ofTemplate);
    /* one like a video first; then one of each kind that has a picture in turn, if its name can be read; then those whose picture is still to be made */
    const [remake, ...rest] = scenes, pictured = [named.filter((thing) => coverOf(thing) && reads(thing.name, language)), templates.filter(coverOf)], turns = Array.from({ length: Math.max(...pictured.map((kind) => kind.length)) }, (_, i) => pictured.flatMap((kind) => kind[i] ?? [])).flat();
    const popular = [...(remake ? [remake] : []), ...turns.slice(0, PICTURED), ...rest];
    const all = new Map([...scenes, ...templates, ...named, ...connectors].map((thing) => [thing.id, thing]));
    /* one of another time of the year, put here while it was offered, stays */
    for (const scene of SCENES) if (!all.has(`scene:${scene.id}`) && scene.words[language] && !scene.instead) all.set(`scene:${scene.id}`, ofScene(scene));
    return { skills: [...scenes, ...named], templates, connectors, popular, scenes: [...cardsOn(day, language), ...laid], of: (id: ThingId) => all.get(id), waiting };
  }, [skills, plugins, index, language, day, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A thing's icon, `size` px a side. */
export function ThingIcon({ thing, size }: { thing: Thing; size: number }) {
  if (thing.kind === 'plugin') return <AppIcon src={thing.plugin.appIcon} kind="plugin" size={size} />;
  /* one that brings no picture for its icon has the mark it names; naming none, its cover for one, in the shape all of them have */
  if (thing.kind === 'skill' && !thing.skill.appIcon && isNamed(thing.skill.icon)) return <NamedIcon name={thing.skill.icon} size={size} />;
  const src = thing.skill?.appIcon ?? (thing.kind === 'skill' ? thing.skill.cover : thing.cover);
  if (src || thing.kind === 'skill') return <AppIcon src={src} kind="skill" size={size} />;
  return <SceneIcon id={thing.scene.id} size={size} />;
}

/** Its picture, and the film of it, where it has them. */
export const coverOf = (thing: Thing): string | undefined => (thing.kind === 'plugin' ? undefined : thing.kind === 'scene' && thing.cover ? thing.cover : thing.skill?.cover);
export const filmOf = (thing: Thing): string | undefined => (thing.kind === 'plugin' ? undefined : thing.kind === 'scene' && thing.film ? thing.film : thing.skill?.preview);

/* where one of OpenFilm's own stands among the categories every skill is in */
const categoryOfScene = ({ kind, topic }: Scene): Category => (kind === 'edit' ? (topic === 'voice' ? 'sound' : topic === 'picture' ? 'picture' : 'edit') : kind === 'effect' ? 'picture' : 'recipe');
/** The category it is looked for under. */
export const categoryOf = (thing: Thing): Category => (thing.kind === 'plugin' ? categoryOfPlugin(thing.plugin) : thing.kind === 'scene' ? categoryOfScene(thing.scene) : categoryOfSkill(thing.skill));

const said = (example: PluginExample): string => (typeof example === 'string' ? example : example.say);
/** A few things to say to it, for whoever does not know what to: what we wrote for one of ours, else its own examples. */
export function triesOf(thing: Thing, language: Language): readonly string[] {
  const own = thing.kind === 'plugin' ? thing.plugin.examples : thing.skill?.examples;
  const told = (own?.[language] ?? own?.en ?? []).map(said);
  const ours = thing.kind === 'scene' ? triesFor(thing.scene, language) : [];
  return (ours.length ? ours : told).slice(0, 3);
}
