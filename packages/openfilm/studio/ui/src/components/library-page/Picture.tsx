/** A thing's small picture wherever it is only named: in a list, a menu. */
import * as React from 'react';
import { File as FileIcon, Image as ImageIcon } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { libraryUrl, posterUrl, TEXT_COMPONENT, type LibraryItem } from '@/lib/library';
import type { OwnFile } from '@/lib/library-wall';
import { voiceLook } from '@/lib/library-voices';
import { useLookOf } from '@/lib/own-look';
import { isOwnPage } from '@/lib/own-page';
import { PLAIN } from '@/lib/plain-picture';
import { pickedFirst } from '@/lib/scenes';
import { usePart } from '@/studio/parts';
import { Shown } from '../chat-home/Shown';
import { Cover } from './Cover';
import css from './parts.module.css';
import { isLine, Small, WaveOf } from './FileCell';
import { ImgOr } from './ImgOr';
import { kindOf } from './items';
import { KindMark } from './kind-mark';
import { LiveTitle } from './live-title';
import { middleOf, momentsCell } from './moments';
import { OwnPage } from './OwnPage';
import { useSeenOn } from './seen-on';
import { ItemWave } from './sound';
import { itemThing, type Thing } from './things';
import { wordsCell } from './tried';

/** A filter, on the picture its page shows filters on (looks.tsx). */
function Graded({ item }: { item: LibraryItem }) {
  return <ImgOr src={useSeenOn() ?? (item.sample ? libraryUrl(item.sample) : PLAIN)} style={{ filter: item.filter }} or={<KindMark kind="filter" />} />;
}

export function Picture({ thing, square, large }: { thing: Thing; square?: boolean; /** as large as what it is in */ large?: boolean }) {
  const lang = useLanguage();
  const TextSample = usePart('library.textSample');
  const own = wordsCell.use().text.trim();
  const moments = momentsCell.use();
  const look = useLookOf(thing.kind === 'file' ? thing.file : null);
  const box = (children: React.ReactNode, how: { square?: boolean; clear?: boolean; round?: boolean; line?: boolean } = {}) => (
    <span className={large ? css.pictureLarge : css.picture} data-square={(!large && (square || how.square)) || undefined} data-clear={how.clear || undefined} data-line={how.line || undefined} style={how.round && !large ? { borderRadius: '50%' } : undefined}>{children}</span>
  );
  const ofFile = (file: OwnFile | undefined) => {
    if (!file || file.kind === 'other') return box(<FileIcon size={18} strokeWidth={1.6} />, { square: true });
    if (file.kind === 'audio') return box(<span className={css.wave}><WaveOf file={file} bars={large ? 60 : 16} /></span>, { square: true });
    const moment = moments.get(file.path);
    return box(<Small file={file} at={moment && middleOf(moment)} />, { line: isLine(file) });
  };
  switch (thing.kind) {
    case 'file': {
      /* a material of one's own: as what it does, not as the file it is */
      if (isOwnPage(thing.file)) return box(<OwnPage file={thing.file} playing={Boolean(large)} />);
      if (look?.item) return <Picture thing={itemThing(look.item, lang)} {...(square ? { square } : {})} {...(large ? { large } : {})} />;
      return ofFile(thing.file);
    }
    case 'item': {
      const { item } = thing;
      if (item.cat === 'music') return box(<Cover item={item} />, { square: true });
      if (item.kind === 'sound') return box(<span className={css.wave}><ItemWave item={item} /></span>, { square: true });
      if (item.kind === 'look') return box(<Graded item={item} />);
      if ((item.kind === 'textstyle' || item.kind === 'textmotion' || item.id === TEXT_COMPONENT) && TextSample) return box(<TextSample lang={lang} vars={item.vars} {...(own ? { words: own } : {})} />);
      if (item.cat === 'text' && item.kind === 'page') return box(<LiveTitle item={item} lang={lang} own={own} />);
      const kind = kindOf(item);
      return box(<ImgOr src={posterUrl(item)} or={kind ? <KindMark kind={kind === 'caption' ? 'text' : kind} /> : null} />, item.cat === 'sticker' ? { square: true, clear: true } : {});
    }
    case 'voice': case 'own-voice': return box(<span style={{ position: 'absolute', inset: 0, ...voiceLook(thing.voice) }} />, { square: true, round: true });
    case 'role': return box(thing.role.pictures[0] ? <ImgOr src={thing.role.pictures[0].url} or={<KindMark kind="role" />} /> : null, { square: true });
    case 'stock': return box(<ImgOr src={thing.stock.thumb} referrerPolicy="no-referrer" or={<ImageIcon size={18} strokeWidth={1.6} />} />);
    case 'skill': return box(<Shown scene={thing.skill.scene} look={thing.skill.look ?? (thing.skill.scene.look && pickedFirst(thing.skill.scene, lang)[thing.skill.scene.look])} picks={pickedFirst(thing.skill.scene, lang)} />);
  }
}
