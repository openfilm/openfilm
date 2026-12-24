/**
 * Something picked on Chat's home (things.tsx) as it is used: what it cannot go without, what stands in the empty place
 * to write, and what its conversation begins with. Said here for a skill, OpenFilm's own or another's, and a connector alike.
 */
import { skillToken } from '@/lib/home-page';
import { heldAs, placed, TAKES, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft, type NamedSkill } from '@/lib/host';
import { setPluginOn } from '@/lib/plugins';
import { connectorIdOf } from '@/lib/project-plugins';
import { projectNameFrom } from '@/lib/project-name';
import { SKILLS_CHANGED, forgetSeenSkills, sourcesApi, type SkillEntry } from '@/lib/project-sources';
import { sayScene } from '@/lib/scene-say';
import { asksOf, linkIn, pageIn, sentence, type Blank, type FileBlank, type Picked } from '@/lib/scenes';
import type { Language } from '@/i18n';
import type { Lacking } from './Using';
import type { Thing } from './things';

type T = (path: string) => string;
const isFile = (ask: Blank): ask is FileBlank => ask in TAKES;

/** The file it cannot go without, while none of those held is one. */
export function lackingOf(thing: Thing, files: readonly HeldFile[], words: string): Lacking | null {
  if (thing.kind !== 'scene') return null;
  const { needs, calls } = thing.scene;
  if (!needs || !isFile(needs) || placed([needs], {}, files)[needs]?.length) return null;
  /* a video to follow is a link as well */
  return needs === 'video' && linkIn(words) ? null : { ask: needs, calls };
}
/** What else is missing before it can begin, in words; null: nothing is. */
export function missingOf(thing: Thing, files: readonly HeldFile[], words: string, t: T): string | null {
  if (words || (thing.kind === 'skill')) return null;
  if (thing.kind === 'plugin') return files.length ? null : t('chatHome.needLine');
  const { needs } = thing.scene;
  return needs === 'line' ? t('chatHome.needLine') : needs === 'page' ? t('chatHome.need_page') : null;
}

/** What stands in the place to write while it is empty. */
export function placeholderOf(thing: Thing, language: Language, t: T): string {
  if (thing.kind === 'skill') return t('homePage.sayTo').replace('{name}', thing.name);
  if (thing.kind === 'plugin') {
    const first = (thing.plugin.examples?.[language] ?? thing.plugin.examples?.en)?.[0], said = typeof first === 'string' ? first : first?.say;
    return said ? t('homePage.forExample').replace('{example}', said) : t('homePage.sayTo').replace('{name}', thing.name);
  }
  const { scene } = thing, [, , line, example] = scene.words[language] ?? scene.words.en ?? [];
  if (scene.needs === 'video') return t('homePage.pasteVideo');
  if (scene.needs === 'page') return t('chatHome.paste_page');
  return asksOf(scene).includes('line') && line ? t('homePage.line').replace('{line}', line).replace('{example}', example ?? '') : t('homePage.note');
}

/** The skills a message names, each written before its words as the composer writes one. */
const named = (skills: readonly NamedSkill[], text: string) => [...skills.map(({ name }) => skillToken(name)), text].filter(Boolean).join(' ');
const asNamed = (skill: SkillEntry, title: string): NamedSkill => ({ name: skill.as ?? skill.uid.replace('/', '-'), description: skill.description, title });

/**
 * What it begins with, given what was written and the files held. `said`: files as a sentence says them; `skill`: the
 * one it works by, as it is on this computer now.
 */
export function beginningOf(thing: Thing, { draft, files, picked, skill }: { draft: HostDraft; files: readonly HeldFile[]; picked: Picked; skill: SkillEntry | undefined }, said: (files: readonly HeldFile[], talk?: boolean) => string, language: Language, t: T): { name: string; text: string; skills: NamedSkill[] } {
  const { words } = draft;
  const own = skill ? [asNamed(skill, thing.name)] : [];
  const skills = [...own, ...draft.skills.filter(({ name }) => !own.some((one) => one.name === name))];
  if (thing.kind !== 'scene') {
    const using = sentence(t(`homePage.say_${thing.kind}`), { name: thing.name, files: said(files), line: words });
    /* a connector is asked for by its name, said once */
    const text = thing.kind === 'plugin' && words.includes(thing.name) ? words : using;
    return { name: projectNameFrom(words || thing.name, t('project.untitled')), text: named(skills, text), skills };
  }
  const { scene } = thing, asks = asksOf(scene);
  const video = asks.includes('video') ? files.find((file) => file.kind === 'video') : undefined;
  const link = asks.includes('video') && !video ? linkIn(words) : '';
  const rest = files.filter((file) => file !== video), line = (link ? words.replace(link, ' ') : words).replace(/\s+/g, ' ').trim();
  const { name, text } = sayScene(scene, {
    ...(scene.needs === 'page' ? { page: pageIn(words) } : asks.includes('line') ? { line } : { note: line }),
    video: video ? said([video]) : link, files: [said(rest, asks.includes('sound'))], picked,
  }, language, t);
  return { name, text: named(skills, text), skills };
}

/** The skill it works by got first, when it is not here yet: as it is once it is. One that cannot be got throws. */
export async function got(skill: SkillEntry | undefined): Promise<SkillEntry | undefined> {
  if (!skill || skill.core || skill.source !== 'official' || skill.installed) return skill;
  await sourcesApi.setSkillInstalled(skill.uid, true);
  forgetSeenSkills();
  window.dispatchEvent(new Event(SKILLS_CHANGED));
  return (await sourcesApi.skills(null)).find(({ uid }) => uid === skill.uid) ?? skill;
}

/** Whether a connector has to be connected before it is any use here. */
export const connects = (thing: Thing | null): boolean => thing?.kind === 'plugin' && Boolean(thing.plugin.mcpServers && studioHost?.connectors);
/** A connector turned on, if it is not: an agent is given it while it is on. */
export async function turnedOn(thing: Thing): Promise<string | null> {
  if (thing.kind !== 'plugin') return null;
  if (!thing.plugin.on) await setPluginOn(thing.plugin.id, true);
  return connectorIdOf(thing.plugin);
}

/** Whether what is held can be used for it at all: a song dropped is no use to one that takes a photo. */
export const takesHeld = (thing: Thing, files: readonly HeldFile[]): boolean => thing.kind !== 'scene' || heldAs(files) === 'nothing' || files.some((file) => Object.keys(placed(asksOf(thing.scene), {}, [file])).length);
