/**
 * What is on the card on which one's home gets its look (HomeStyle), a part at a time: what stands behind the page, the
 * place to write, the words over it, and what stands on the page. A picture is picked by the picture; what goes from less
 * to more is a slider, and what belongs together stands in one box, a line each. Pictures and films dropped or pasted on
 * it go behind the page. Whatever is changed is seen on the page behind the card at once.
 */
import * as React from 'react';
import { Clapperboard, ImagePlus, Loader2, Pipette, Plus, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import {
  COLOURS, COLUMNS, FONTS, FROST, GAP, GLASSES, GRAIN, HIGH, INKS, LETTER, LIGHT, LIGHTS, PARTS, PICTURES, PLACE, RICH, ROUND, SCENES, SNOW, TALL, TINTS, TITLE, TOPS, TURNS, WEIGHTS, WIDE,
  isBare, isColour, isLight, isPicture, type HomeLook, type HomePart, type Wall,
} from '@/lib/home-page';
import { LARGEST_FILM, MOST_PHOTOS, PICKED, dropPhoto, keepPhoto } from '@/lib/home-photo';
import { ColorPicker } from '../ColorPicker';
import { Popover } from '../Popover';
import { SettingsSwitch } from '../settings/ui';
import { useThemeMode, type ThemeMode } from '../settings/theme';
import { useFileDialog } from './HeldFiles';
import { paintOf, smallUrl } from './HomeWall';
import type { Dressed } from './use-look';
import styles from './Looks.module.css';
import home from './Home.module.css';

const TABS = ['wall', 'field', 'words', 'shows'] as const;
type Tab = (typeof TABS)[number];
/* the card comes back on the part one was at */
let at: Tab = 'wall';

const THEMES: readonly ThemeMode[] = ['light', 'dark', 'system'];
const isSeen = (file: File) => /^(?:image|video)\//.test(file.type) || /\.(?:heic|heif)$/i.test(file.name);

/** One of a few, all in view, at the end of its line; `alone`: under it, where they need the whole of it. */
function Among<T extends string>({ label, value, options, alone, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; alone?: boolean; onPick: (value: T) => void }) {
  return (
    <div className={styles.few} data-alone={alone || undefined}>
      <span>{label}</span>
      <div role="radiogroup" aria-label={label}>{options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === value} onClick={() => onPick(id)} data-pick={id}>{name}</button>)}</div>
    </div>
  );
}
function Switch({ label, checked, onChange, part }: { label: string; checked: boolean; onChange: (checked: boolean) => void; part?: HomePart }) {
  return <div className={styles.switch} data-home-part={part} data-on={checked || undefined}><span>{label}</span><SettingsSwitch checked={checked} label={label} onChange={onChange} /></div>;
}
function Slide({ label, value, said, min, max, step, name, onSlide }: { label: string; value: number; /** what it is now, at the end of the line */ said: string; min: number; max: number; step: number; name: keyof HomeLook; onSlide: (value: number) => void }) {
  return (
    <label className={styles.slide}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={said} style={{ '--at': `${((value - min) / (max - min)) * 100}%`, '--from': min < 0 ? `${(-min / (max - min)) * 100}%` : '0%' } as React.CSSProperties} data-both={min < 0 || undefined} data-slide={name} onChange={(event) => onSlide(Number(event.target.value))} />
      <output>{said}</output>
    </label>
  );
}

/** A colour: one of ours, or one mixed beside the card. `none`: how the first of them is drawn, which is no colour of one's own. */
function Colours({ label, value, options, none, onPick }: { label: string; value: string; options: readonly string[]; none?: string; onPick: (colour: string) => void }) {
  const t = useT();
  const [mixing, setMixing] = React.useState(false);
  /* the home behind the card takes the color as it is dragged */
  const mix = (colour: string) => { if (isColour(colour)) onPick(colour.toLowerCase()); };
  return (
    <div role="radiogroup" aria-label={label} className={styles.colours}>
      {options.map((colour) => <button key={colour || 'none'} type="button" role="radio" aria-checked={value === colour} aria-label={colour || none} title={colour ? undefined : none} style={colour ? { background: colour } : undefined} data-none={colour ? undefined : ''} onClick={() => onPick(colour)} />)}
      <Popover open={mixing} onOpenChange={setMixing} placement="auto" align="end" clampToViewport trigger={(
        <button type="button" aria-label={t('homePage.colourOwn')} title={t('homePage.colourOwn')} aria-haspopup="dialog" aria-expanded={mixing} data-on={!options.includes(value) || undefined} style={options.includes(value) ? undefined : { background: value }}><Pipette size={13} strokeWidth={2} aria-hidden /></button>
      )}>
        <ColorPicker label={t('homePage.colourOwn')} value={value || '#8fdcec'} opaque onPreview={mix} onCommit={mix} onClose={() => setMixing(false)} />
      </Popover>
    </div>
  );
}

export function HomeLooks({ dressed, there, season, onLook }: {
  dressed: Dressed; there: readonly HomePart[]; season: boolean;
  onLook: (part: Partial<HomeLook>) => void;
}) {
  const t = useT(), named = (id: string) => t(`homePage.${id}`);
  const { look, now, photo, frost } = dressed, photos = dressed.photos ?? [], wall = now.wall;
  const [tab, setTab] = React.useState(at);
  at = tab;
  const [theme, setTheme] = useThemeMode();
  const [busy, setBusy] = React.useState(false), [failed, setFailed] = React.useState<'photoFailed' | 'filmLarge' | 'photoSpace' | null>(null);
  const [over, setOver] = React.useState(false);
  const body = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [tab]);

  /* ── one's own pictures and films ── */
  const take = (picked: readonly File[]) => {
    const given = picked.filter(isSeen);
    if (!given.length || busy) return;
    const room = Math.max(0, MOST_PHOTOS - photos.length);
    setTab('wall'); setBusy(true); setFailed(given.length > room ? 'photoSpace' : null);
    void (async () => {
      let last = '';
      for (const one of given.slice(0, room)) {
        if (one.type.startsWith('video/') && one.size > LARGEST_FILM) { setFailed('filmLarge'); continue; }
        try { last = await keepPhoto(one, () => api.pictureOf(one)); } catch (error) {
          if (error instanceof DOMException && error.name === 'QuotaExceededError') { setFailed('photoSpace'); break; }
          setFailed('photoFailed');
        }
      }
      if (last) onLook({ wall: 'own', photo: last });
      setBusy(false);
    })();
  };
  const files = useFileDialog(take), add = () => files.open({ accept: PICKED, many: true });
  const holdsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');

  const tile = (id: Wall, name: string, face: React.ReactNode) => <button key={id} type="button" role="radio" aria-checked={wall === id} aria-label={name} title={name} onClick={() => onLook({ wall: id })} data-wall={id}>{face}</button>;
  const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
  const turns = isPicture(wall) || (wall === 'own' && photos.length > 1);

  const shown: Readonly<Record<Tab, () => React.ReactNode>> = {
    wall: () => (
      <>
        <div role="radiogroup" aria-label={named('tab_wall')} className={styles.walls} data-four="">
          {([
            ['default', 'wall_default', <span className={styles.comes} />],
            ['none', 'wall_none', <span className={styles.plain} />],
            ['colour', 'colour', <b style={{ background: look.colour }} />],
            ['mix', 'wall_mix', <b style={{ background: paintOf({ ...look, wall: 'mix' }) }} />],
          ] as const).map(([id, name, face]) => <label key={id}>{tile(id, named(name), face)}{named(name)}</label>)}
        </div>
        {wall === 'colour' || wall === 'mix' ? <Colours label={named('colour')} value={look.colour} options={COLOURS} onPick={(colour) => onLook({ colour })} /> : null}
        {wall === 'mix' ? <Colours label={named('second')} value={look.second} options={COLOURS} onPick={(second) => onLook({ second })} /> : null}
        <h3>{named('mine')}<span className="text-[var(--text-muted)] font-normal tabular-nums">{photos.length} / {MOST_PHOTOS}</span></h3>
        {photos.length || busy ? (
          <div role="radiogroup" aria-label={named('mine')} className={styles.walls} data-photos="">
            {photos.map((one) => (
              <span key={one.id}>
                <button type="button" role="radio" aria-checked={wall === 'own' && one.id === photo?.id} aria-label={named('wall_own')} onClick={() => onLook({ wall: 'own', photo: one.id, ...(look.turn === 'off' ? {} : { turn: 'off' as const }) })} data-photo={one.id}><img src={one.small} alt="" loading="lazy" draggable={false} />{one.film ? <Clapperboard size={13} strokeWidth={2} aria-hidden /> : null}</button>
                <button type="button" className={styles.gone} aria-label={named('dropPhoto')} title={named('dropPhoto')} onClick={() => { setFailed(null); void dropPhoto(one.id); }} data-photo-drop=""><X size={11} strokeWidth={2.8} aria-hidden /></button>
              </span>
            ))}
            {photos.length < MOST_PHOTOS ? <button type="button" aria-label={named('wall_pick')} title={named('wall_pick')} disabled={busy} onClick={add} data-photo-add="">{busy ? <Loader2 size={17} className="animate-spin" aria-hidden /> : <Plus size={19} strokeWidth={1.7} aria-hidden />}</button> : null}
          </div>
        ) : <button type="button" className={styles.bring} onClick={add} data-photo-add=""><ImagePlus size={19} strokeWidth={1.6} aria-hidden /><span><b>{named('wall_pick')}</b>{named('pickNote')}</span></button>}
        {failed ? <p role="alert">{named(failed)}</p> : null}
        <h3>{named('scenery')}</h3>
        <div role="radiogroup" aria-label={named('scenery')} className={styles.walls}>{PICTURES.map((id) => tile(id, named(`wall_${id}`), <img src={smallUrl(id)} alt="" loading="lazy" draggable={false} />))}</div>
        <h3>{named('plainly')}</h3>
        <div role="radiogroup" aria-label={named('plainly')} className={styles.walls} data-four="">{LIGHTS.map((id) => tile(id, named(`wall_${id}`), <span className={home.light} data-light={id} />))}</div>
        <h3>{named('feel')}</h3>
        <div className={styles.box}>
          {isBare(wall) ? null : (
            <>
              {isLight(wall) || wall === 'colour' || wall === 'mix' ? null : <Slide name="frost" label={named('frost')} value={frost} said={frost ? `${frost}%` : named('off')} {...FROST} onSlide={(to) => onLook({ frost: to })} />}
              <Slide name="light" label={named('light')} value={look.light} said={signed(look.light)} {...LIGHT} onSlide={(light) => onLook({ light })} />
              <Slide name="rich" label={named('rich')} value={look.rich} said={`${look.rich}%`} {...RICH} onSlide={(rich) => onLook({ rich })} />
              <Slide name="grain" label={named('grain')} value={look.grain} said={look.grain ? `${look.grain}%` : named('off')} {...GRAIN} onSlide={(grain) => onLook({ grain })} />
              {isPicture(wall) || wall === 'own' ? <Slide name="high" label={named('high')} value={look.high} said={`${look.high}%`} {...HIGH} onSlide={(high) => onLook({ high })} /> : null}
              {turns ? <Among label={named('turn')} value={look.turn} options={TURNS.map((id) => [id, named(`turn_${id}`)] as const)} onPick={(turn) => onLook({ turn })} /> : null}
              <Switch label={named('under')} checked={look.under} onChange={(under) => onLook({ under })} />
            </>
          )}
          <Among label={named('theme')} value={theme} options={THEMES.map((id) => [id, named(`theme_${id}`)] as const)} onPick={setTheme} />
        </div>
      </>
    ),
    field: () => (
      <>
        <h3>{named('glass')}</h3>
        <div role="radiogroup" aria-label={named('glass')} className={styles.drawn}>{GLASSES.map((id) => <button key={id} type="button" role="radio" aria-checked={dressed.glass === id} onClick={() => onLook({ glass: id })} data-glass={id}><i aria-hidden><u /></i>{named(`glass_${id}`)}</button>)}</div>
        <h3>{named('tint')}</h3>
        <Colours label={named('tint')} value={look.tint} options={TINTS} none={named('middle')} onPick={(tint) => onLook({ tint })} />
        <h3>{named('sizes')}</h3>
        <div className={styles.box}>
          <Slide name="wide" label={named('wide')} value={look.wide} said={`${look.wide}%`} {...WIDE} onSlide={(wide) => onLook({ wide })} />
          <Slide name="tall" label={named('tall')} value={look.tall} said={look.tall ? `+${look.tall}` : named('middle')} {...TALL} onSlide={(tall) => onLook({ tall })} />
          <Slide name="round" label={named('round')} value={look.round} said={`${look.round}`} {...ROUND} onSlide={(round) => onLook({ round })} />
          <Slide name="place" label={named('place')} value={look.place} said={look.place ? named(look.place < 0 ? 'higher' : 'lower').replace('{n}', String(Math.abs(look.place))) : named('middle')} {...PLACE} onSlide={(place) => onLook({ place })} />
        </div>
      </>
    ),
    words: () => (
      <>
        <div className={styles.box}>
          <Among label={named('top')} alone value={look.top} options={TOPS.map((id) => [id, named(`top_${id}`)] as const)} onPick={(top) => onLook({ top })} />
          {look.top === 'words' ? <input className={styles.said} value={look.words} maxLength={60} placeholder={named('ownWords')} aria-label={named('ownWords')} spellCheck={false} autoFocus={!look.words} onChange={(event) => onLook({ words: event.target.value })} data-own-words="" /> : null}
          {look.top === 'clock' ? <Among label={named('halves')} value={look.halves ? 'h12' : 'h24'} options={[['h24', named('halves_h24')], ['h12', named('halves_h12')]]} onPick={(as) => onLook({ halves: as === 'h12' })} /> : null}
        </div>
        {look.top === 'none' ? null : (
          <>
            <h3>{named('font')}</h3>
            <div role="radiogroup" aria-label={named('font')} className={styles.drawn}>{FONTS.map((id) => <button key={id} type="button" role="radio" aria-checked={look.font === id} onClick={() => onLook({ font: id })} data-font={id}><i aria-hidden><strong data-of={id}>{look.top === 'clock' ? '10:09' : named('fontSample')}</strong></i>{named(`font_${id}`)}</button>)}</div>
          </>
        )}
        {look.top === 'none' && isBare(wall) ? null : (
          <>
            <h3>{named('sizes')}</h3>
            <div className={styles.box}>
              {look.top === 'none' ? null : (
                <>
                  <Among label={named('weight')} value={look.weight} options={WEIGHTS.map((id) => [id, named(`weight_${id}`)] as const)} onPick={(weight) => onLook({ weight })} />
                  <Slide name="title" label={named('size')} value={look.title} said={`${look.title}%`} {...TITLE} onSlide={(title) => onLook({ title })} />
                  <Slide name="letter" label={named('letter')} value={look.letter} said={signed(look.letter)} {...LETTER} onSlide={(letter) => onLook({ letter })} />
                </>
              )}
              {isBare(wall) ? null : <Among label={named('ink')} value={look.ink} options={INKS.map((id) => [id, named(`ink_${id}`)] as const)} onPick={(ink) => onLook({ ink })} />}
            </div>
          </>
        )}
      </>
    ),
    shows: () => {
      const parts = PARTS.filter((part) => there.includes(part)), none = parts.every((part) => look.hides.includes(part));
      return (
        <>
          <h3>{named('shown')}<button type="button" onClick={() => onLook({ hides: none ? [] : PARTS })} data-home-all="">{named(none ? 'showAll' : 'onlyField')}</button></h3>
          <div className={styles.box}>{parts.map((part) => <Switch key={part} part={part} label={named(`part_${part}`)} checked={!look.hides.includes(part)} onChange={(on) => onLook({ hides: PARTS.filter((one) => (one === part ? !on : look.hides.includes(one))) })} />)}</div>
          <h3>{named('scene')}</h3>
          <div className={styles.box}>
            <Among label={named('scene')} alone value={look.scene} options={SCENES.map((id) => [id, named(`scene_${id}`)] as const)} onPick={(scene) => onLook({ scene })} />
            {look.scene === 'snow' || (look.scene === 'season' && season) ? <Slide name="snow" label={named('snow')} value={look.snow} said={`${look.snow}%`} {...SNOW} onSlide={(snow) => onLook({ snow })} /> : null}
          </div>
          <h3>{named('sizes')}</h3>
          <div className={styles.box}>
            {look.hides.includes('ideas') ? null : <Slide name="columns" label={named('columns')} value={look.columns} said={t('homePage.perRow').replace('{n}', String(look.columns))} {...COLUMNS} onSlide={(columns) => onLook({ columns })} />}
            <Slide name="gap" label={named('gap')} value={look.gap} said={look.gap ? signed(look.gap) : named('middle')} {...GAP} onSlide={(gap) => onLook({ gap })} />
          </div>
        </>
      );
    },
  };
  return (
    <div className={styles.inside} data-over={over || undefined}
      onPaste={(event) => { const given = [...event.clipboardData.files]; if (given.some(isSeen)) { event.preventDefault(); take(given); } }}
      onDragOver={(event) => { if (!holdsFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => { setOver(false); if (!holdsFiles(event)) return; event.preventDefault(); take([...event.dataTransfer.files]); }}>
      <div role="tablist" aria-label={named('customize')} className={styles.parts}>
        {TABS.map((id) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-part={id}>{named(`tab_${id}`)}</button>)}
      </div>
      <div ref={body} key={tab} className={styles.looks} role="tabpanel" aria-label={named(`tab_${tab}`)} data-part-shown={tab}>{shown[tab]()}</div>
      {files.input}
    </div>
  );
}
