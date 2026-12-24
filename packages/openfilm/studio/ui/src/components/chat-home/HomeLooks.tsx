/** How Chat's home looks (lib/home-page `look`), on its card (HomeCard): what stands behind it, how its icons stand, and what else is on it. */
import * as React from 'react';
import { Ban, Check, ImagePlus, Loader2, Pipette } from 'lucide-react';
import { useT } from '@/i18n';
import { BLUR, COLOURS, ICON, LAYOUTS, LIGHTS, PICTURES, TOPS, isColour, type HomeLook, type Layout, type Wall } from '@/lib/home-page';
import { keepPhoto, type HomePhoto } from '@/lib/home-photo';
import type { Season } from '@/lib/season';
import { ColorPicker } from '../ColorPicker';
import { Popover } from '../Popover';
import { SettingsSwitch } from '../settings/ui';
import { useThemeMode, type ThemeMode } from '../settings/theme';
import { useFileDialog } from './HeldFiles';
import { WALL_URLS } from './HomeWall';
import styles from './Home.module.css';

const THEMES: readonly ThemeMode[] = ['light', 'dark', 'system'];
/* a page small, with its icons standing each way */
const grid = (across: number, down: number, side: number, gap: number, top: number) => Array.from({ length: across * down }, (_, i) => <rect key={i} x={48 - (across * side + (across - 1) * gap) / 2 + (i % across) * (side + gap)} y={top + Math.floor(i / across) * (side + gap)} width={side} height={side} rx={side * 0.32} />);
const DRAWN: Readonly<Record<Layout, React.ReactNode>> = {
  icons: grid(5, 2, 9, 5, 26),
  close: grid(8, 3, 5.4, 3, 25.5),
  cards: [0, 1, 2, 3].map((i) => <rect key={i} x={18 + (i % 2) * 31.5} y={26 + Math.floor(i / 2) * 12.5} width="28.5" height="9.5" rx="3" />),
};

/** One of a few, all in view, at the end of the line that says what it is. */
function Among<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (value: T) => void }) {
  return (
    <div className={styles.few}>
      <span>{label}</span>
      <div role="radiogroup" aria-label={label}>{options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => onPick(id)}>{name}</button>)}</div>
    </div>
  );
}
function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <div><span>{label}</span><SettingsSwitch checked={checked} label={label} onChange={onChange} /></div>;
}
function Slide({ label, value, min, max, step, onSlide }: { label: string; value: number; min: number; max: number; step: number; onSlide: (value: number) => void }) {
  return (
    <label className={styles.slide}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} style={{ '--at': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(event) => onSlide(Number(event.target.value))} />
    </label>
  );
}

export function HomeLooks({ look, wall, photo, season, onLook, onReset }: {
  look: HomeLook;
  /** what stands behind it now: as picked, else what stands in for that */
  wall: Wall; photo: HomePhoto | null | undefined; season: Season | null;
  onLook: (part: Partial<HomeLook>) => void;
  /** undefined: everything is as it came */
  onReset: (() => void) | undefined;
}) {
  const t = useT();
  const [theme, setTheme] = useThemeMode();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [mixing, setMixing] = React.useState(false);
  const files = useFileDialog(([picked]) => {
    if (!picked) return;
    setBusy(true);
    setFailed(false);
    void keepPhoto(picked).then(() => onLook({ wall: 'own' }), () => setFailed(true)).finally(() => setBusy(false));
  });
  const pick = (next: Wall) => {
    if (next === 'own' && (!photo || wall === 'own')) { files.open({ accept: 'image/*', many: false }); return; }
    onLook({ wall: next });
  };
  const tile = (id: Wall, name: string, face: React.ReactNode) => (
    <button key={id} type="button" role="radio" aria-checked={wall === id} aria-label={name} title={name} onClick={() => pick(id)} data-wall={id}>{face}{wall === id ? <i><Check size={11} strokeWidth={3.2} aria-hidden /></i> : null}</button>
  );
  /* the home behind the card takes the color as it is dragged */
  const mix = (colour: string) => { if (isColour(colour)) onLook({ colour }); };
  const pictured = wall === 'own' || PICTURES.some((id) => id === wall);
  return (
    <div className={styles.looks}>
      <h3>{t('homePage.wall')}</h3>
      <div role="radiogroup" aria-label={t('homePage.wall')} className={styles.walls}>
        {season ? tile('season', t('homePage.wall_season'), <em>{new Date().getMonth() === 11 ? new Date().getFullYear() + 1 : new Date().getFullYear()}</em>) : null}
        {LIGHTS.map((id) => tile(id, t(`homePage.wall_${id}`), <span className={styles.light} data-light={id} />))}
        {PICTURES.map((id) => tile(id, t(`homePage.wall_${id}`), <img src={WALL_URLS[id]} alt="" draggable={false} />))}
        {tile('own', t(photo ? 'homePage.wall_own' : 'homePage.wall_pick'), busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : photo ? <img src={photo.url} alt="" draggable={false} /> : <ImagePlus size={19} strokeWidth={1.6} aria-hidden />)}
        {tile('colour', t('homePage.colour'), <b style={{ background: look.colour }} />)}
        {tile('none', t('homePage.wall_none'), <Ban size={18} strokeWidth={1.6} aria-hidden />)}
      </div>
      {failed ? <p role="alert">{t('homePage.photoFailed')}</p> : null}
      {wall === 'colour' ? (
        <div role="radiogroup" aria-label={t('homePage.colour')} className={styles.colours}>
          {COLOURS.map((colour) => <button key={colour} type="button" role="radio" aria-checked={look.colour === colour} aria-label={colour} style={{ background: colour }} onClick={() => onLook({ colour })} />)}
          <Popover open={mixing} onOpenChange={setMixing} placement="auto" align="end" clampToViewport trigger={(
            <button type="button" aria-label={t('homePage.colourOwn')} title={t('homePage.colourOwn')} aria-haspopup="dialog" aria-expanded={mixing} data-on={!COLOURS.some((colour) => colour === look.colour) || undefined}><Pipette size={13} strokeWidth={2} aria-hidden /></button>
          )}>
            <ColorPicker label={t('homePage.colourOwn')} value={look.colour} opaque onPreview={mix} onCommit={mix} onClose={() => setMixing(false)} />
          </Popover>
        </div>
      ) : null}
      {pictured ? <Slide label={t('homePage.blur')} value={look.blur} {...BLUR} onSlide={(blur) => onLook({ blur })} /> : null}

      <h3>{t('homePage.icons')}</h3>
      <div role="radiogroup" aria-label={t('homePage.layout')} className={styles.layouts}>
        {LAYOUTS.map((id) => <button key={id} type="button" role="radio" aria-checked={look.layout === id} onClick={() => onLook({ layout: id })} data-layout={id}><svg viewBox="0 0 96 58" aria-hidden><rect x="18" y="11" width="60" height="8.6" rx="4.3" />{DRAWN[id]}</svg>{t(`homePage.layout_${id}`)}</button>)}
      </div>
      {look.layout === 'cards' ? null : (
        <>
          <Slide label={t('homePage.size')} value={look.icon} {...ICON} onSlide={(icon) => onLook({ icon })} />
          <Switch label={t('homePage.names')} checked={look.names} onChange={(names) => onLook({ names })} />
        </>
      )}

      <h3>{t('homePage.page')}</h3>
      <Among label={t('homePage.top')} value={look.top} options={TOPS.map((id) => [id, t(`homePage.top_${id}`)] as const)} onPick={(top) => onLook({ top })} />
      <Among label={t('homePage.theme')} value={theme} options={THEMES.map((id) => [id, t(`homePage.theme_${id}`)] as const)} onPick={setTheme} />
      <Switch label={t('homePage.shelf')} checked={look.shelf} onChange={(shelf) => onLook({ shelf })} />
      {onReset ? <button type="button" className={styles.reset} onClick={onReset} data-home-reset="">{t('homePage.reset')}</button> : null}
      {files.input}
    </div>
  );
}
