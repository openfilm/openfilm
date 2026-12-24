/**
 * 技能: what the agent does when it is asked in a sentence. They are the cards of Chat's home (lib/scene-cards), the same
 * ones, drawn the same and begun the same way, less the templates, which are a kind of their own here; one that is its
 * looks (`spread`) is one for each look, as it is there.
 */
import type { Language } from '../i18n/index.ts';
import { SCENES, cardsOn } from './scene-cards.ts';
import { PICKS } from './scene-picks.ts';
import { byWanted, KINDS, madeOf, type Scene, type SceneKind } from './scenes.ts';
import type { HeldAs } from './held-files.ts';

export interface LibrarySkill {
  /** a star is kept under it (`skill:<id>`): an owner and a name, as a skill's always is */
  id: string;
  title: string;
  /** what one will see */
  gist: string;
  scene: Scene;
  look?: string;
}
/** The kinds they are parted by; not the templates. */
export const SKILL_KINDS: readonly SceneKind[] = KINDS.filter((kind) => kind !== 'template');

const idOf = (scene: Scene, look?: string) => `chat/${[scene.id, ...(look ? [look] : [])].join('-').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 64)}`;
/* made once a day in a language: a skill is the same object from one drawing to the next */
let made: { day: string; language: Language; skills: readonly LibrarySkill[] } | null = null;
/** All there are on `day`, the most wanted first. `t`: a look's name. */
export function skillsOn(day: Date, language: Language, t: (path: string) => string): readonly LibrarySkill[] {
  const at = day.toDateString();
  if (made?.day === at && made.language === language) return made.skills;
  const skills = byWanted(cardsOn(day, language).filter((scene) => scene.kind !== 'template'), day).flatMap((scene): LibrarySkill[] => {
    const [title = '', gist = ''] = scene.words[language] ?? scene.words.en ?? [];
    if (!scene.spread || !scene.look) return [{ id: idOf(scene), title, gist, scene }];
    return PICKS[scene.look].map((look) => ({ id: idOf(scene, look), title: t(`chatPick.${scene.look!}_${look}`), gist: title, scene, look }));
  });
  made = { day: at, language, skills };
  return skills;
}
/** Those that can be made of what is in hand, the likeliest first; one of many looks is there once. */
export function skillsFor(skills: readonly LibrarySkill[], held: HeldAs, day: Date): LibrarySkill[] {
  const first = new Map<Scene, LibrarySkill>();
  for (const skill of skills) if (!first.has(skill.scene)) first.set(skill.scene, skill);
  return madeOf([...first.keys()], held, day).map((scene) => first.get(scene)!);
}
/** Whether a star's id is one of these, whatever the day or the language. */
export const isSkillId = (id: string): boolean => id.startsWith('chat/') && SCENES.some((scene) => id === idOf(scene) || id.startsWith(`${idOf(scene)}-`));
