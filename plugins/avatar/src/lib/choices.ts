import type { LibraryVoice, ModelPick, ProvidersState, Way } from 'openfilm/studio';
import { avatarModel } from './generation.ts';

/** Keep the provider and model together. An explicit pick must never silently switch billing methods. */
export function choices(state: ProvidersState | null, verb: 'tts' | 'video', pick: ModelPick | null) {
  const ways = (state?.catalog[verb] ?? []).flatMap((entry) => {
    if (verb === 'tts' && (entry.dialogue || entry.clones === 'only')) return [];
    return entry.ways.filter((w) => verb === 'tts' || avatarModel(w.spec))
      .map((w) => ({ ...w, maker: entry.maker, key: entry.key }));
  });
  const matches = (w: Way, p: ModelPick) => w.via === p.via && w.model === (p.model ?? '');
  const preferred = state?.defaults[verb];
  const defaultWay = preferred && 'via' in preferred
    ? ways.find((w) => w.key === preferred.key && w.model === preferred.model
      && (preferred.via ? w.via === preferred.via : preferred.chosen)) : null;
  const way = preferred && 'off' in preferred ? undefined
    : pick ? ways.find((w) => matches(w, pick)) : defaultWay ?? ways.find((w) => w.ready) ?? ways[0];
  return {
    way,
    pick: way ? { via: way.via, ...(way.model ? { model: way.model } : {}) } : null,
    filter: (m: { id: string }) => ways.some((w) => w.model === m.id),
  };
}

/** A single speaker in the editor's language comes first, then the provider's featured voices. */
export function voiceChoices(voices: readonly LibraryVoice[], maker: string, language: string) {
  const local = language.split('-')[0].toLowerCase();
  const rank = (v: LibraryVoice) => (v.language?.split(/[-_]/)[0].toLowerCase() === local ? 2 : 0) + Number(Boolean(v.featured));
  return voices.filter((v) => v.provider === maker && !v.pair).sort((a, b) => rank(b) - rank(a));
}
