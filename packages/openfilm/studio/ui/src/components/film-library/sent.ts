/**
 * What the Library beside a film is asked to show from elsewhere: a kind, or one thing of it, sent from the Library's own
 * page, the Community or an editor (lib/library-reveal); a file of the project, pointed at in the film or the
 * conversation. And the way from here to the whole of the Library, at the same place.
 */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { CAPTIONS, filmOf, filmPlace, isKind, librarySpot, showLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { builtInItem, BUILT_IN, useLibraryIndex, type LibraryItem } from '@/lib/library';
import { OTHERS, partsOf } from '@/lib/library-parts';
import { setPicked } from '@/lib/library-picked';
import { onRevealInLibrary, takeSent, type Revealed } from '@/lib/library-reveal';
import { useLibraryVoices } from '@/lib/library-voices';
import { usePrivateVoice } from '@/lib/private-voices';
import { sideHistory } from '@/lib/side-history';
import { queryCell } from '../library-page/desk';
import { kindOf } from '../library-page/items';
import { keptLook } from '../library-page/kept-look';
import { packPart, sentCell, showPart } from '../library-page/parted';
import { itemThing, ownVoiceThing, voiceThing, type Thing } from '../library-page/things';
import { paneCell } from './side';

export function openWhole(): void {
  const { kind, at } = librarySpot('film');
  sideHistory.open({ page: 'library', place: kind, at: kind === 'files' && filmOf(at) !== null ? '' : at });
}

const kindOfCategory = (category: string): LibraryKind => (category === 'captions' ? 'text' : isKind(category) ? category : 'files');
/** What one made and kept oneself (lib/library-reveal `line`) is all in one part of its kind. */
const isOwn = (line: string | undefined): boolean => line === 'presets' || Boolean(line?.startsWith('library:ownpack:'));

/** `front`: this film's page is the one in front, and what is asked for is asked of it. */
export function useSentHere(projectId: string, front: boolean, file: number | undefined): void {
  const lang = useLanguage();
  const voices = useLibraryVoices()?.voices;
  const index = useLibraryIndex();
  /* what of its kind is asked for, a thing or a pack: shown once the list that has it is here */
  const [sought, setSought] = React.useState<Revealed | null>(null);
  const own = usePrivateVoice(sought?.voiceModel && sought.one?.startsWith('o:') ? sought.one.slice(2) : undefined);
  React.useEffect(() => {
    if (!front) return undefined;
    const show = (asked: Revealed | null) => {
      if (!asked) return;
      const { category, group, line, one } = asked;
      const captions = category === 'captions';
      paneCell.set(captions && (group === 'speech' || group === 'file') ? { as: 'captions', from: group } : null, 'film');
      queryCell.set('', 'film');
      showLibrarySpot({ kind: kindOfCategory(category), at: captions ? CAPTIONS : '' }, 'film');
      if (isOwn(line)) showPart(category, 'mine', 'film');
      setSought(one || (group && !captions && !isOwn(line)) ? asked : null);
    };
    show(takeSent());
    return onRevealInLibrary(() => show(takeSent()));
  }, [front]);
  React.useEffect(() => {
    if (!sought) return;
    const { one, group, voiceModel } = sought;
    /* the part of its kind it is in: some of each is all the page of a kind shows of thousands */
    const to = (item: LibraryItem, part: string) => {
      const kind = kindOf(item);
      if (kind === 'caption') showLibrarySpot({ kind: 'text', at: CAPTIONS }, 'film'); else if (kind) showPart(kind, part, 'film');
    };
    if (!one) {
      if (!index) return;
      setSought(null);
      /* a pack of words says which of the two it is of, which their page tells by itself */
      const pack = (group ?? '').replace(/^(tpl|art):/, '');
      const among = index.items.filter((item) => item.group === pack);
      const first = among.find((item) => kindOf(item) !== 'caption') ?? among[0];
      if (first) to(first, packPart(pack));
      return;
    }
    const voice = one.startsWith('voice:') ? voices?.find((each) => `voice:${each.provider}/${each.id}` === one) : undefined;
    const item = one.startsWith('voice:') || one.startsWith('o:') ? null : builtInItem(`${BUILT_IN}/${one}`);
    const reader = voice ? voiceThing(voice) : own ? ownVoiceThing(own) : null;
    const thing: Thing | null = reader ? (voiceModel ? { ...reader, voiceModel } : reader) : item ? itemThing(item, lang) : keptLook(one, lang);
    if (!thing) return;
    setSought(null);
    sentCell.set(thing.key, 'film');
    if (reader && voiceModel) showPart('voice', own ? 'mine' : '', 'film');
    if (thing.kind === 'item') to(thing.item, item ? partsOf(item)[0]?.id ?? OTHERS : 'mine');
    /* picked, and so tried, once its page is there: going to it lets go of what was picked before */
    requestAnimationFrame(() => {
      setPicked<Thing>({ list: [thing], anchor: thing.key }, 'film');
      requestAnimationFrame(() => document.querySelector(`[data-film-library] [data-thing="${CSS.escape(thing.key)}"]`)?.scrollIntoView({ block: 'center' }));
    });
  }, [sought, index, voices, own, lang]);
  /* a file of the project's: among them, where its pane finds it (MediaPool `reveal`) */
  const last = React.useRef<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    if (file === undefined || file === last.current) return;
    last.current = file;
    paneCell.set(null, 'film');
    queryCell.set('', 'film');
    showLibrarySpot({ kind: 'files', at: filmPlace(projectId) }, 'film');
  }, [file, projectId]);
}
