/**
 * What is picked on Chat's home (things.tsx) as it is used, one of them or several in one message: what they cannot go
 * without, what stands in the empty place to write, and what the conversation begins with. Said here for a skill,
 * OpenFilm's own or another's, a connector and anything else alike.
 */
import { skillToken, type ThingId } from '@/lib/home-page';
import { heldAs, placed, TAKES, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft, type NamedSkill } from '@/lib/host';
import { wayOf } from '@/lib/models';
import { setPluginOn } from '@/lib/plugins';
import { connectorIdOf } from '@/lib/project-plugins';
import { projectNameFrom } from '@/lib/project-name';
import { SKILLS_CHANGED, forgetSeenSkills, sourcesApi, type SkillEntry } from '@/lib/project-sources';
import type { Reference } from '@/lib/references';
import { languageSaid } from '@/lib/scene-picks';
import { joined, sayScene } from '@/lib/scene-say';
import { asksOf, linkIn, pageIn, picksOf, sentence, type Blank, type FileBlank, type FileCalled, type Picked } from '@/lib/scenes';
import type { Language } from '@/i18n';
import { isKeptThing, type Thing } from './things';

type T = (path: string) => string;
const isFile = (ask: Blank): ask is FileBlank => ask in TAKES;

/** Whether it goes into a message; the others are opened: a project, an address (ChatHome `press`). */
export const isSaid = (thing: Thing): boolean => !['project', 'folder', 'link', 'words'].includes(thing.kind);

/** A file one of them cannot go without; `calls`: what it is called there. */
export interface Lacking { ask: FileBlank; calls: FileCalled | undefined }
/** The files they cannot go without, while none of those held is one: each once, however many of them it is for. */
export function lackingOf(things: readonly Thing[], files: readonly HeldFile[], words: string): Lacking[] {
  const out = new Map<string, Lacking>();
  for (const thing of things) {
    if (thing.kind !== 'scene') continue;
    const { needs, calls } = thing.scene;
    if (!needs || !isFile(needs) || placed([needs], {}, files)[needs]?.length) continue;
    /* a video to follow is a link as well */
    if (needs === 'video' && linkIn(words)) continue;
    if (!out.has(calls ?? needs)) out.set(calls ?? needs, { ask: needs, calls });
  }
  return [...out.values()];
}
/** What else is missing before they can begin, in words; null: nothing is. */
export function missingOf(things: readonly Thing[], files: readonly HeldFile[], words: string, t: T): string | null {
  if (words) return null;
  const needs = things.flatMap((thing) => (thing.kind === 'scene' && thing.scene.needs ? [thing.scene.needs] : []));
  if (needs.includes('page')) return t('chatHome.need_page');
  /* a skill knows what it does; a connector, a voice, a song do not say what the film is */
  const enough = files.length || things.some(({ kind }) => kind === 'scene' || kind === 'skill');
  return needs.includes('line') || !enough ? t('chatHome.needLine') : null;
}

/** What stands in the place to write while it is empty: what there is to say to the one in front. */
export function placeholderOf(thing: Thing, language: Language, t: T): string {
  if (thing.kind === 'skill') return t('homePage.sayTo').replace('{name}', thing.name);
  if (thing.kind === 'connector') {
    const first = (thing.plugin.examples?.[language] ?? thing.plugin.examples?.en)?.[0], said = typeof first === 'string' ? first : first?.say;
    return said ? t('homePage.forExample').replace('{example}', said) : t('homePage.sayTo').replace('{name}', thing.name);
  }
  if (thing.kind === 'model') return t(`homeModels.ask_${thing.verb}`);
  if (thing.kind !== 'scene') return t(thing.kind === 'film' ? 'homePage.likeFilm' : 'homePage.withThis');
  const { scene } = thing, [, , line, example] = scene.words[language] ?? scene.words.en ?? [];
  if (scene.needs === 'video') return t('homePage.pasteVideo');
  if (scene.needs === 'page') return t('chatHome.paste_page');
  return asksOf(scene).includes('line') && line ? t('homePage.line').replace('{line}', line).replace('{example}', example ?? '') : t('homePage.note');
}

/** The skills a message names, each written before its words as the composer writes one. */
const named = (skills: readonly NamedSkill[], text: string) => [...skills.map(({ name }) => skillToken(name)), text].filter(Boolean).join(' ');
export const namedOf = (skill: SkillEntry, title: string): NamedSkill => ({ name: skill.as ?? skill.uid.replace('/', '-'), description: skill.description, title });

/** The way a model runs now: with one's own key where there is one, else one's credits; none: nobody can run it yet. */
export const runs = (thing: Thing) => (thing.kind === 'model' ? wayOf(thing.entry) : null);
/** A model as the conversation is told of it: what is made with it, and how it is asked for. */
function modelReference(thing: Thing): Reference[] {
  const way = runs(thing);
  if (thing.kind !== 'model' || !way) return [];
  return [{ id: thing.id, owner: 'library', kind: 'model', label: thing.name, icon: 'sparkles', shows: false,
    facts: `the person chose this ${thing.verb} model for this conversation: make every ${thing.verb} here with \`openfilm media get ${thing.verb} --via ${way.via}${way.model ? ` --model ${way.model}` : ''}\`, until they name another` }];
}

/** What is chosen for one of OpenFilm's own, as it is said. */
export const chosenOf = (thing: Thing, picked: Picked, language: Language, t: T): string[] => (thing.kind === 'scene' ? picksOf(thing.scene).flatMap((id) => { const choice = picked[id]; return choice ? [id === 'language' ? languageSaid(choice, language) : t(`chatPick.${id}_${choice}`)] : []; }) : []);

export interface Used {
  draft: HostDraft; files: readonly HeldFile[];
  /** what is chosen for each */
  picked: Readonly<Partial<Record<ThingId, Picked>>>;
  /** the skill each works by, as it is on this computer now */
  skills: ReadonlyMap<ThingId, SkillEntry>;
}
/** What the conversation begins with, given what was written and the files held. `said`: files as a sentence says them. */
export function beginningOf(things: readonly Thing[], { draft, files, picked, skills: by }: Used, said: (files: readonly HeldFile[], talk?: boolean) => string, language: Language, t: T): { name: string; text: string; skills: NamedSkill[]; refs: Reference[] } {
  const { words } = draft;
  const own = things.flatMap((thing) => { const skill = by.get(thing.id); return skill ? [namedOf(skill, thing.name)] : []; });
  const skills = [...own, ...draft.skills.filter(({ name }) => !own.some((one) => one.name === name))];
  const refs = [...(draft.refs ?? []), ...things.flatMap((thing) => (isKeptThing(thing) ? thing.keep.ref ?? [] : modelReference(thing)))];
  /* a video to follow is the first that is held, or a link that was pasted */
  const follows = things.some((thing) => thing.kind === 'scene' && asksOf(thing.scene).includes('video'));
  const video = follows ? files.find((file) => file.kind === 'video') : undefined, link = follows && !video ? linkIn(words) : '';
  const rest = files.filter((file) => file !== video), line = (link ? words.replace(link, ' ') : words).replace(/\s+/g, ' ').trim();
  const talk = things.some((thing) => thing.kind === 'scene' && asksOf(thing.scene).includes('sound'));

  const [first] = things;
  if (first?.kind === 'scene' && things.length === 1) {
    const { scene } = first, asks = asksOf(scene);
    const { name, text } = sayScene(scene, {
      ...(scene.needs === 'page' ? { page: pageIn(words) } : asks.includes('line') ? { line } : { note: line }),
      video: video ? said([video]) : link, files: [said(rest, talk)], picked: picked[first.id] ?? {},
    }, language, t);
    return { name, text: named(skills, text), skills, refs };
  }
  if (first?.kind === 'model' && things.length === 1) {
    const text = sentence(t('homeModels.say'), { name: first.name, what: t(`homeModels.what_${first.verb}`), files: said(files), line: words });
    return { name: projectNameFrom(words || first.name, t('project.untitled')), text: named(skills, text), skills, refs };
  }
  if ((first?.kind === 'skill' || first?.kind === 'connector') && things.length === 1) {
    /* a connector is asked for by its name, said once */
    const text = first.kind === 'connector' && words.includes(first.name) ? words : sentence(t(`homePage.say_${first.kind}`), { name: first.name, files: said(files), line: words });
    return { name: projectNameFrom(words || first.name, t('project.untitled')), text: named(skills, text), skills, refs };
  }

  /* several of them, or what goes with a film: what is made first, then what it is made with, then the files and the words */
  const say = (what: string, given: Readonly<Record<string, string | undefined>>) => sentence(t(`homePage.say_${what}`), given);
  const list = new Intl.ListFormat(language);
  const parts: string[] = [], also: string[] = [], each: string[] = [], other: string[] = [];
  for (const thing of things) {
    if (thing.kind === 'scene') {
      const chosen = picked[thing.id] ?? {}, { scene } = thing;
      if (scene.kind === 'film' || scene.kind === 'remake') parts.push(sayScene(scene, { ...(scene.needs === 'page' ? { page: pageIn(words) } : {}), video: video ? said([video]) : link, picked: chosen }, language, t).text);
      else { also.push(thing.name); each.push(say('each', { name: thing.name, gist: thing.gist, picks: chosenOf(thing, chosen, language, t).join(joined(language) ? '、' : ', ') })); }
    } else if (thing.kind === 'model') other.push(sentence(t('homeModels.say_with'), { name: thing.name, what: t(`homeModels.what_${thing.verb}`) }));
    else if (isKeptThing(thing)) other.push(say(thing.kind, { name: thing.name, sort: thing.kind === 'asset' ? t(`assetDrawer.cat_${thing.keep.sort ?? 'music'}`) : '' }));
    else also.push(thing.name);
  }
  if (also.length) parts.push(say('use', { names: list.format(also.map((name) => t('homePage.quoted').replace('{name}', name))) }));
  parts.push(...each, ...other);
  if (rest.length) parts.push(say('files', { files: said(rest, talk) }));
  /* an article to be made a film of was said with it */
  if (line && !things.some((thing) => thing.kind === 'scene' && thing.scene.needs === 'page')) parts.push(line);
  return { name: projectNameFrom(line || first?.name || '', t('project.untitled')), text: named(skills, parts.filter(Boolean).join(joined(language) ? '' : ' ')), skills, refs };
}

/** The skill it works by got first, when it is not here yet: as it is once it is. One that cannot be got throws. */
export async function got(skill: SkillEntry | undefined): Promise<SkillEntry | undefined> {
  if (!skill || skill.core || skill.source !== 'official' || skill.installed) return skill;
  await sourcesApi.setSkillInstalled(skill.uid, true);
  forgetSeenSkills();
  window.dispatchEvent(new Event(SKILLS_CHANGED));
  return (await sourcesApi.skills(null)).find(({ uid }) => uid === skill.uid) ?? skill;
}
/** What it works by, got: one of ours goes without its skill where that cannot be got; a skill picked is what was asked for. */
export async function skillFor(thing: Thing): Promise<SkillEntry | undefined> {
  if (thing.kind === 'skill') return got(thing.skill);
  if (thing.kind === 'scene') return got(thing.skill).catch(() => undefined);
  return thing.kind === 'connector' && thing.plugin.commandLine ? thing.skill : undefined;
}

/** Whether a connector has to be connected before it is any use here. */
export const connects = (thing: Thing): boolean => thing.kind === 'connector' && Boolean(thing.plugin.mcpServers && studioHost?.connectors);
/** A connector turned on, if it is not: an agent is given it while it is on. */
export async function turnedOn(thing: Thing): Promise<string | null> {
  if (thing.kind !== 'connector') return null;
  /* somebody else's, or one's own, is a skill: got first, and on by that */
  if (thing.plugin.skill) { const skill = await got(thing.skill); if (skill?.off) await sourcesApi.setSkillOn(skill.uid, true); }
  else if (!thing.plugin.on) await setPluginOn(thing.plugin.id, true);
  return connectorIdOf(thing.plugin);
}

/** Whether what is held can be used for them at all: a song dropped is no use to one that takes a photo. */
export const takesHeld = (things: readonly Thing[], files: readonly HeldFile[]): boolean => heldAs(files) === 'nothing' || !things.length
  || things.some((thing) => thing.kind !== 'scene' || files.some((file) => Object.keys(placed(asksOf(thing.scene), {}, [file])).length));
