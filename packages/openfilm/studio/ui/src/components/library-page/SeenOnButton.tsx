/** 看在: which picture the looks on the page are drawn on. The film's own, one of the person's photos, or each one's sample. */
import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '@/i18n';
import { savedSources } from '@/lib/saved';
import { drawsHere } from '@/lib/held-files';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { Popover } from '../Popover';
import { photosOf } from './own-photos';
import page from './page.module.css';
import { setSeenOn, useFilmPicture, useSeenOn, useSeenOnPick } from './seen-on';
import { fillIn } from './words';

/** A photo as a look is drawn on it: the file itself, or for one no page draws (a HEIC) the picture made of it. */
const urlOf = (file: OwnFile): string => (drawsHere(file.name) ? savedSources.file(file) : savedSources.poster?.(file) ?? savedSources.file(file));

export function SeenOnButton() {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const pick = useSeenOnPick();
  const film = useFilmPicture();
  const shown = useSeenOn();
  const { files } = useLibraryWall();
  const photos = React.useMemo(() => (open ? photosOf(files, 8) : []), [open, files]);
  const choose = (on: Parameters<typeof setSeenOn>[0]) => { setSeenOn(on); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={
      <button type="button" className={page.seenOn} aria-expanded={open} data-library-seen-on="" onClick={() => setOpen(!open)}>
        {t('libraryPage.seenOn')}{shown ? <img src={shown} alt="" /> : <span>{t('libraryPage.seenOnSample')}</span>}<ChevronDown size={14} strokeWidth={1.8} />
      </button>
    }>
      <div className={page.panel} style={{ position: 'static', width: 280 }}>
        {film ? <button type="button" className={page.panelRow} aria-pressed={pick === 'film'} onClick={() => choose('film')}><img src={film.url} alt="" /><span>{fillIn(t('libraryPage.seenOnFilm'), { film: film.name })}</span></button> : null}
        <button type="button" className={page.panelRow} aria-pressed={pick === 'sample'} onClick={() => choose('sample')}><i aria-hidden /><span>{t('libraryPage.seenOnSamples')}</span></button>
        {photos.length ? <>
          <p className={page.panelTitle} style={{ paddingTop: 10 }}>{t('libraryPage.myPhotos')}</p>
          <div className={page.grounds}>{photos.map((file) => <button key={file.path} type="button" aria-label={file.name} aria-pressed={typeof pick === 'object' && pick.path === file.path} onClick={() => choose({ path: file.path, url: urlOf(file) })}><img src={savedSources.poster?.(file) ?? savedSources.file(file)} alt="" loading="lazy" /></button>)}</div>
        </> : null}
      </div>
    </Popover>
  );
}
