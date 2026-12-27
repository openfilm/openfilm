/**
 * What stands on Chat's home (lib/home-page) as it is drawn and used: whatever one comes back to, each with its name,
 * what it does, and what it is known by. A skill is a skill, whoever made it: OpenFilm's own (lib/scene-cards), which are
 * said in the conversation, and those the Community has made stand in one list, look alike and are used alike. A skill
 * is known by its cover and has no icon; a connector by the icon its service has, never coloured again here
 * (components/AppIcon); what else brings no picture has a mark for what it is (KindIcon).
 */
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import { isThing, type Keep, type Keeps, type KeptKind, type ThingId } from '@/lib/home-page';
import { usePluginWords, useSkillWords } from '../PluginWords';
import { AppIcon } from '../AppIcon';
import { KindMark } from '../library-page/kind-mark';
import { ProviderMark } from '../settings/ProviderMark';
import { modelNamed } from '@/lib/home-cards';
import { triesFor } from '@/lib/home-tries';
import { modelsOf, type CatalogModel } from '@/lib/models';
import { categoryOfPlugin, categoryOfSkill, type Category } from '@/lib/plugin-profile';
import { isConnector, usePlugins, usePluginsKnown, type Plugin, type PluginExample } from '@/lib/plugins';
import { pluginOfSkill } from '@/lib/project-plugins';
import { openExample, openPlugins } from '@/lib/plugins-window';
import { useProviders } from '@/lib/providers';
import { ownerOf, seenSkills, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { itemByCid, posterUrl, previewUrl, readLibraryAgain, useLibraryIndex } from '@/lib/library';
import { SCENES, cardsOn, templateScene } from '@/lib/scene-cards';
import { byWanted, type Scene } from '@/lib/scenes';
import { coverNamed } from './covers';
import { keptThing } from './keeps';
import { KindIcon, LinkIcon } from './KindIcon';
import styles from './Home.module.css';

/** The skill one of ours works by, published too: its icon and cover are its, and it is named in the message. Until one is, the card goes without. */
export const SKILL_OF: Readonly<Record<string, string>> = {
  'follow-video': 'openfilm/video-remake',
  ...Object.fromEntries(['add-captions', 'clean-talk', 'make-shorter', 'package-talk', 'footage-to-film', 'product-ad', 'translate-video'].map((id) => [id, `openfilm/${id}`])),
};

/** What a model on the home makes, in the order they stand. */
export const MAKES = ['video', 'image', 'music', 'sfx', 'tts'] as const;
export type MadeKind = (typeof MAKES)[number];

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
  | { kind: 'connector'; plugin: Plugin; skill: SkillEntry | undefined }
  /* one model, whoever runs it, for what it makes (`openfilm media get`'s verb) */
  | { kind: 'model'; verb: MadeKind; entry: CatalogModel }
  | { kind: KeptKind; keep: Keep }
);
export type KeptThing = Extract<Thing, { keep: Keep }>;
export const isKeptThing = (thing: Thing): thing is KeptThing => 'keep' in thing;
export const isTemplate = (thing: Thing): boolean => thing.kind === 'scene' && thing.scene.kind === 'template';
/** An address: pressed, it opens in the browser. */
export const isLink = (thing: Thing): boolean => thing.kind === 'link';

const NONE: readonly SkillEntry[] = [];
/** Every skill known here: seen last, then read again; null while they are read the first time. */
function useSkills(): readonly SkillEntry[] | null {
  const [skills, setSkills] = React.useState<readonly SkillEntry[] | null>(() => seenSkills() ?? null);
  React.useEffect(() => watchSkills(null, setSkills), []);
  return skills;
}

export interface Things {
  skills: readonly Thing[]; templates: readonly Thing[]; scenes: readonly Scene[];
  models: readonly Thing[]; connectors: readonly Thing[];
  /** skills the person has turned off: not offered on the home; among the tools like any other, and on again once used */
  off: readonly Thing[];
  loadingTemplates: boolean;
  /** by its id; undefined: not known on this computer (now) */
  of: (id: ThingId) => Thing | undefined;
  /** the Community's and the connectors are still being read: one not known yet may be */
  waiting: boolean;
}

/** What one is for: a summary says that before its colon, and after it how. One that has but its name there is told by the rest. */
function gistOf(summary: string, name: string): string {
  const at = /：\s*|:\s+/.exec(summary);
  if (!at) return summary;
  const what = summary.slice(0, at.index).trim(), how = summary.slice(at.index + at[0].length);
  return what && what !== name ? what : how.charAt(0).toLocaleUpperCase() + how.slice(1);
}

/** All there is to put on the home on `day`, each kind in the order it is offered in; `keeps`: those on it that are kept there. */
export function useThings(day: Date, keeps: Keeps): Things {
  const t = useT();
  const language = useLanguage();
  const read = useSkills(), skills = read ?? NONE, plugins = usePlugins(), index = useLibraryIndex(), waiting = !usePluginsKnown() || !read;
  const { state } = useProviders(true);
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
    const told = (skill: SkillEntry): Thing => { const { title, summary } = skillWords(skill); return { id: `skill:${skill.uid}`, kind: 'skill', skill, name: title, gist: gistOf(summary, title), said: summary }; };
    const nameable = skills.filter((skill) => !skill.core && !skill.surface && !skill.page && !skill.inApp && !skill.connector && !skill.revoked && !skill.waits && !skill.elsewhere && !Object.values(SKILL_OF).includes(skill.uid));
    const named = nameable.filter((skill) => !skill.off).map(told), off = nameable.filter((skill) => skill.off).map(told);
    const connectors = plugins.filter((plugin) => !plugin.workbench && !plugin.soon && isConnector(plugin)).map((plugin): Thing => {
      const { title, summary } = pluginWords(plugin);
      return { id: `connector:${plugin.id}`, kind: 'connector', plugin, skill: bySkill.get(`openfilm/${plugin.id}`), name: title, gist: gistOf(summary, title), said: summary };
    });
    /* somebody else's, from the Community, and the person's own by its address */
    connectors.push(...skills.filter((skill) => skill.connector && !skill.revoked && !skill.waits && !skill.elsewhere).map((skill): Thing => {
      const { title, summary } = skillWords(skill);
      return { id: `connector:${skill.uid}`, kind: 'connector', plugin: pluginOfSkill(skill), skill, name: title, gist: gistOf(summary, title), said: summary };
    }));
    /* each model there is to make a film's material with, whoever runs it */
    const models = MAKES.flatMap((verb) => modelsOf(state, verb).map((entry): Thing => {
      const named = modelNamed(entry.key), gist = named ? t(`homeModels.${named}`) : t(`homeModels.what_${verb}`);
      return { id: `model:${entry.key}` as ThingId, kind: 'model', verb, entry, name: entry.name, gist, ...(named ? { cover: coverNamed(`model-${named}`) } : {}) };
    })).filter(({ id }) => isThing(id));
    /* the library's templates, each with the picture it has there */
    const ofTemplate = (scene: Scene): Thing => {
      const item = itemByCid(`template/${scene.template}`);
      return { id: `scene:${scene.id}`, kind: 'scene', scene, skill: undefined, name: (scene.words[language] ?? scene.words.en)?.[0] ?? '', gist: t('chatHome.templateGist'), ...(item ? { cover: posterUrl(item), film: previewUrl(item) } : {}) };
    };
    const laid = (index?.items ?? []).filter((item) => item.cat === 'template' && item.cid).map(templateScene);
    const templates = byWanted(laid, day).map(ofTemplate);
    const all = new Map<ThingId, Thing>([...scenes, ...templates, ...named, ...models, ...connectors].map((thing) => [thing.id, thing]));
    /* one of another time of the year, put here while it was offered, stays */
    for (const scene of SCENES) if (!all.has(`scene:${scene.id}`) && scene.words[language] && !scene.instead) all.set(`scene:${scene.id}`, ofScene(scene));
    return { skills: [...scenes, ...named], off, templates, models, connectors, loadingTemplates: !index, scenes: [...cardsOn(day, language), ...laid], all };
  }, [skills, plugins, state, index, language, day]); // eslint-disable-line react-hooks/exhaustive-deps
  return React.useMemo(() => {
    const kept = new Map(Object.entries(keeps).flatMap(([id, keep]) => (keep ? [[id, keptThing(id as ThingId, keep)] as const] : [])));
    return { ...known, of: (id: ThingId) => known.all.get(id) ?? kept.get(id), waiting };
  }, [known, keeps, waiting]);
}

/** What sort of thing it is, in a word. */
export function kindOf(thing: Thing, t: (path: string) => string): string {
  if (thing.kind === 'asset') return t(`assetDrawer.cat_${isKeptThing(thing) ? thing.keep.sort ?? 'music' : 'music'}`);
  if (thing.kind === 'model') return t(`homeModels.what_${thing.verb}`);
  return t(`homePage.one_${thing.kind === 'scene' ? (isTemplate(thing) ? 'template' : 'skill') : thing.kind}`);
}

/** What it can do, each in a few words and a line, where its maker says so. */
export function pointsOf(thing: Thing, language: Language): readonly { title: string; text: string }[] {
  const told = 'skill' in thing ? thing.skill?.highlights : undefined;
  return (told?.[language] ?? told?.en ?? []).slice(0, 4);
}

/** Whether there is a page that tells more of it: one among the tools, or a film's own in the Community. */
export const hasMore = (thing: Thing): boolean => (thing.kind === 'scene' ? !isTemplate(thing) : ['skill', 'connector', 'film'].includes(thing.kind));

/** Its page in the Community, for one that has one. */
export function pageOf(thing: Thing): (() => void) | undefined {
  if (thing.kind === 'skill') return () => openPlugins({ line: 'skills', page: thing.skill.uid });
  if (thing.kind === 'connector') return () => openPlugins({ line: 'plugins', sub: 'connectors', page: thing.plugin.id });
  if (thing.kind === 'film') return () => openExample(thing.id.slice('film:'.length));
  if (isKeptThing(thing) && thing.kind === 'asset') return () => openPlugins({ line: `kind:${thing.keep.sort ?? 'music'}`, page: thing.id });
  return undefined;
}

/** A skill where there is only room for something small. It has no icon, and none is made up for it: it is its own cover, or with none the letter its name begins with. */
function SkillFace({ name, src, size }: { name: string; src: string | undefined; size: number }) {
  const [failed, setFailed] = React.useState('');
  return (
    <span className={styles.face} aria-hidden data-skill-face={src && failed !== src ? 'cover' : 'letter'} style={{ width: size, height: size, fontSize: size * .46 }}>
      {src && failed !== src ? <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} /> : [...name.trim()][0]?.toLocaleUpperCase()}
    </span>
  );
}

/** A thing's icon, `size` px a side. */
export function ThingIcon({ thing, size }: { thing: Thing; size: number }) {
  if (isKeptThing(thing)) {
    const { kind, keep: { pic, sort, to } } = thing;
    if (kind === 'link') return <LinkIcon address={to ?? ''} name={thing.name} size={size} />;
    const mark = <KindIcon kind={kind} sort={sort} of={thing.id} size={size} />;
    return pic ? <AppIcon src={pic} kind="skill" size={size} photo={sort !== 'sticker'} instead={mark} /> : mark;
  }
  if (thing.kind === 'model') return <ProviderMark id={thing.entry.maker} size={size} />;
  if (thing.kind === 'connector') {
    const mark = <KindMark kind="connector" size={size} />;
    return thing.plugin.appIcon ? <AppIcon src={thing.plugin.appIcon} kind="plugin" size={size} instead={mark} /> : mark;
  }
  return <SkillFace name={thing.name} src={coverOf(thing) ?? thing.skill?.appIcon} size={size} />;
}

/** Whose it is: OpenFilm's, one's own, or somebody's in the Community. */
export function madeBy(thing: Thing): 'openfilm' | 'mine' | 'community' {
  if (thing.kind === 'scene' || (thing.kind === 'connector' && !thing.plugin.skill)) return 'openfilm';
  const skill = 'skill' in thing ? thing.skill : undefined;
  return !skill ? 'mine' : skill.source !== 'official' ? 'mine' : ownerOf(skill) === 'openfilm' ? 'openfilm' : 'community';
}

/** Its picture, and the film of it, where it has them. */
export const coverOf = (thing: Thing): string | undefined => thing.cover ?? (thing.kind === 'scene' ? coverNamed(`scene-${thing.scene.id}`) : undefined) ?? (thing.kind === 'scene' || thing.kind === 'skill' ? thing.skill?.cover : undefined);
export const filmOf = (thing: Thing): string | undefined => thing.film ?? (thing.kind === 'scene' || thing.kind === 'skill' ? thing.skill?.preview : undefined);

/* where one of OpenFilm's own stands among the categories every skill is in */
const categoryOfScene = ({ kind, topic }: Scene): Category => (kind === 'edit' ? (topic === 'voice' ? 'sound' : topic === 'picture' ? 'picture' : 'edit') : kind === 'effect' ? 'picture' : 'recipe');
/** The category it is looked for under. */
export const categoryOf = (thing: Thing): Category => (thing.kind === 'connector' ? categoryOfPlugin(thing.plugin) : thing.kind === 'scene' ? categoryOfScene(thing.scene) : thing.kind === 'skill' ? categoryOfSkill(thing.skill) : 'material');

const said = (example: PluginExample): string => (typeof example === 'string' ? example : example.say);
/* what is no skill and no service is asked for in the same few words, whichever it is */
const SAID = { film: 'film', voice: 'voice', role: 'role', music: 'music', sound: 'sound', sticker: 'sticker' } as const;
/** A few things to say to it, for whoever does not know what to: what we wrote for one of ours, else its own examples. */
export function triesOf(thing: Thing, language: Language, t: (path: string) => string): readonly string[] {
  if (isKeptThing(thing)) { const kind = SAID[(thing.kind === 'asset' ? thing.keep.sort : thing.kind) as keyof typeof SAID]; return kind ? t(`homePage.try_${kind}`).split('|') : []; }
  if (thing.kind === 'model') return t(`homeModels.try_${thing.verb}`).split('|');
  const own = thing.kind === 'connector' ? thing.plugin.examples : thing.skill?.examples;
  const told = (own?.[language] ?? own?.en ?? []).map(said);
  const ours = thing.kind === 'scene' ? triesFor(thing.scene, language) : [];
  return (ours.length ? ours : told).slice(0, 3);
}
