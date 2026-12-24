/**
 * What each thing of a brand can be, in a small window over its page: the ways its opening, ending, corner mark, name
 * strap and captions are drawn, each seen as it is; its logo; its colors. What is chosen is kept at once, and the board
 * behind shows it.
 */
import * as React from 'react';
import { ImagePlus, Plus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { brandActions, brandsNow, markUrl, type Brand, type BrandPart, type Ink } from '@/lib/library-brands';
import { sayError } from '@/lib/library-undo';
import { studioHost } from '@/lib/host';
import { BRAND_WAYS, brandInks, INKS_MOST, trimOf, wayOf } from '../../../../../src/brand-pages.mjs';
import { useFileDialog } from '../chat-home/HeldFiles';
import { ColorSwatch } from '../ColorPicker';
import { changeBrand, giveBrand } from './brand-acts';
import { PICTURES } from './BrandNew';
import css from './brands.module.css';
import { BrandFilm, BrandStage } from './BrandStage';
import { KeptText } from './KeptText';
import page from './page.module.css';
import roles from './roles.module.css';
import { fillIn } from './words';
import { Window } from './Window';

const pathOf = (file: File) => studioHost?.folders?.pathOf(file) ?? '';
/** The parts that can be a video of one's own instead of drawn. */
const FILMS = ['opening', 'ending'] as const;
/** Over every window: the picker of a color opened in one. */
const ABOVE = 10400;

/** The logo as it is seen on what it goes well on, whatever room there is around it in its file. */
export function Mark({ brand, high = 70 }: { brand: Brand; high?: number }) {
  const trim = trimOf(brand.mark);
  const ratio = brand.mark?.ratio ?? 1;
  return <img src={markUrl(brand)} alt="" draggable={false} style={{ height: `${Math.min(high, (high * 1.52) / ratio)}%`, ...(trim ? { objectViewBox: trim } : {}) } as React.CSSProperties} />;
}

const Foot = ({ children, onClose }: { children?: React.ReactNode; onClose: () => void }) => {
  const t = useT();
  return <div className={roles.foot}>{children ?? <span />}<button type="button" className={`${page.button} ${page.full}`} data-library-brand-done="" onClick={onClose}>{t('libraryPage.brandDone')}</button></div>;
};

/* ── a part that is drawn ── */

export function PartWindow({ brand, part, on, onClose }: { brand: Brand; part: BrandPart; on: string; onClose: () => void }) {
  const t = useT();
  const own = FILMS.find((one) => one === part);
  const film = own && brand.films?.[own];
  /* one's own film chosen away from here is a press away until the window is closed */
  const [had, setHad] = React.useState(film);
  React.useEffect(() => { if (film) setHad(film); }, [film]);
  const way = wayOf(brand, part);
  const ways = BRAND_WAYS[part];
  const picker = useFileDialog(([file]) => { if (file && own) void takeFilm(file); });
  const takeFilm = async (file: File) => {
    if (!await plays(file)) { sayError(t('libraryPage.brandFilmUnread')); return; }
    await giveBrand(brand, own!, pathOf(file));
  };
  const keepLine = React.useCallback((line: string) => void changeBrand(brandsNow().list.find((one) => one.id === brand.id) ?? brand, { line }), [brand]);
  const choose = (next: string) => void changeBrand(brand, { ways: { [part]: next }, ...(film ? { films: { [own!]: null } } : {}) });
  const name = t(`libraryPage.brand_${part}`);
  return (
    <Window label={name} width={640} onClose={onClose} data-library-brand-part={part}>
      <h2>{name}</h2>
      <div className={css.large}>{film ? <BrandFilm brand={brand} file={film} plays /> : <BrandStage brand={brand} part={part} on={on} plays near={part === 'captions'} />}</div>
      <div className={css.ways} role="radiogroup" aria-label={name} data-many={ways.length + (own ? 1 : 0)}>
        {ways.map((one) => <button key={one} type="button" role="radio" aria-checked={!film && one === way} data-brand-way={one} onClick={() => choose(one)}><span><BrandStage brand={brand} part={part} way={one} on={on} near="small" /></span><span>{t(`libraryPage.way_${part}_${one}`)}</span></button>)}
        {own ? <button type="button" role="radio" aria-checked={Boolean(film)} data-library-brand-film="" title={film ? t('libraryPage.brandOwnFilmOther') : undefined}
          onClick={() => { if (!film && had) void changeBrand(brand, { films: { [own]: had } }); else picker.open({ accept: 'video/*,.mov,.mp4,.m4v,.webm', many: false }); }}>
          <span className={film || had ? undefined : css.own}>{film || had ? <BrandFilm brand={brand} file={(film ?? had)!} plays={false} /> : <Plus size={18} strokeWidth={1.7} />}</span><span>{t(film ? 'libraryPage.brandOwnFilmOther' : had ? 'libraryPage.brandOwnFilmIs' : 'libraryPage.brandOwnFilm')}</span>
        </button> : null}
      </div>
      {part === 'ending' && !film ? <div className={css.line}><KeptText label={t('libraryPage.brandLine')} value={brand.line ?? ''} placeholder={t('libraryPage.brandLineHint')} most={200} onKeep={keepLine} data={{ 'data-library-brand-line': '' }} /></div> : null}
      <Foot onClose={onClose} />
      {picker.input}
    </Window>
  );
}
/** Whether a page plays this video at all: some cameras' files it does not. */
function plays(file: File): Promise<boolean> {
  return new Promise((done) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    const end = (can: boolean) => { clearTimeout(late); video.removeAttribute('src'); URL.revokeObjectURL(url); done(can); };
    const late = setTimeout(() => end(false), 8000);
    video.muted = true;
    video.preload = 'auto';
    video.onloadeddata = () => end(video.videoWidth > 0);
    video.onerror = () => end(false);
    video.src = url;
  });
}

/* ── its logo ── */

export function MarkWindow({ brand, onClose }: { brand: Brand; onClose: () => void }) {
  const t = useT();
  const picker = useFileDialog(([file]) => { if (file) void giveBrand(brand, 'mark', pathOf(file)); });
  return (
    <Window label={t('libraryPage.brandMark')} width={520} onClose={onClose} data-library-brand-mark="">
      <h2>{t('libraryPage.brandMark')}</h2>
      <div className={css.large} data-logo="" style={{ background: brandInks(brand).seat }}><Mark brand={brand} high={64} /></div>
      <p style={{ margin: 0 }}>{t('libraryPage.brandMarkNote')}</p>
      <Foot onClose={onClose}>
        <button type="button" className={`${page.button} ${page.soft}`} data-library-brand-another="" onClick={() => picker.open({ accept: PICTURES, many: false })}><ImagePlus size={15} strokeWidth={1.8} />{t('libraryPage.brandMarkOther')}</button>
        <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => { onClose(); void changeBrand(brand, { mark: null }, t('libraryPage.brandMarkGone')); }}>{t('libraryPage.brandMarkOut')}</button>
        <span />
      </Foot>
      {picker.input}
    </Window>
  );
}

/* ── its colors ── */

/** The next one offered: apart from those there are, neither shrill nor grey. */
const OFFERED = ['#1f3b2d', '#f3e9d8', '#c8643b', '#2b59c3', '#e8b53a', '#8a4fbe', '#3fa7a0', '#141416'];
export function InksWindow({ brand, onClose }: { brand: Brand; onClose: () => void }) {
  const t = useT();
  const { inks } = brand;
  const [gone, setGone] = React.useState<{ name: string; back: readonly Ink[] } | null>(null);
  const put = (next: readonly Ink[]) => changeBrand(brand, { inks: next });
  const set = (i: number, ink: Ink) => { setGone(null); if (ink.hex !== inks[i]?.hex && inks.some((one) => one.hex === ink.hex)) return; void put(inks.map((one, at) => (at === i ? ink : one))); };
  const take = async () => {
    const found = await brandActions.fromMark(brand);
    if (!found.length) { sayError(t('libraryPage.failed')); return; }
    /* a color that has a name keeps it */
    void put(found.map((hex) => inks.find((one) => one.hex === hex) ?? { hex }));
    setGone({ name: '', back: inks });
  };
  return (
    <Window label={t('libraryPage.brandInks')} width={480} onClose={onClose} data-library-brand-inks="">
      <h2>{t('libraryPage.brandInks')}</h2>
      <p>{t('libraryPage.brandInksNote')}</p>
      {inks.length ? <div className={css.rows}>{inks.map((ink, i) => (
        <InkRow key={ink.hex} ink={ink} main={!i} onChange={(next) => set(i, next)}
          onMain={() => { setGone(null); void put([ink, ...inks.filter((one) => one !== ink)]); }}
          onOut={() => { setGone({ name: ink.name || ink.hex.toUpperCase(), back: inks }); void put(inks.filter((one) => one !== ink)); }} />
      ))}</div> : null}
      <Foot onClose={onClose}>
        {gone ? <span role="status">{gone.name ? fillIn(t('libraryPage.brandInkGone'), { name: gone.name }) : null} <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} data-library-brand-undo="" onClick={() => { void put(gone.back); setGone(null); }}>{t('libraryPage.undo')}</button></span> : <>
          {inks.length < INKS_MOST ? <button type="button" className={`${page.button} ${page.soft}`} data-library-brand-ink-add="" onClick={() => { const next = OFFERED.find((hex) => !inks.some((one) => one.hex === hex)); if (next) void put([...inks, { hex: next }]); }}><Plus size={15} strokeWidth={1.8} />{t('libraryPage.brandInkAdd')}</button> : null}
          {brand.mark ? <button type="button" className={`${page.button} ${page.quietButton}`} data-library-brand-inks-mark="" onClick={() => void take()}>{t('libraryPage.brandInksFromMark')}</button> : null}
          <span />
        </>}
      </Foot>
    </Window>
  );
}

function InkRow({ ink, main, onChange, onMain, onOut }: { ink: Ink; main: boolean; onChange: (ink: Ink) => void; onMain: () => void; onOut: () => void }) {
  const t = useT();
  const { hex, name = '' } = ink;
  const [called, setCalled] = React.useState(name);
  const [typed, setTyped] = React.useState(hex.toUpperCase());
  React.useEffect(() => setCalled(name), [name]);
  const words = name || hex.toUpperCase();
  const keepName = () => { const next = called.trim(); if (next !== name) onChange({ hex, ...(next ? { name: next } : {}) }); };
  const keepHex = () => {
    const [, digits] = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(typed.trim()) ?? [];
    const next = digits && `#${digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits}`.toLowerCase();
    if (next && next !== hex) onChange({ ...ink, hex: next }); else setTyped(hex.toUpperCase());
  };
  const done = (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } };
  return (
    <div className={css.ink} data-ink={hex}>
      <ColorSwatch label={words} value={hex} layer={ABOVE} className={css.swatch!} onCommit={(next) => onChange({ ...ink, hex: next.slice(0, 7).toLowerCase() })} />
      <input value={called} maxLength={24} placeholder={t('libraryPage.brandInkName')} aria-label={t('libraryPage.brandInkName')} onChange={(event) => setCalled(event.target.value)} onBlur={keepName} onKeyDown={done} />
      <input value={typed} data-hex="" maxLength={7} spellCheck={false} aria-label={words} onChange={(event) => setTyped(event.target.value)} onBlur={keepHex} onKeyDown={done} />
      {main ? <small>{t('libraryPage.brandInkMain')}</small> : <button type="button" className={css.first} title={t('libraryPage.brandInkFirst')} onClick={onMain}>{t('libraryPage.brandInkFirst')}</button>}
      <button type="button" className={page.icon} aria-label={t('libraryPage.brandInkOut')} title={t('libraryPage.brandInkOut')} onClick={onOut}><X size={15} strokeWidth={1.8} /></button>
    </div>
  );
}
