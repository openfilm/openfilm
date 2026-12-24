/**
 * What a brand is written in and what it sounds like, each chosen from a list: the fonts of this computer, shown in the
 * brand's own words, and the library's music, heard with a press. A press marks one; the button, Enter or a second
 * press takes it.
 */
import * as React from 'react';
import { Pause, Play, Search } from 'lucide-react';
import { familyOf } from '../../../../../src/brand-pages.mjs';
import { useLanguage, useT } from '@/i18n';
import { fontBy, fontName, localeOf, nearestWeight, scriptOf, useInstalledFonts, type InstalledFont } from '@/lib/installed-fonts';
import { BUILT_IN, useLibraryFavorites } from '@/lib/library';
import type { BrandMusic, Letters } from '@/lib/library-brands';
import { answers, findItems } from '@/lib/library-search';
import { useLibraryWall } from '@/lib/library-wall';
import { useNearViewport } from '../MediaPreview';
import css from './brands.module.css';
import { Cover } from './Cover';
import { useItems } from './items';
import { hear, stopHearing, usePlaying } from './listen';
import { useOwnFiles } from './Own';
import page from './page.module.css';
import roles from './roles.module.css';
import tiles from './tiles.module.css';
import { bareName, fileThing, type ThingOf } from './things';
import { clock, feelOf, fillIn, listed } from './words';
import { Window } from './Window';

const Find = ({ label, value, onChange, onEnter }: { label: string; value: string; onChange: (value: string) => void; onEnter: () => void }) => (
  <label className={roles.find}><Search size={15} strokeWidth={1.8} /><input autoFocus value={value} placeholder={label} aria-label={label} spellCheck={false}
    onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); onEnter(); } }} /></label>
);

/* ── a font ── */

const GROUPS = [['zh-CN', 'zh'], ['ja-JP', 'ja'], ['ko-KR', 'ko'], ['latin', 'latin']] as const;
/** `sample`: the words it is for. A line in Chinese is asked a Chinese font first, whatever language the app is in. */
export function FontPick({ title, sample, now, usual, onClose, onChoose }: { title: string; sample: string; now?: Letters | undefined; usual: number; onClose: () => void; onChoose: (letters: Letters | null) => void }) {
  const t = useT();
  const lang = useLanguage();
  const fonts = useInstalledFonts();
  const had = fonts && now ? fontBy(fonts, now.family) : undefined;
  const [typed, setTyped] = React.useState('');
  const [chosen, setChosen] = React.useState<{ family: string; weight: number } | null>(now ? { family: now.family, weight: now.weight } : null);
  const list = React.useRef<HTMLDivElement>(null);
  const groups = React.useMemo(() => {
    const words = typed.trim().split(/\s+/).filter(Boolean);
    const wanted = localeOf(sample);
    const fit = (fonts ?? []).filter((font) => !words.length || answers(words, [font.family, ...font.aliases ?? []].join(' ')));
    /* one that is called something in its own writing comes before one that has its letters among many others */
    const own = (font: InstalledFont) => Number(!font.aliases?.length && !/PingFang/.test(font.family));
    return [...GROUPS].sort((a, b) => Number(b[0] === wanted) - Number(a[0] === wanted)).map(([locale, id]) => ({
      id, fonts: fit.filter((font) => scriptOf(font) === locale).sort((a, b) => own(a) - own(b)),
    })).filter((group) => group.fonts.length);
  }, [fonts, typed, sample]);
  const font = chosen && fonts ? fontBy(fonts, chosen.family) : undefined;
  const mark = (one: InstalledFont) => setChosen({ family: one.family, weight: nearestWeight(one, chosen?.weight ?? usual) });
  const take = () => { const one = font ?? groups[0]?.fonts[0]; if (!one) return; onChoose({ family: one.family, weight: chosen && font ? chosen.weight : nearestWeight(one, usual) }); onClose(); };
  /* the one it has now is in sight as the list opens */
  React.useEffect(() => { if (had) list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'center' }); }, [had]);
  return (
    <Window label={title} width={560} onClose={onClose} data-library-brand-fonts="">
      <h2>{title}</h2>
      <div className={css.tried} style={{ fontFamily: familyOf(chosen ? { ...chosen } : undefined), fontWeight: chosen?.weight ?? usual, fontSize: usual > 500 ? 34 : 22 }}>{sample}</div>
      <Find label={t('libraryPage.brandFontSearch')} value={typed} onChange={setTyped} onEnter={() => { if (typed.trim() && groups[0]) { const [first] = groups[0].fonts; if (first && !groups.some((group) => group.fonts.some((one) => one === font))) { mark(first); return; } } take(); }} />
      <div ref={list} className={css.list}>
        {groups.map((group) => (
          <React.Fragment key={group.id}>
            {groups.length > 1 ? <h3>{t(`libraryPage.brandFonts_${group.id}`)}</h3> : null}
            {group.fonts.map((one) => <FontRow key={one.family} font={one} name={fontName(one, lang)} sample={sample} chosen={one === font} onPress={() => (one === font ? take() : mark(one))} />)}
          </React.Fragment>
        ))}
        {fonts && !groups.length ? <p>{t('libraryPage.brandFontNoneFound')}</p> : null}
      </div>
      {font && font.weights.length > 1 ? <div className={css.weights} role="group">{font.weights.map((weight) => (
        <button key={weight} type="button" aria-pressed={weight === chosen?.weight} onClick={() => setChosen({ family: font.family, weight })}>{weightWords(weight, t)}</button>
      ))}</div> : null}
      <div className={roles.foot}>
        {now ? <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => { onChoose(null); onClose(); }}>{t('libraryPage.brandFontOut')}</button> : null}
        <span />
        <button type="button" className={`${page.button} ${page.quietButton}`} onClick={onClose}>{t('libraryPage.cancel')}</button>
        <button type="button" className={`${page.button} ${page.full}`} disabled={!font} data-library-brand-font="" onClick={take}>{t('libraryPage.brandFontUse')}</button>
      </div>
    </Window>
  );
}
/** 粗, 常规…: what a weight is called; one between two is the nearer. */
export const weightWords = (weight: number, t: (key: string) => string): string => t(`libraryPage.weight_${Math.min(900, Math.max(100, Math.round(weight / 100) * 100))}`);

const FontRow = React.memo(function FontRow({ font, name, sample, chosen, onPress }: { font: InstalledFont; name: string; sample: string; chosen: boolean; onPress: () => void }) {
  const [ref, near] = useNearViewport<HTMLButtonElement>(300);
  return (
    <button ref={ref} type="button" className={css.font} aria-pressed={chosen} data-font={font.family} onClick={onPress}>
      <span style={near ? { fontFamily: `'${font.family.replaceAll("'", '')}'` } : undefined}>{near ? sample : ''}</span><small>{name}</small>
    </button>
  );
}, (a, b) => a.font === b.font && a.name === b.name && a.sample === b.sample && a.chosen === b.chosen && !a.chosen);

/* ── its music ── */

type Song = ThingOf<'item'> | ThingOf<'file'>;
const pathOf = (song: Song) => (song.kind === 'item' ? `${BUILT_IN}/${song.item.id}` : song.file.path);
/** The piece a brand has, as it is there now; null: it is gone, or not known yet. */
export function useBrandSong(music: BrandMusic | undefined): Song | null {
  const songs = useItems()?.music;
  const { byPath } = useLibraryWall();
  return React.useMemo(() => {
    if (!music) return null;
    if (!music.path.startsWith(`${BUILT_IN}/`)) { const file = byPath.get(music.path); return file ? fileThing(file) : null; }
    return songs?.find((song) => pathOf(song) === music.path) ?? null;
  }, [music, songs, byPath]);
}
/** How many are drawn: a list one looks through, not all twelve hundred. */
const MOST = 80;

export function MusicPick({ name, now, onClose, onChoose }: { name: string; now?: BrandMusic | undefined; onClose: () => void; onChoose: (music: BrandMusic | null) => void }) {
  const t = useT();
  const all = useItems()?.music;
  const { files } = useLibraryWall();
  const packed = useOwnFiles('music');
  const favorites = useLibraryFavorites();
  const [typed, setTyped] = React.useState('');
  const [chosen, setChosen] = React.useState(now?.path ?? '');
  React.useEffect(() => () => stopHearing(), []);
  const groups = React.useMemo(() => {
    const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length ? new Set(findItems((all ?? []).map((song) => song.item), words)) : null;
    const fit = (all ?? []).filter((song) => !found || found.has(song.item));
    const starred = fit.filter((song) => favorites.includes(song.item.id));
    /* one's own: what was brought as music, then whatever is long enough to be under a film */
    const mine = [...packed, ...files.filter((file) => file.kind === 'audio' && (file.durationMs ?? 0) > 20_000).map(fileThing)].filter(({ file }) => !file.link?.missing && (!words.length || answers(words, file.name)));
    return [
      { id: 'starred', name: t('libraryPage.starredOnes'), songs: starred as readonly Song[] },
      { id: 'mine', name: t('libraryKinds.files'), songs: mine as readonly Song[] },
      { id: 'all', name: t('libraryKinds.music'), songs: fit.filter((song) => !starred.includes(song)).slice(0, MOST) as readonly Song[] },
    ].filter((group) => group.songs.length);
  }, [all, files, packed, favorites, typed, t]);
  const every = React.useMemo(() => groups.flatMap((group) => group.songs), [groups]);
  const take = (song: Song | undefined) => { if (song) { onChoose({ path: pathOf(song), name: bareName(song.name) }); onClose(); } };
  const current = every.find((song) => pathOf(song) === chosen);
  return (
    <Window label={fillIn(t('libraryPage.brandMusicFor'), { name })} width={560} onClose={onClose} data-library-brand-songs="">
      <h2>{fillIn(t('libraryPage.brandMusicFor'), { name })}</h2>
      <Find label={t('libraryPage.brandMusicSearch')} value={typed} onChange={setTyped} onEnter={() => take(current ?? every[0])} />
      <div className={css.list}>
        {groups.map((group) => (
          <React.Fragment key={group.id}>
            {groups.length > 1 ? <h3>{group.name}</h3> : null}
            {group.songs.map((song) => { const path = pathOf(song); return <SongLine key={path} song={song} chosen={path === chosen} onPress={() => { hear(song); setChosen(path); }} onTake={() => take(song)} />; })}
          </React.Fragment>
        ))}
        {all && !every.length ? <p>{t('libraryPage.brandMusicNone')}</p> : null}
      </div>
      <div className={roles.foot}>
        {now ? <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => { onChoose(null); onClose(); }}>{t('libraryPage.brandMusicOut')}</button> : null}
        <span />
        <button type="button" className={`${page.button} ${page.quietButton}`} onClick={onClose}>{t('libraryPage.cancel')}</button>
        <button type="button" className={`${page.button} ${page.full}`} disabled={!current} data-library-brand-song="" onClick={() => take(current)}>{t('libraryPage.brandMusicUse')}</button>
      </div>
    </Window>
  );
}

function SongLine({ song, chosen, onPress, onTake }: { song: Song; chosen: boolean; onPress: () => void; onTake: () => void }) {
  const lang = useLanguage();
  const playing = usePlaying(song.key);
  const plays = playing === 'playing' || playing === 'loading';
  const [ref, near] = useNearViewport<HTMLButtonElement>(300);
  const ms = song.kind === 'item' ? song.item.durationMs : song.file.durationMs;
  return (
    <button ref={ref} type="button" className={tiles.row} style={{ flex: 'none', textAlign: 'start' }} data-picked={chosen || undefined} data-plays={plays ? playing : undefined} aria-pressed={chosen} onClick={onPress} onDoubleClick={onTake}>
      <span className={tiles.cover} data-drawn={song.kind === 'item' ? '' : undefined}>
        {song.kind === 'item' ? <Cover item={song.item} near={near} /> : null}
        {plays ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}
      </span>
      <span className={tiles.words}><b>{song.kind === 'file' ? bareName(song.name) : song.name}</b>{song.kind === 'item' ? <small>{listed(feelOf(song.item, lang).slice(0, 3), lang)}</small> : null}</span>
      <small className={tiles.when} style={{ opacity: 1 }}>{ms ? clock(ms) : ''}</small>
    </button>
  );
}
