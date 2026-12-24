/**
 * What stands on Chat's home (lib/home-page) as it is drawn and used: whatever one comes back to, each with its name,
 * what it does, and its icon. A skill is a skill, whoever made it: OpenFilm's own (lib/scene-cards), which are said in
 * the conversation, and those the Community has made stand in one list, look alike and are used alike. An icon is what
 * its maker gave it, never coloured again here; every one is a tile of one size and one shape (components/AppIcon), and
 * what brings no picture has a mark for what it is on such a tile (SceneIcon).
 */
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import type { Keep, Keeps, KeptKind, ThingId } from '@/lib/home-page';
import { usePluginWords, useSkillWords } from '../PluginWords';
import { AppIcon } from '../AppIcon';
import { triesFor } from '@/lib/home-tries';
import { categoryOfPlugin, categoryOfSkill, type Category } from '@/lib/plugin-profile';
import { isConnector, usePlugins, usePluginsKnown, type Plugin, type PluginExample } from '@/lib/plugins';
import { openExample, openPlugins } from '@/lib/plugins-window';
import { seenSkills, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { itemByCid, posterUrl, previewUrl, readLibraryAgain, useLibraryIndex } from '@/lib/library';
import { SCENES, cardsOn, templateScene } from '@/lib/scene-cards';
import { byWanted, type Scene } from '@/lib/scenes';
import { keptThing } from './keeps';
import { KindIcon, LinkIcon, NamedIcon, SceneIcon, isNamed } from './SceneIcon';

/** The skill one of OpenFilm's own works by, where that is published too: its icon and cover are its, and it is named in the message. */
export const SKILL_OF: Readonly<Record<string, string>> = { 'follow-video': 'openfilm/video-remake' };

interface Seen {
  id: ThingId; name: string; gist: string;
  /** all that is said of it, where the gist is but its beginning: it is found by that too */
  said?: string;
  /** its own picture and film, where it has them (a template's, a film's) */
  cover?: string; film?: string;
}
export type Thing = Seen & (
  | { kind: 'scene'; scene: Scene; skill: SkillEntry | undefined }
  | { kind: 'skill'; skill: SkillEntry }
  | { kind: 'plugin'; plugin: Plugin; skill: SkillEntry | undefined }
  | { kind: KeptKind; keep: Keep }
);
export type KeptThing = Extract<Thing, { keep: Keep }>;
export const isKeptThing = (thing: Thing): thing is KeptThing => 'keep' in thing;
export const isTemplate = (thing: Thing): boolean => thing.kind === 'scene' && thing.scene.kind === 'template';
/** An address: pressed, it opens in the browser. */
export const isLink = (thing: Thing): boolean => thing.kind === 'link';
/** An editor: pressed, a new project opens on it. */
export const isWorkbench = (thing: Thing): thing is Extract<Thing, { kind: 'plugin' }> => thing.kind === 'plugin' && !isConnector(thing.plugin);

const NONE: readonly SkillEntry[] = [];
/** Every skill known here: seen last, then read again; null while they are read the first time. */
function useSkills(): readonly SkillEntry[] | null {
  const [skills, setSkills] = React.useState<readonly SkillEntry[] | null>(() => seenSkills() ?? null);
  React.useEffect(() => watchSkills(null, setSkills), []);
  return skills;
}

export interface Things {
  /** `skills`: OpenFilm's own, the most wanted first, then the Community's; `popular`: some of every kind of tool, making
   *  one like a video first; `scenes`: what can be made of files in hand (lib/scenes madeOf) */
  skills: readonly Thing[]; connectors: readonly Thing[]; workbenches: readonly Thing[]; popular: readonly Thing[]; scenes: readonly Scene[];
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

/* how many are offered first of all */
const POPULAR = 16;

/** All there is to put on the home on `day`, each kind in the order it is offered in; `keeps`: those on it that are kept there. */
export function useThings(day: Date, keeps: Keeps): Things {
  const t = useT();
  const language = useLanguage();
  const read = useSkills(), skills = read ?? NONE, plugins = usePlugins(), index = useLibraryIndex(), waiting = !usePluginsKnown() || !read;
  const skillWords = useSkillWords(), pluginWords = usePluginWords();
  /* nothing of the library has come to this computer yet, a first start on a slow network: it is asked for again */
  const away = Boolean(index?.away);
  React.useEffect(() => {
    if (!away) return undefined;
    const again = setInterval(() => { if (!document.hidden) readLibraryAgain(); }, 5000);
    return () => clearInterval(again);
  }, [away]);
  const known = React.useMemo(() => {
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
    const ofPlugin = (plugin: Plugin): Thing => { const { title, summary } = pluginWords(plugin); return { id: `plugin:${plugin.id}`, kind: 'plugin', plugin, skill: bySkill.get(`openfilm/${plugin.id}`), name: title, gist: gistOf(summary, title), said: summary }; };
    const connectors = plugins.filter((plugin) => isConnector(plugin) && !plugin.soon).map(ofPlugin);
    const workbenches = plugins.filter((plugin) => !isConnector(plugin) && plugin.workbench && plugin.on && !plugin.soon && !plugin.view && !plugin.chat).map(ofPlugin);
    /* the library's templates, each with the picture it has there */
    const ofTemplate = (scene: Scene): Thing => {
      const item = itemByCid(`template/${scene.template}`);
      return { id: `scene:${scene.id}`, kind: 'scene', scene, skill: undefined, name: (scene.words[language] ?? scene.words.en)?.[0] ?? '', gist: t('chatHome.templateGist'), ...(item ? { cover: posterUrl(item), film: previewUrl(item) } : {}) };
    };
    const laid = (index?.items ?? []).filter((item) => item.cat === 'template' && item.cid).map(templateScene);
    const templates = byWanted(laid, day).map(ofTemplate);
    /* one like a video first, then one of each kind of tool in turn: a skill of the Community whose name can be read and
       that shows what it makes, a service, one of ours */
    const [remake, ...rest] = scenes;
    const kinds = [named.filter((thing) => coverOf(thing) && reads(thing.name, language)), connectors.filter((thing) => thing.kind === 'plugin' && thing.plugin.appIcon), rest];
    const turns = Array.from({ length: Math.max(...kinds.map((kind) => kind.length)) }, (_, i) => kinds.flatMap((kind) => kind[i] ?? [])).flat();
    const popular = [...(remake ? [remake] : []), ...turns].slice(0, POPULAR * 3);
    const all = new Map<ThingId, Thing>([...scenes, ...templates, ...named, ...connectors, ...workbenches].map((thing) => [thing.id, thing]));
    /* one of another time of the year, put here while it was offered, stays */
    for (const scene of SCENES) if (!all.has(`scene:${scene.id}`) && scene.words[language] && !scene.instead) all.set(`scene:${scene.id}`, ofScene(scene));
    return { skills: [...scenes, ...named], connectors, workbenches, popular, scenes: [...cardsOn(day, language), ...laid], all };
  }, [skills, plugins, index, language, day]); // eslint-disable-line react-hooks/exhaustive-deps
  return React.useMemo(() => {
    const kept = new Map(Object.entries(keeps).flatMap(([id, keep]) => (keep ? [[id, keptThing(id as ThingId, keep)] as const] : [])));
    return { ...known, of: (id: ThingId) => known.all.get(id) ?? kept.get(id), waiting };
  }, [known, keeps, waiting]);
}

/** What sort of thing it is, in a word. */
export function kindOf(thing: Thing, t: (path: string) => string): string {
  if (thing.kind === 'asset') return t(`assetDrawer.cat_${isKeptThing(thing) ? thing.keep.sort ?? 'music' : 'music'}`);
  return t(`homePage.one_${thing.kind === 'scene' ? (isTemplate(thing) ? 'template' : 'skill') : thing.kind === 'plugin' ? (isWorkbench(thing) ? 'workbench' : 'connector') : thing.kind}`);
}

/** What it can do, each in a few words and a line, where its maker says so. */
export function pointsOf(thing: Thing, language: Language): readonly { title: string; text: string }[] {
  const told = isKeptThing(thing) ? undefined : thing.skill?.highlights;
  return (told?.[language] ?? told?.en ?? []).slice(0, 4);
}

/** Whether there is more to see of it than its name says: an address, words, a folder and a project are what they are. */
export const hasMore = (thing: Thing): boolean => !['link', 'words', 'folder', 'project'].includes(thing.kind);

/** Its page in the Community, for one that has one. */
export function pageOf(thing: Thing): (() => void) | undefined {
  if (thing.kind === 'skill') return () => openPlugins({ line: 'skills', page: thing.skill.uid });
  if (thing.kind === 'plugin') return () => openPlugins({ line: 'plugins', page: thing.plugin.id });
  if (thing.kind === 'film') return () => openExample(thing.id.slice('film:'.length));
  if (isKeptThing(thing) && thing.kind === 'asset') return () => openPlugins({ line: `kind:${thing.keep.sort ?? 'music'}`, page: thing.id });
  return undefined;
}

/** A thing's icon, `size` px a side. */
export function ThingIcon({ thing, size }: { thing: Thing; size: number }) {
  if (isKeptThing(thing)) {
    const { kind, keep: { pic, sort, to } } = thing;
    if (kind === 'link') return <LinkIcon address={to ?? ''} name={thing.name} size={size} />;
    const mark = <KindIcon kind={kind} sort={sort} of={thing.id} size={size} />;
    return pic ? <AppIcon src={pic} kind="skill" size={size} photo={sort !== 'sticker'} instead={mark} /> : mark;
  }
  if (thing.kind === 'plugin') return <AppIcon src={thing.plugin.appIcon} kind="plugin" size={size} />;
  /* one that brings no picture for its icon has the mark it names; naming none, its cover for one, in the shape all of them have */
  if (thing.kind === 'skill' && !thing.skill.appIcon && isNamed(thing.skill.icon)) return <NamedIcon name={thing.skill.icon} size={size} />;
  const brought = thing.skill?.appIcon, src = brought ?? (thing.kind === 'skill' ? thing.skill.cover : thing.cover);
  if (src || thing.kind === 'skill') return <AppIcon src={src} kind="skill" size={size} photo={!brought} />;
  return <SceneIcon id={thing.scene.id} size={size} />;
}

/** Its picture, and the film of it, where it has them. */
export const coverOf = (thing: Thing): string | undefined => thing.cover ?? (thing.kind === 'scene' || thing.kind === 'skill' ? thing.skill?.cover : undefined);
export const filmOf = (thing: Thing): string | undefined => thing.film ?? (thing.kind === 'scene' || thing.kind === 'skill' ? thing.skill?.preview : undefined);

/* where one of OpenFilm's own stands among the categories every skill is in */
const categoryOfScene = ({ kind, topic }: Scene): Category => (kind === 'edit' ? (topic === 'voice' ? 'sound' : topic === 'picture' ? 'picture' : 'edit') : kind === 'effect' ? 'picture' : 'recipe');
/** The category it is looked for under. */
export const categoryOf = (thing: Thing): Category => (thing.kind === 'plugin' ? categoryOfPlugin(thing.plugin) : thing.kind === 'scene' ? categoryOfScene(thing.scene) : thing.kind === 'skill' ? categoryOfSkill(thing.skill) : 'material');

const said = (example: PluginExample): string => (typeof example === 'string' ? example : example.say);
/* what is no skill and no service is asked for in the same few words, whichever it is */
const SAID = { film: 'film', voice: 'voice', role: 'role', music: 'music', sound: 'sound', sticker: 'sticker' } as const;
/** A few things to say to it, for whoever does not know what to: what we wrote for one of ours, else its own examples. */
export function triesOf(thing: Thing, language: Language, t: (path: string) => string): readonly string[] {
  if (isKeptThing(thing)) { const kind = SAID[(thing.kind === 'asset' ? thing.keep.sort : thing.kind) as keyof typeof SAID]; return kind ? t(`homePage.try_${kind}`).split('|') : []; }
  const own = thing.kind === 'plugin' ? thing.plugin.examples : thing.skill?.examples;
  const told = (own?.[language] ?? own?.en ?? []).map(said);
  const ours = thing.kind === 'scene' ? triesFor(thing.scene, language) : [];
  return (ours.length ? ours : told).slice(0, 3);
}
