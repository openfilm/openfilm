/** A thing's small picture wherever it is only named: in the bar at the foot, a list, a menu. */
import * as React from 'react';
import { File as FileIcon, Folder } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { libraryUrl, posterUrl, TEXT_COMPONENT, type LibraryItem } from '@/lib/library';
import type { OwnFile } from '@/lib/library-wall';
import { voiceLook } from '@/lib/library-voices';
import { PLAIN } from '@/lib/plain-picture';
import { pickedFirst } from '@/lib/scenes';
import { usePart } from '@/studio/parts';
import { Shown } from '../chat-home/Shown';
import css from './dock.module.css';
import { Small, WaveOf } from './FileCell';
import { LiveTitle } from './live-title';
import { middleOf, momentsCell } from './moments';
import { useSeenOn } from './seen-on';
import { ItemWave } from './sound';
import type { Thing } from './things';
import { wordsCell } from './tried';

/** A filter, on the picture its page shows filters on (looks.tsx). */
function Graded({ item }: { item: LibraryItem }) {
  return <img src={useSeenOn() ?? (item.sample ? libraryUrl(item.sample) : PLAIN)} alt="" draggable={false} style={{ filter: item.filter }} />;
}

export function Picture({ thing, square, large }: { thing: Thing; square?: boolean; /** as large as what it is in */ large?: boolean }) {
  const lang = useLanguage();
  const TextSample = usePart('library.textSample');
  const own = wordsCell.use().text.trim();
  const moments = momentsCell.use();
  const box = (children: React.ReactNode, how: { square?: boolean; clear?: boolean; round?: boolean } = {}) => (
    <span className={large ? css.pictureLarge : css.picture} data-square={(!large && (square || how.square)) || undefined} data-clear={how.clear || undefined} style={how.round && !large ? { borderRadius: '50%' } : undefined}>{children}</span>
  );
  const ofFile = (file: OwnFile | undefined) => {
    if (!file || file.kind === 'other') return box(<FileIcon size={18} strokeWidth={1.6} />, { square: true });
    if (file.kind === 'audio') return box(<span className={css.wave}><WaveOf file={file} bars={large ? 60 : 16} /></span>, { square: true });
    const moment = moments.get(file.path);
    return box(<Small file={file} at={moment && middleOf(moment)} />);
  };
  switch (thing.kind) {
    case 'file': case 'liked': return ofFile(thing.file);
    case 'gone': return thing.gone.folder && !thing.gone.file ? box(<Folder size={18} strokeWidth={1.6} />, { square: true }) : ofFile(thing.gone.file);
    case 'item': {
      const { item } = thing;
      if (item.cat === 'music' && item.cover) return box(<img src={libraryUrl(item.cover)} alt="" draggable={false} />, { square: true });
      if (item.kind === 'sound') return box(<span className={css.wave}><ItemWave item={item} /></span>, { square: true });
      if (item.kind === 'look') return box(<Graded item={item} />);
      if ((item.kind === 'textstyle' || item.kind === 'textmotion' || item.id === TEXT_COMPONENT) && TextSample) return box(<TextSample lang={lang} vars={item.vars} {...(own ? { words: own } : {})} />);
      if (item.cat === 'text' && item.kind === 'page') return box(<LiveTitle item={item} lang={lang} own={own} />);
      return box(<img src={posterUrl(item)} alt="" draggable={false} />, item.cat === 'sticker' ? { square: true, clear: true } : {});
    }
    case 'voice': case 'own-voice': return box(<span style={{ position: 'absolute', inset: 0, ...voiceLook(thing.voice) }} />, { square: true, round: true });
    case 'role': return box(thing.role.pictures[0] ? <img src={thing.role.pictures[0].url} alt="" draggable={false} /> : null, { square: true });
    case 'stock': return box(<img src={thing.stock.thumb} alt="" draggable={false} referrerPolicy="no-referrer" />);
    case 'skill': return box(<Shown scene={thing.skill.scene} look={thing.skill.look ?? (thing.skill.scene.look && pickedFirst(thing.skill.scene, lang)[thing.skill.scene.look])} picks={pickedFirst(thing.skill.scene, lang)} />);
  }
}
