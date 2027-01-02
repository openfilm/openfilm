import { AudioLines, Image, ImagePlus, Layers } from 'lucide-react';
import { usePackText } from '@/i18n/media-packs';
import { useSpaceText } from '@/i18n/library-files';
import type { Shareable } from '@/lib/community-share';
import { ImgOr } from '../library-page/ImgOr';
import { size, length } from './CommunityShare';
import css from './PackPublishPage.module.css';

export function Picture({ item, sticker = false }: { item: Shareable; sticker?: boolean }) {
  if (!item.media || item.problem) return null;
  if (item.media === 'audio') return <span className={css.sound}><AudioLines size={26} aria-hidden /></span>;
  const path = encodeURIComponent(item.path) + '&v=' + (item.mtimeMs ?? 0);
  return <ImgOr or={<Image size={18} />} src={sticker ? `/api/saved/file?path=${path}` : `/api/saved/media?what=poster&path=${path}`} loading="lazy" />;
}

/** Only the files and display names that will be sent belong in the preview. */
export function FilePackPreview({ items, titleOf, cover, title, about, author, summary, tags, changeCover, onPreview, confirm, excluded }: {
  items: Shareable[];
  titleOf: (item: Shareable) => string;
  cover: Shareable | undefined;
  title: string;
  about: string;
  author: string;
  summary: string;
  tags: string[];
  changeCover: () => void;
  onPreview: (path: string) => void;
  confirm: boolean;
  excluded: number;
}) {
  const words = usePackText();
  const library = useSpaceText();
  const image = cover ?? items[0];
  return <aside className={css.sidebar} aria-label={words('preview')} data-pack-sidebar="">
    <h2>{words('preview')}</h2>
    <div className={css.hero}>
      {image && <Picture item={image} />}
      <span><Layers size={13} aria-hidden />{items.length}</span>
      {!confirm && cover && items.some(it => it.path !== cover.path && it.media !== 'audio') &&
        <button type="button" onClick={changeCover} data-pack-change-cover=""><ImagePlus size={14} />{words('cover')}</button>}
    </div>
    <h3>{title || words('untitled')}</h3>
    <p>{author}</p>
    {about && <p className={css.description}>{about}</p>}
    {!!tags.length && <div className={css.tags}>{tags.map(tag => <span key={tag}>#{tag}</span>)}</div>}
    <div className={css.subtotal}>{summary}</div>
    {excluded > 0 && <p>{words('leftOut').replace('{n}', String(excluded))}</p>}
    {confirm && <div className={css.publicList} data-pack-public-files="">
      {items.map(it => <button key={it.path} type="button" aria-label={library('preview') + ' · ' + titleOf(it)} onClick={() => onPreview(it.path)}>
        <span><Picture item={it} /></span>
        <span><b>{titleOf(it)}</b><small>{[it.part, it.ext.toUpperCase(), size(it.bytes), it.durationMs ? length(it.durationMs) : ''].filter(Boolean).join(' · ')}</small></span>
      </button>)}
    </div>}
  </aside>;
}
