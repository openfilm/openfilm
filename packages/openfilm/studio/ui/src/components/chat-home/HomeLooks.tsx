/**
 * How Chat's home looks (lib/home-page `look`), on its card (HomeCard), a part at a time: whole looks to begin from and
 * those one kept, what stands behind it, its icons, how the page is laid out, and what is written over the place to
 * write. A picture is picked by the picture, a whole look by the page as it comes out in it (MiniHome); what goes from
 * less to more is a slider, and what belongs together stands in one box, a line each. Whatever is changed is seen on the
 * page behind the card at once.
 */
import * as React from 'react';
import { Ban, Loader2, Pipette, Plus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { COLOURS, COVERS, FONTS, FROST, GAP, GLASSES, ICON, INKS, LAYOUTS, LIGHT, LIGHTS, MOST, MOST_KEPT, PICTURES, PLACE, ROUND, SHAPES, STYLES, TITLE, TOPS, WIDE, frostOf, isColour, isPicture, sameLook, styled, type HomeLook, type KeptLook, type Layout, type Wall } from '@/lib/home-page';
import { MOST_PHOTOS, dropPhoto, keepPhoto, type HomePhoto } from '@/lib/home-photo';
import { ColorPicker } from '../ColorPicker';
import { Popover } from '../Popover';
import { SettingsSwitch } from '../settings/ui';
import { useThemeMode, type ThemeMode } from '../settings/theme';
import { useFileDialog } from './HeldFiles';
import { paintOf, smallUrl } from './HomeWall';
import { MiniHome } from './MiniHome';
import type { Thing } from './things';
import styles from './Looks.module.css';
import home from './Home.module.css';

const PARTS = ['whole', 'wall', 'icons', 'page', 'words'] as const;
type Part = (typeof PARTS)[number];
/* the card comes back on the part one was at */
let at: Part = 'whole';

const THEMES: readonly ThemeMode[] = ['light', 'dark', 'system'];
/* how wide a small page is drawn (Looks.module.css: two of them across the card) */
const SMALL = 158;
/* a page small, with its icons standing each way */
const grid = (across: number, down: number, side: number, gap: number, top: number) => Array.from({ length: across * down }, (_, i) => <rect key={i} x={48 - (across * side + (across - 1) * gap) / 2 + (i % across) * (side + gap)} y={top + Math.floor(i / across) * (side + gap)} width={side} height={side} rx={side * 0.32} />);
const DRAWN: Readonly<Record<Layout, React.ReactNode>> = {
  icons: grid(5, 2, 9, 5, 26),
  close: grid(8, 3, 5.4, 3, 25.5),
  cards: [0, 1, 2, 3].map((i) => <rect key={i} x={18 + (i % 2) * 31.5} y={26 + Math.floor(i / 2) * 12.5} width="28.5" height="9.5" rx="3" />),
};

/** One of a few, all in view, at the end of its line; `alone`: under it, where they need the whole of it. */
function Among<T extends string>({ label, value, options, alone, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; alone?: boolean; onPick: (value: T) => void }) {
  return (
    <div className={styles.few} data-alone={alone || undefined}>
      <span>{label}</span>
      <div role="radiogroup" aria-label={label}>{options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => onPick(id)}>{name}</button>)}</div>
    </div>
  );
}
function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <div className={styles.switch}><span>{label}</span><SettingsSwitch checked={checked} label={label} onChange={onChange} /></div>;
}
function Slide({ label, value, said, min, max, step, onSlide }: { label: string; value: number; /** what it is now, at the end of the line */ said: string; min: number; max: number; step: number; onSlide: (value: number) => void }) {
  return (
    <label className={styles.slide}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={said} style={{ '--at': `${((value - min) / (max - min)) * 100}%`, '--from': min < 0 ? `${(-min / (max - min)) * 100}%` : '0%' } as React.CSSProperties} data-both={min < 0 || undefined} onChange={(event) => onSlide(Number(event.target.value))} />
      <output>{said}</output>
    </label>
  );
}
/** One of a few, each drawn. */
function Drawn<T extends string>({ label, value, options, draw, onPick, name }: { label: string; value: T; options: readonly T[]; draw: (id: T) => React.ReactNode; name: (id: T) => string; onPick: (value: T) => void }) {
  return (
    <>
      <h3>{label}</h3>
      <div role="radiogroup" aria-label={label} className={styles.drawn}>{options.map((id) => <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => onPick(id)} data-drawn={id}><i aria-hidden>{draw(id)}</i>{name(id)}</button>)}</div>
    </>
  );
}

/** A colour: one of ours, or one mixed beside the card. */
function Colours({ label, value, onPick }: { label: string; value: string; onPick: (colour: string) => void }) {
  const t = useT();
  const [mixing, setMixing] = React.useState(false);
  /* the home behind the card takes the color as it is dragged */
  const mix = (colour: string) => { if (isColour(colour)) onPick(colour); };
  return (
    <div role="radiogroup" aria-label={label} className={styles.colours}>
      {COLOURS.map((colour) => <button key={colour} type="button" role="radio" aria-checked={value === colour} aria-label={colour} style={{ background: colour }} onClick={() => onPick(colour)} />)}
      <Popover open={mixing} onOpenChange={setMixing} placement="auto" align="end" clampToViewport trigger={(
        <button type="button" aria-label={t('homePage.colourOwn')} title={t('homePage.colourOwn')} aria-haspopup="dialog" aria-expanded={mixing} data-on={!COLOURS.some((colour) => colour === value) || undefined}><Pipette size={13} strokeWidth={2} aria-hidden /></button>
      )}>
        <ColorPicker label={t('homePage.colourOwn')} value={value} opaque onPreview={mix} onCommit={mix} onClose={() => setMixing(false)} />
      </Popover>
    </div>
  );
}

export function HomeLooks({ look, wall, photos, photo, year, dark, things, kept, onLook, onKeep, onDrop, onReset }: {
  look: HomeLook;
  /** what stands behind it now: as picked, else what stands in for that */
  wall: Wall;
  /** the person's own pictures, and the one of them there is today */
  photos: readonly HomePhoto[]; photo: HomePhoto | null | undefined;
  /** the year being seen in, while the season has a scene of its own */
  year: number | null; dark: boolean;
  /** what stands on the page, for the small ones */
  things: readonly Thing[];
  /** looks of one's own */
  kept: readonly KeptLook[];
  onLook: (part: Partial<HomeLook>) => void;
  onKeep: () => void; onDrop: (look: KeptLook) => void;
  /** undefined: everything is as it came */
  onReset: (() => void) | undefined;
}) {
  const t = useT();
  const [part, setPart] = React.useState(at);
  at = part;
  const [theme, setTheme] = useThemeMode();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const body = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [part]);
  const files = useFileDialog((picked) => {
    if (!picked.length) return;
    setBusy(true);
    setFailed(false);
    void (async () => {
      let last = '';
      try { for (const one of picked.slice(0, MOST_PHOTOS - photos.length)) last = await keepPhoto(one); } catch { setFailed(true); }
      if (last) onLook({ wall: 'own', photo: last });
      setBusy(false);
    })();
  });
  const addPhoto = () => files.open({ accept: 'image/*', many: true });
  const named = (id: string) => t(`homePage.${id}`);
  const tile = (id: Wall, name: string, face: React.ReactNode) => <button key={id} type="button" role="radio" aria-checked={wall === id} aria-label={name} title={name} onClick={() => onLook({ wall: id })} data-wall={id}>{face}</button>;
  const most = MOST[look.layout], frost = frostOf({ ...look, wall });
  const whole = (id: string, name: string, one: HomeLook, gone?: () => void) => {
    const on = sameLook(one, look, Boolean(gone));
    return (
      <span key={id} className={styles.whole}>
        <button type="button" role="radio" aria-checked={on} aria-label={name} onClick={() => onLook(one)} data-style={id}><MiniHome look={one} photo={photo} season={year} dark={dark} things={things} width={SMALL} /><b>{name}</b></button>
        {gone ? <button type="button" className={styles.gone} aria-label={t('homePage.dropLook').replace('{name}', name)} title={named('forget')} onClick={gone} data-look-drop=""><X size={12} strokeWidth={2.6} aria-hidden /></button> : null}
      </span>
    );
  };
  return (
    <>
      <div role="tablist" aria-label={t('homePage.edit')} className={styles.parts}>
        {PARTS.map((id) => <button key={id} type="button" role="tab" aria-selected={part === id} onClick={() => setPart(id)} data-part={id}>{named(`part_${id}`)}</button>)}
      </div>
      <div ref={body} key={part} className={styles.looks} role="tabpanel" aria-label={named(`part_${part}`)} data-part-shown={part}>
        {part === 'whole' ? (
          <>
            <div role="radiogroup" aria-label={named('part_whole')} className={styles.wholes}>{STYLES.map(({ id, look: one }) => whole(id, named(isPicture(id as Wall) ? `wall_${id}` : `style_${id}`), styled(one, look)))}</div>
            <h3>{named('ownLooks')}</h3>
            <div role="radiogroup" aria-label={named('ownLooks')} className={styles.wholes}>
              {kept.map((one, i) => whole(one.id, t('homePage.ownLook').replace('{n}', String(i + 1)), one.look, () => onDrop(one)))}
              {kept.length < MOST_KEPT ? <button type="button" className={styles.keep} disabled={kept.some((one) => sameLook(one.look, look, true))} onClick={onKeep} data-look-keep=""><span><Plus size={20} strokeWidth={1.7} aria-hidden /></span>{named('keepLook')}</button> : null}
            </div>
            {onReset ? <button type="button" className={styles.reset} onClick={onReset} data-home-reset="">{named('reset')}</button> : null}
          </>
        ) : part === 'wall' ? (
          <>
            <h3>{named('scenery')}</h3>
            <div role="radiogroup" aria-label={named('scenery')} className={styles.walls}>
              {year ? tile('season', named('wall_season'), <em>{year}</em>) : null}
              {PICTURES.map((id) => tile(id, named(`wall_${id}`), <img src={smallUrl(id)} alt="" loading="lazy" draggable={false} />))}
            </div>
            <h3>{named('mine')}</h3>
            <div role="radiogroup" aria-label={named('mine')} className={styles.walls} data-photos="">
              {photos.map((one) => (
                <span key={one.id}>
                  <button type="button" role="radio" aria-checked={wall === 'own' && one.id === photo?.id} aria-label={named('wall_own')} onClick={() => onLook({ wall: 'own', photo: one.id, daily: false })} data-photo={one.id}><img src={one.url} alt="" draggable={false} /></button>
                  <button type="button" className={styles.gone} aria-label={named('dropPhoto')} title={named('dropPhoto')} onClick={() => void dropPhoto(one.id)} data-photo-drop=""><X size={11} strokeWidth={2.8} aria-hidden /></button>
                </span>
              ))}
              {photos.length < MOST_PHOTOS ? <button type="button" aria-label={named('wall_pick')} title={named('wall_pick')} onClick={addPhoto} data-photo-add="">{busy ? <Loader2 size={17} className="animate-spin" aria-hidden /> : <Plus size={19} strokeWidth={1.7} aria-hidden />}</button> : null}
            </div>
            {failed ? <p role="alert">{named('photoFailed')}</p> : null}
            <h3>{named('plainly')}</h3>
            <div role="radiogroup" aria-label={named('plainly')} className={styles.walls} data-plainly="">
              {LIGHTS.map((id) => tile(id, named(`wall_${id}`), <span className={home.light} data-light={id} />))}
              {tile('colour', named('colour'), <b style={{ background: look.colour }} />)}
              {tile('mix', named('wall_mix'), <b style={{ background: paintOf({ ...look, wall: 'mix' }) }} />)}
              {tile('none', named('wall_none'), <Ban size={17} strokeWidth={1.6} aria-hidden />)}
            </div>
            {wall === 'colour' || wall === 'mix' ? <Colours label={named('colour')} value={look.colour} onPick={(colour) => onLook({ colour })} /> : null}
            {wall === 'mix' ? <Colours label={named('second')} value={look.second} onPick={(second) => onLook({ second })} /> : null}
            <h3>{named('feel')}</h3>
            <div className={styles.box}>
              {wall === 'none' ? null : (
                <>
                  <Slide label={named('frost')} value={frost} said={frost ? `${frost}%` : named('off')} {...FROST} onSlide={(to) => onLook({ frost: to })} />
                  <Slide label={named('light')} value={look.light} said={look.light > 0 ? `+${look.light}` : String(look.light)} {...LIGHT} onSlide={(light) => onLook({ light })} />
                  <Switch label={named('under')} checked={look.under} onChange={(under) => onLook({ under })} />
                </>
              )}
              {wall === 'own' && photos.length > 1 ? <Switch label={named('daily')} checked={look.daily} onChange={(daily) => onLook({ daily })} /> : null}
              <Among label={named('glass')} value={look.glass} options={GLASSES.map((id) => [id, named(`glass_${id}`)] as const)} onPick={(glass) => onLook({ glass })} />
              <Among label={named('theme')} value={theme} options={THEMES.map((id) => [id, named(`theme_${id}`)] as const)} onPick={setTheme} />
            </div>
          </>
        ) : part === 'icons' ? (
          <>
            <Drawn label={named('layout')} value={look.layout} options={LAYOUTS} name={(id) => named(`layout_${id}`)} draw={(id) => <svg viewBox="0 0 96 58"><rect x="18" y="11" width="60" height="8.6" rx="4.3" />{DRAWN[id]}</svg>} onPick={(layout) => onLook({ layout, most: 0 })} />
            <Drawn label={named('shape')} value={look.shape} options={SHAPES} name={(id) => named(`shape_${id}`)} draw={(id) => <s data-of={id} />} onPick={(shape) => onLook({ shape })} />
            <h3>{named('sizes')}</h3>
            <div className={styles.box}>
              <Slide label={named('size')} value={look.icon} said={`${look.icon}`} {...ICON} onSlide={(icon) => onLook({ icon })} />
              <Slide label={named('most')} value={look.most || most.is} said={t('homePage.perRow').replace('{n}', String(look.most || most.is))} min={most.min} max={most.max} step={most.step} onSlide={(n) => onLook({ most: n === most.is ? 0 : n })} />
              <Slide label={named('gap')} value={look.gap} said={look.gap > 0 ? `+${look.gap}` : String(look.gap)} {...GAP} onSlide={(gap) => onLook({ gap })} />
              {look.layout === 'cards' ? null : <Switch label={named('names')} checked={look.names} onChange={(names) => onLook({ names })} />}
            </div>
          </>
        ) : part === 'page' ? (
          <>
            <h3>{named('field')}</h3>
            <div className={styles.box}>
              <Slide label={named('wide')} value={look.wide} said={`${look.wide}%`} {...WIDE} onSlide={(wide) => onLook({ wide })} />
              <Slide label={named('round')} value={look.round} said={`${look.round}`} {...ROUND} onSlide={(round) => onLook({ round })} />
              <Slide label={named('place')} value={look.place} said={look.place ? named(look.place < 0 ? 'higher' : 'lower').replace('{n}', String(Math.abs(look.place))) : named('middle')} {...PLACE} onSlide={(place) => onLook({ place })} />
            </div>
            <h3>{named('row_projects')}</h3>
            <div className={styles.box}>
              <Switch label={named('shelf')} checked={look.shelf} onChange={(shelf) => onLook({ shelf })} />
              {look.shelf ? <Slide label={named('covers')} value={look.covers} said={t('homePage.perRow').replace('{n}', String(look.covers))} {...COVERS} onSlide={(covers) => onLook({ covers })} /> : null}
            </div>
          </>
        ) : (
          <>
            <h3>{named('top')}</h3>
            <div className={styles.box}>
              <Among label={named('top')} alone value={look.top} options={TOPS.map((id) => [id, named(`top_${id}`)] as const)} onPick={(top) => onLook({ top })} />
              {look.top === 'words' ? <input className={styles.said} value={look.words} maxLength={60} placeholder={named('ownWords')} aria-label={named('ownWords')} spellCheck={false} autoFocus={!look.words} onChange={(event) => onLook({ words: event.target.value })} data-own-words="" /> : null}
              {look.top === 'clock' ? <Among label={named('halves')} value={look.halves ? 'h12' : 'h24'} options={[['h24', named('halves_h24')], ['h12', named('halves_h12')]]} onPick={(as) => onLook({ halves: as === 'h12' })} /> : null}
            </div>
            {look.top === 'none' ? null : <Drawn label={named('font')} value={look.font} options={FONTS} name={(id) => named(`font_${id}`)} draw={(id) => <strong data-of={id}>{look.top === 'clock' ? '10:09' : named('fontSample')}</strong>} onPick={(font) => onLook({ font })} />}
            {look.top === 'none' && (wall === 'none' || wall === 'season') ? null : (
              <>
                <h3>{named('sizes')}</h3>
                <div className={styles.box}>
                  {look.top === 'none' ? null : <Slide label={named('size')} value={look.title} said={`${look.title}%`} {...TITLE} onSlide={(title) => onLook({ title })} />}
                  {wall === 'none' || wall === 'season' ? null : <Among label={named('ink')} value={look.ink} options={INKS.map((id) => [id, named(`ink_${id}`)] as const)} onPick={(ink) => onLook({ ink })} />}
                </div>
              </>
            )}
          </>
        )}
      </div>
      {files.input}
    </>
  );
}
