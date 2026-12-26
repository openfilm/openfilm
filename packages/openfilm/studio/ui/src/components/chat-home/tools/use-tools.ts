/**
 * Every tool there is, as the small card of the composer and the window of all of them (ToolMenu, ToolsPanel) list them:
 * skills, connectors and voices, which of them are installed (`mine`) and which of those are on (`on`). A skill or a
 * connector is used once it is installed; what is installed is turned off, on again or uninstalled among one's own. One
 * list, so that what is installed in one place is so in the other.
 */
import * as React from 'react';
import { useLanguage, useT, type Language } from '@/i18n';
import { purposeOf, inOrderOfUse, PURPOSES, type Purpose } from '@/lib/connector-uses';
import type { ThingId } from '@/lib/home-page';
import { beginOwnTools, ownTools, recentTools, standingOf, starOf } from '@/lib/home-tools';
import type { HostConnector } from '@/lib/host';
import { useLibraryFavorites } from '@/lib/library';
import { languageOf, useLibraryVoices, useServices, voiceAccess, type LibraryVoice, type LibraryVoices, type VoiceAccess, type VoiceService } from '@/lib/library-voices';
import type { Category } from '@/lib/plugin-profile';
import { isPrivateVoice, privateVoiceAccess, usePrivateVoices, type PrivateVoice, type VoiceConnection } from '@/lib/private-voices';
import { connectorIdOf } from '@/lib/project-plugins';
import { sourcesApi } from '@/lib/project-sources';
import { inOrder, languageName, usesOf, type VoiceUse } from '@/lib/voice-words';
import { voiceWords } from '../../library-page/voice-words';
import { voiceThing } from '../keeps';
import { categoryOf, madeBy, type Thing, type Things } from '../things';
import { connects } from '../use-thing';
import { isHere } from './shared';

export { PURPOSES, type Purpose };
/** The categories the Community has its skills in, those most come for first. */
export const SKILL_SORTS = ['recipe', 'edit', 'picture', 'sound', 'material', 'tool'] as const satisfies readonly Category[];
export type VoiceSift = '' | 'f' | 'm' | 'pair' | VoiceUse;

export interface Tools {
  skills: readonly Thing[]; off: readonly Thing[]; connectors: readonly Thing[];
  /** the library's, in the order they are offered in; null: still being read */
  voices: readonly Thing[] | null;
  /** the person's own, the newest first */
  own: readonly Thing[];
  voiceOf: (thing: Thing) => LibraryVoice | PrivateVoice | undefined;
  library: LibraryVoices | null;
  /** where one's own voices are made */
  makers: readonly VoiceConnection[];
  access: Readonly<Record<string, VoiceAccess>>;
  /** a voice, or two of them together, as it goes into what is written */
  asThing: (voice: LibraryVoice) => Thing;
  languages: readonly { code: string; name: string; many: number }[];
  sortOf: (skill: Thing) => Category;
  purposeOf: (connector: Thing) => Purpose;
  /** One's own, the one thing told of any tool: a skill or a connector installed or made, a voice made or kept. */
  mine: (thing: Thing) => boolean;
  /** installed and not turned off: it is offered where one writes, and an agent is given it */
  on: (thing: Thing) => boolean;
  /** its sign-in is still to be done, or is to be done again */
  signedOut: (connector: Thing) => boolean;
  /** a voice of the library's, put among one's own */
  kept: (voice: Thing) => boolean;
  /** how many have it, where that is counted */
  installs: (thing: Thing) => number | null;
  stateOf: (connector: Thing) => HostConnector | undefined;
  /** used last, or just installed: those that are on */
  recent: readonly Thing[];
  waiting: boolean;
  /** by its id, wherever it is listed */
  of: (id: ThingId) => Thing | undefined;
  reloadOwn: () => void;
}

/** What of it is found: its name, and all that is said of it, with who made it. */
export const says = (thing: Thing) => ({ name: thing.name, more: [thing.gist, thing.said ?? '', thing.id.slice(thing.id.indexOf(':') + 1)].join(' ') });
export const speaks = (tools: Tools, thing: Thing, language: string): boolean => { const voice = tools.voiceOf(thing); return !voice || languageOf(voice) === language; };
export function siftsVoice(tools: Tools, thing: Thing, sift: VoiceSift): boolean {
  const voice = tools.voiceOf(thing);
  if (!voice) return false;
  if (sift === 'pair') return Boolean(voice.pair);
  if (voice.pair) return false;
  return !sift || (sift === 'f' || sift === 'm' ? voice.gender === sift : usesOf(voice).includes(sift));
}
export const homeLanguage = (lang: Language): string => lang.split('-')[0]!;

export function useTools(things: Things, states: ReadonlyMap<string, HostConnector> | null): Tools {
  const t = useT();
  const language = useLanguage();
  const library = useLibraryVoices(), services = useServices(), mine = usePrivateVoices();
  const stars = useLibraryFavorites();
  const [stats, setStats] = React.useState<Readonly<Record<string, { installs: number }>>>({});
  React.useEffect(() => { let live = true; void sourcesApi.communityStats().then((read) => { if (live) setStats(read); }); return () => { live = false; }; }, []);
  React.useState(beginOwnTools);
  const used = React.useSyncExternalStore(recentTools.subscribe, recentTools.get), standings = React.useSyncExternalStore(ownTools.subscribe, ownTools.get);
  const voices = React.useMemo(() => {
    const access = voiceAccess(library?.providers ?? [], services), by = new Map((library?.providers ?? []).map((service) => [service.id, service]));
    const home = homeLanguage(language), voiceOf = new Map<ThingId, LibraryVoice | PrivateVoice>();
    const serviceOf = (voice: LibraryVoice): VoiceService => by.get(voice.provider) ?? { id: voice.provider, name: mine.services.find((one) => one.id === voice.provider)?.name ?? voice.provider, models: [] };
    const asThing = (voice: LibraryVoice): Thing => voiceThing(voice, serviceOf(voice), isPrivateVoice(voice) ? privateVoiceAccess(voice) : access[voice.provider],
      isPrivateVoice(voice) ? t('homeTools.myVoice') : voiceWords(voice, language, t, languageOf(voice) !== home));
    const listed = (some: readonly LibraryVoice[]) => some.map((voice) => { const thing = asThing(voice); voiceOf.set(thing.id, voice); return thing; });
    const said = (library?.voices ?? []).filter((voice) => by.has(voice.provider));
    const many = new Map<string, number>();
    for (const voice of said) { const code = languageOf(voice); if (code) many.set(code, (many.get(code) ?? 0) + 1); }
    if (!many.has(home)) many.set(home, 0);
    const languages = [...many].sort((a, b) => Number(b[0] === home) - Number(a[0] === home) || b[1] - a[1]).map(([code, count]) => ({ code, name: languageName(code, language), many: count }));
    return { all: library ? listed(inOrder(said)) : null, own: listed([...mine.voices].sort((a, b) => b.updated - a.updated)), voiceOf, access, asThing, languages };
  }, [library, services, mine.voices, mine.services, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const connectors = React.useMemo(() => {
    const byId = new Map(things.connectors.map((thing) => [thing.id, thing]));
    return inOrderOfUse(things.connectors.map(({ id }) => ({ id: id.slice('connector:'.length) })), language).flatMap(({ id }) => byId.get(`connector:${id}`) ?? []);
  }, [things.connectors, language]);
  return React.useMemo((): Tools => {
    const stateOf = (thing: Thing) => (thing.kind === 'connector' ? states?.get(connectorIdOf(thing.plugin)) : undefined);
    const starSet = new Set(stars);
    const all = new Map<ThingId, Thing>([...things.off, ...things.skills, ...connectors, ...(voices.all ?? []), ...voices.own].map((thing) => [thing.id, thing]));
    const of = (id: ThingId) => all.get(id);
    const signedOut = (thing: Thing) => connects(thing) && !stateOf(thing)?.connected;
    const kept = (thing: Thing) => thing.kind === 'voice' && starSet.has(starOf(thing.id));
    const installed = (thing: Thing): boolean => {
      if (thing.kind === 'scene') return standingOf(standings, thing.id) !== 'gone';
      const voice = voices.voiceOf.get(thing.id);
      if (voice) return isPrivateVoice(voice) || kept(thing);
      if (thing.kind !== 'connector' || madeBy(thing) === 'mine') return isHere(thing);
      const state = stateOf(thing);
      if (connects(thing)) return Boolean(state?.connected || state?.expired || state?.signingIn);
      return thing.plugin.skill ? isHere(thing) : thing.plugin.installed ?? thing.plugin.on;
    };
    const on = (thing: Thing): boolean => installed(thing) && (thing.kind === 'scene' ? standingOf(standings, thing.id) === 'on'
      : thing.kind === 'skill' ? !thing.skill.off
        : thing.kind === 'connector' ? (thing.plugin.skill ? !thing.skill?.off : thing.plugin.on) : true);
    return {
      skills: things.skills, off: things.off, connectors, voices: voices.all, own: voices.own, languages: voices.languages, access: voices.access, asThing: voices.asThing, library, makers: mine.services,
      voiceOf: (thing) => voices.voiceOf.get(thing.id),
      sortOf: categoryOf,
      purposeOf: (thing) => (thing.kind === 'connector' ? purposeOf(thing.plugin.id, thing.plugin.profile?.category ?? thing.skill?.profile?.category) : 'read'),
      mine: installed, on, signedOut, kept,
      installs: (thing) => (thing.kind === 'skill' ? stats[thing.skill.uid]?.installs ?? null : thing.kind === 'connector' && thing.plugin.skill ? stats[thing.plugin.skill]?.installs ?? null : null),
      stateOf,
      recent: used.flatMap((id) => of(id) ?? []).filter((thing) => thing.kind === 'voice' || on(thing)),
      waiting: things.waiting, of, reloadOwn: () => { void mine.reload(); },
    };
  }, [things, connectors, voices, stars, stats, used, standings, library, mine.services, states]); // eslint-disable-line react-hooks/exhaustive-deps
}
