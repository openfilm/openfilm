/**
 * What a function of Chat's home (lib/scenes) is asked for with: the first message of its film's conversation, said out
 * of what was given for it. Its dialog (components/chat-home SceneDialog) and the home's own composer say it the same way.
 */
import type { Language } from '../i18n/index.ts';
import { languageSaid } from './scene-picks.ts';
import { apart, linkIn, picksOf, sentence, type Picked, type Scene } from './scenes.ts';

/** Languages that put no space between two sentences. */
export const joined = (language: string): boolean => /^(?:zh|ja)/.test(language);

export interface SceneGiven {
  /** what was written where it asks for words */
  line?: string;
  page?: string;
  /** the video to follow: its link, or the file as a sentence says it */
  video?: string;
  note?: string;
  /** the files, each kind as a sentence says it ("these 3 photos") */
  files?: readonly string[];
  picked: Picked;
}

/** `t`: the app's words. */
export function sayScene(scene: Scene, { line = '', page = '', video = '', note = '', files = [], picked }: SceneGiven, language: Language, t: (path: string) => string): { name: string; text: string } {
  const [title = '', gist = '', ask = t('chatHome.templateLine')] = scene.words[language] ?? scene.words.en ?? [];
  const text = sentence(t(`chatHome.say_${scene.kind}`), {
    title, gist, ask, line, page, video, note,
    files: new Intl.ListFormat(language).format(files.filter(Boolean)),
    picks: picksOf(scene).flatMap((id) => (picked[id] ? [t('chatHome.chosen').replace('{name}', t(`chatPick.${id}`)).replace('{choice}', id === 'language' ? languageSaid(picked[id], language) : t(`chatPick.${id}_${picked[id]}`))] : [])).join(joined(language) ? '，' : ', '),
  });
  return { name: line && line.length <= 16 ? `${title} ${line}` : title, text: apart(text, linkIn(video)) };
}
