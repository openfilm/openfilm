/**
 * A film of the Community, for whoever wants one like it: its preview, whose it is and how many made one of it, and one
 * button that gets it into a project of one's own (library/ExamplePage `useRemix`). It is seen whole, with how it was
 * made, on its own page.
 */
import * as React from 'react';
import { ArrowUpRight, Clapperboard, Repeat2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { usePublicMaker } from '@/lib/community-profiles';
import { useSocial } from '@/lib/community-social';
import { wordIn } from '@/lib/community-words';
import { filmEntry, lengthOf, useFilmKind, type FilmExample } from '@/lib/film-pages';
import { openExample } from '@/lib/plugins-window';
import { CardPicture } from '../library/CardPicture';
import { MakerMark } from '../library/CommunityHome';
import { makerShown } from '../library/FilmCard';
import { MakerPicture } from '../library/WorkPage';
import { HomeDialog, type Left } from './HomeDialog';
import { KindMark } from './Kinds';
import { StagePane } from './SceneStage';
import { Cover } from './Shown';
import styles from './Dialog.module.css';

const TITLE = 'remake-dialog-title';

function Inside({ film, onRemix }: { film: FilmExample; onRemix: (film: FilmExample) => void }) {
  const t = useT();
  const language = useLanguage();
  const [playing, setPlaying] = React.useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [failed, setFailed] = React.useState(false);
  const owner = film.owner ?? '', profile = usePublicMaker(owner);
  const remixes = useSocial().counts[filmEntry(film) ?? '']?.remixes ?? 0;
  const sort = useFilmKind()(film.category);
  const poster = film.picture ?? film.poster ?? '';
  const button = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { button.current?.focus({ preventScroll: true }); }, []);
  const about = wordIn(film.words, 'description', language, film.description ?? '');
  const facts = [remixes ? t('chatHome.remade').replace('{n}', remixes.toLocaleString(language)) : null, lengthOf(film.duration), sort].filter((fact): fact is string => Boolean(fact));
  return (
    <>
      <StagePane picture={poster || null} ratio={film.look?.shape ? Math.min(16 / 9, Math.max(9 / 16, film.look.shape)) : 16 / 9} mark={t('chatHome.preview')} playing={playing} onPlaying={film.video ? setPlaying : undefined}>
        <Cover film={film.video ?? null} playing={playing}>
          {poster && !failed ? <CardPicture src={poster} direct={film.pictureAt} look={film.look} lazy={false} onFailed={() => setFailed(true)} /> : <Clapperboard className={styles.none} strokeWidth={1.4} aria-hidden />}
        </Cover>
      </StagePane>
      <form className={styles.form} onSubmit={(event) => { event.preventDefault(); if (film.remixable !== false) onRemix(film); }} data-remake-dialog={film.id}>
        <div className={styles.scroll}>
          <header>
            <KindMark kind="remake" named />
            <h2 id={TITLE}>{wordIn(film.words, 'title', language, film.title)}</h2>
            {owner ? <span className={styles.maker}><MakerPicture name={owner} size={24} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={24} />} />{makerShown(owner, profile?.displayName)}</span> : null}
            {about ? <p data-about="">{about}</p> : null}
          </header>
          {facts.length ? <ul className={styles.facts}>{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : null}
          <ol className={styles.steps}>{['take', 'change', 'keep'].map((step, i) => <li key={step}><i>{i + 1}</i>{t(`chatHome.remakeStep_${step}`)}</li>)}</ol>
        </div>
        <footer>
          {film.remixable !== false ? <button ref={button} type="submit" className={styles.make} data-scene-make=""><Repeat2 size={18} strokeWidth={2} aria-hidden />{t('chatHome.kind_remake')}</button> : null}
          <button type="button" className={styles.second} onClick={() => openExample(film.id)} data-remake-whole="">{t('chatHome.whole')}<ArrowUpRight size={15} strokeWidth={2} aria-hidden /></button>
        </footer>
      </form>
    </>
  );
}

export const FilmDialog = ({ film, onRemix, ...left }: Left & { film: FilmExample; onRemix: (film: FilmExample) => void }) => <HomeDialog label={TITLE} {...left}><Inside key={film.id} film={film} onRemix={onRemix} /></HomeDialog>;
