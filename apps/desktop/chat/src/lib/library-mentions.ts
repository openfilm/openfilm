/** References that work both before a project exists and in a project's conversation.
 * Keep the large catalog out of startup and preserve each resource's usual selection behavior. */
import React from 'react';
import { lookup } from 'openfilm/studio-ui/i18n/index.ts';
import type { Reference } from 'openfilm/studio-ui/lib/host.ts';
import type { HeldFile } from 'openfilm/studio-ui/lib/held-files.ts';
import { inLibrary, nameOf, readIndex } from 'openfilm/studio-ui/lib/library.ts';
import { voiceAccess, voiceKey, voiceRef, type LibraryVoices } from 'openfilm/studio-ui/lib/library-voices.ts';
import { privateVoiceAccess, isPrivateVoice, type PrivateVoice } from 'openfilm/studio-ui/lib/private-voices.ts';
import type { ProvidersState } from 'openfilm/studio-ui/lib/providers.ts';
import { referenceOf } from 'openfilm/studio-ui/lib/own-references.ts';
import { localMediaPaths } from 'openfilm/studio-ui/lib/resource-drag.ts';
import { useT, useUiLocale, type UiLocale } from '@/i18n';
import type { MentionItem, MentionProvider, PromptReference } from '@/components/prompt-editor';

interface Saved {
  files: { path: string; kind: string; mtime: number; added?: number; saved?: { file?: string } }[];
  links?: Record<string, { to: string; missing?: boolean }>;
  catalog?: { items: Record<string, { tags?: string[]; note?: string }> };
}

async function get<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(response.statusText);
  return response.json();
}

type PickRef = (refs: Reference[]) => PromptReference[];
type PickFile = (file: HeldFile) => PromptReference[] | null;

async function savedFiles(pick: PickFile, home: boolean): Promise<MentionItem[]> {
  const [{ saved }, listing] = await Promise.all([
    get<{ saved: { path: string } }>('/api/locations'), get<Saved>('/api/saved/files?at=saved&view=files'),
  ]);
  const offline = Object.keys(listing.links ?? {}).filter(key => listing.links?.[key]?.missing);
  const when = (file: Saved['files'][number]) => file.added ?? file.mtime;
  return listing.files.sort((a, b) => when(b) - when(a)).flatMap(file => {
    const key = file.path;
    if (offline.some(root => key === root || key.startsWith(root + '/'))) return [];
    // Bundles without a standalone media file cannot be attached as a file.
    const source = file.saved ? file.saved.file?.split('#')[0] : key;
    if (!source) return [];
    const path = listing.links?.[key]?.to || localMediaPaths(saved.path, [source], true)[0];
    if (!path) return [];
    const name = key.split('/').at(-1) ?? key;
    const meta = listing.catalog?.items[key];
    const dir = key.slice('saved/'.length, key.lastIndexOf('/'));
    const kind: HeldFile['kind'] = file.kind === 'image' || file.kind === 'video' || file.kind === 'audio' ? file.kind : 'file';
    return [{
      id: 'saved:' + key, kind: 'file', label: name, detail: dir, describes: true,
      keywords: [key, ...(meta?.tags ?? []), meta?.note ?? ''],
      // On home, a file joins the thumbnails already held for the first message.
      action: home,
      select: () => pick({
        key: path, name, path, kind, file: null,
        url: kind === 'video' || kind === 'image' ? '/api/saved/file?path=' + encodeURIComponent(source) : null,
      }),
    }];
  });
}

let voiceCatalog: Promise<LibraryVoices> | undefined;
async function voices(pick: PickRef, aliases: string[]): Promise<MentionItem[]> {
  const [library, own, providers] = await Promise.all([
    voiceCatalog ??= get<LibraryVoices>('/api/library/voices').catch(error => { voiceCatalog = undefined; throw error; }),
    get<{ voices: PrivateVoice[] }>('/api/voices').catch(() => ({ voices: [] })),
    get<ProvidersState>('/api/providers').catch(() => null),
  ]);
  const services = new Map(library.providers.map(s => [s.id, s]));
  const access = voiceAccess(library.providers, providers);
  return [...own.voices.filter(v => privateVoiceAccess(v)), ...library.voices].flatMap(voice => {
    const service = services.get(voice.provider);
    if (!service) return [];
    const via = isPrivateVoice(voice) ? privateVoiceAccess(voice) : access[voice.provider];
    return [{
      id: voiceKey(voice), kind: 'thing', icon: 'audio', label: voice.name,
      detail: [voice.language, service.name].filter(Boolean).join(' · '), describes: true,
      keywords: [voice.id, service.name, voice.language ?? '', voice.accent ?? '', ...voice.tags, ...aliases],
      select: () => pick([referenceOf(voiceRef(voice, service, via))]),
    }];
  });
}

/** These library items have a direct OpenFilm command the agent can use by id. */
async function catalog(pick: PickRef, locale: UiLocale): Promise<MentionItem[]> {
  const [index, added] = await Promise.all([readIndex(), get<{ ids: string[] }>('/api/library/added').catch(() => ({ ids: [] }))]);
  const verbs = { music: 'music-search', sound: 'sfx-search', sticker: 'sticker' };
  return (index?.items ?? []).flatMap(item => {
    const cat = item.cat;
    if ((cat !== 'music' && cat !== 'sound' && cat !== 'sticker') || !inLibrary(item, added.ids)) return [];
    const label = nameOf(item.name, locale);
    const detail = lookup('assetDrawer.cat_' + cat, locale);
    const id = 'library:' + item.id;
    return [{
      id, kind: 'thing', label, detail, icon: cat === 'sticker' ? 'image' : 'audio',
      keywords: [item.id, item.name.en, detail, ...(item.tags ?? [])],
      select: () => pick([{
        id, owner: 'library', kind: cat, label, detail, shows: false, icon: cat === 'sticker' ? 'image' : 'audio',
        facts: `${cat} ${JSON.stringify(item.name.en)} from the library. Use openfilm media get ${verbs[cat]} --take ${JSON.stringify(item.id)}.`,
      }]),
    }];
  });
}

export function useLibraryMentions(skillMenu: MentionProvider, take: PickRef, add: PickFile, home = false) {
  const t = useT();
  const locale = useUiLocale();
  const handlers = React.useRef({ take, add });
  handlers.current = { take, add };
  const [files, setFiles] = React.useState<MentionItem[]>([]);
  const [voiceItems, setVoices] = React.useState<MentionItem[]>([]);
  const [items, setItems] = React.useState<MentionItem[]>([]);
  const request = React.useRef(0);
  const load = React.useCallback(() => {
    const pick: PickRef = refs => handlers.current.take(refs);
    // Newly imported files should be searchable even while a previous catalog fetch is pending.
    const current = ++request.current;
    const update = (source: Promise<MentionItem[]>, set: (items: MentionItem[]) => void) => {
      void source.catch(() => []).then(result => { if (current === request.current) set(result); });
    };
    update(savedFiles(file => handlers.current.add(file), home), setFiles);
    update(voices(pick, [t('mention.groupVoices'), t('refCard.title.voice')]), setVoices);
    update(catalog(pick, locale), setItems);
  }, [home, locale, t]);
  const providers = React.useMemo<MentionProvider[]>(() => [
    { id: 'saved', groupLabel: t('mention.groupLibrary'), items: files, emptyLimit: 4 },
    { id: 'skill-search', groupLabel: lookup('desktopNavigation.libSkills', locale), items: skillMenu.items, emptyLimit: 4 },
    { id: 'voices', groupLabel: t('mention.groupVoices'), items: voiceItems, emptyLimit: 4 },
    { id: 'library', groupLabel: t('project.assets'), items, emptyLimit: 0 },
    skillMenu, // / still opens the full, dedicated skill menu.
  ], [files, voiceItems, items, skillMenu, locale, t]);
  return { providers, load };
}
