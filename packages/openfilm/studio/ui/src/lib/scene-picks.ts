/**
 * What a card's dialog lets one choose (components/chat-home/SceneDialog): how it looks, its shape, its pace. Each is a
 * few choices with the first taken already, so nothing has to be chosen; what was chosen is said in the conversation's
 * first message. Their names are the interface's words: `chatPick.<id>`, and `chatPick.<id>_<choice>`.
 *
 * Those that are looks (`LOOKS`) are shown as small pictures under the dialog's sample, which puts on the one picked.
 */
export const PICKS = {
  /* looks */
  caption: ['pop', 'clean', 'plate', 'big', 'type'],
  talk: ['magazine', 'bold', 'note', 'news', 'tech'],
  film: ['light', 'dark', 'color', 'cinema'],
  board: ['flat', 'chalk', 'paper'],
  grade: ['warm', 'clear', 'film', 'teal', 'mono'],
  art: ['anime', 'watercolor', 'clay', 'comic', 'poster', 'papercut'],
  place: ['cafe', 'city', 'sunset', 'plain'],
  card: ['photo', 'elegant', 'bright'],
  lyric: ['glow', 'stack', 'quiet'],
  /* the rest */
  shape: ['tall', 'wide', 'square'],
  /* a template is laid out in one of these */
  frame: ['wide', 'tall'],
  length: ['s15', 's30', 's60'],
  pace: ['even', 'quick', 'calm'],
  count: ['n3', 'n5', 'n10'],
  mood: ['bright', 'warm', 'grand', 'calm'],
  strength: ['light', 'full'],
  voice: ['female', 'male'],
  narrate: ['spoken', 'written'],
  dub: ['both', 'words'],
  language: ['en', 'zh-CN', 'ja', 'ko', 'es', 'fr', 'de', 'pt'],
  occasion: ['family', 'love', 'child', 'trip', 'graduation', 'farewell'],
} as const satisfies Record<string, readonly string[]>;
export type PickId = keyof typeof PICKS;

const LOOKS = new Set<PickId>(['caption', 'talk', 'film', 'board', 'grade', 'art', 'place', 'card', 'lyric']);
export const isLook = (id: PickId): boolean => LOOKS.has(id);

/** A language by its name in the one that is read: "English", "英语". */
export function languageSaid(language: string, read: string): string {
  const name = new Intl.DisplayNames([read], { type: 'language' }).of(language.slice(0, 2)) ?? language;
  return name.charAt(0).toLocaleUpperCase(read) + name.slice(1);
}

/** What can be chosen: a video is never put into the language the person reads already first. */
export const choicesOf = (id: PickId, language: string): readonly string[] => (id === 'language' ? PICKS.language.filter((l) => l !== language) : PICKS[id]);
