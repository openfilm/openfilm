/**
 * 品牌: what all of one's films, or a client's, have in common, on one board: the logo, the colors, the fonts, and what
 * is drawn from them, the opening, the ending, the mark in a corner, the captions, the name strap; with the voice that
 * reads them and the music under them. One of the brands is worn by every new film an agent makes. A press on a thing
 * opens what it can be; a press on a color copies it.
 */
import * as React from 'react';
import { Mic, MoreHorizontal, Music, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { BRAND_LASTS, brandInks, contrast, familyOf, wayOf } from '../../../../../src/brand-pages.mjs';
import { useLanguage, useT } from '@/i18n';
import { fontBy, fontName, useInstalledFonts } from '@/lib/installed-fonts';
import { libraryUrl } from '@/lib/library';
import { brandActions, useBrands, type Brand, type BrandPart, type Letters } from '@/lib/library-brands';
import { say, sayError } from '@/lib/library-undo';
import { voiceLook } from '@/lib/library-voices';
import { useLibraryWall } from '@/lib/library-wall';
import { PLAIN } from '@/lib/plain-picture';
import { studioHost } from '@/lib/host';
import { useFileDialog } from '../chat-home/HeldFiles';
import { ContextMenu } from '../ContextMenu';
import { SettingsSwitch } from '../settings/ui';
import { changeBrand, dropBrand, giveBrand, putBrand, putBrandInNew, renameBrand } from './brand-acts';
import { InksWindow, Mark, MarkWindow, PartWindow } from './BrandEdit';
import { FirstBrand, PICTURES } from './BrandNew';
import { FontPick, MusicPick, useBrandSong, weightWords } from './BrandPick';
import css from './brands.module.css';
import { BrandFilm, BrandStage } from './BrandStage';
import { useDesk } from './desk';
import { PutInto } from './Dock';
import { stillOf } from './FileCell';
import { Frame } from './Frame';
import { hear, stopHearing, usePlaying } from './listen';
import { photosOf } from './own-photos';
import page from './page.module.css';
import roles from './roles.module.css';
import { useSeenOn } from './seen-on';
import { tellAgent } from './tell-agent';
import { useRoleVoice, VoicePick } from './VoicePick';
import { bareName, type Thing } from './things';
import { fillIn } from './words';

const NONE: readonly Thing[] = [];
/* the one looked at last, for as long as the window is open */
let last = '';

export function BrandsPage({ at }: { at: string }) {
  const t = useT();
  const desk = useDesk();
  const brands = useBrands();
  const title = t('libraryKinds.brand');
  const say = t('libraryKinds.brandSay');
  if (!brands) return <Frame at="brand:" title={title} say={say} order={NONE}>{null}</Frame>;
  const { list, worn } = brands;
  const brand = list.find(({ id }) => id === at) ?? list.find(({ id }) => id === last) ?? list[0];
  if (!brand) return <Frame at="brand:" title={title} say={say} order={NONE}><FirstBrand /></Frame>;
  last = brand.id;
  return (
    <Frame at={`brand:${brand.id}`} title={title} say={say} order={NONE} lone chips={list.map(({ id, name }) => ({ id, label: name }))} chip={brand.id} onChip={(id) => desk.go({ kind: 'brand', at: id })}
      tools={<Tools brand={brand} worn={worn === brand.id} />}>
      <Board key={brand.id} brand={brand} />
    </Frame>
  );
}

/** New films wear it or not; into the film in hand (Studio), or a film made with it (Chat); its name, and away with it. */
function Tools({ brand, worn }: { brand: Brand; worn: boolean }) {
  const t = useT();
  const desk = useDesk();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <span className={page.auto}><span>{t('libraryPage.brandAuto')}</span><SettingsSwitch label={t('libraryPage.brandAuto')} checked={worn} onChange={(on) => void brandActions.wear(on ? brand.id : null).catch(() => sayError(t('libraryPage.failed')))} /></span>
    {desk.chat ? <button type="button" className={`${page.button} ${page.soft} ${page.small}`} data-library-brand-use="" onClick={() => tellAgent(desk, fillIn(t('libraryPage.say_brand'), { name: brand.name }), true)}>{t('libraryPage.brandUse')}</button>
      : <PutInto quiet words={(film) => (film ? fillIn(t('libraryPage.putIn'), { film }) : t('libraryPage.putNew'))} onPut={(film) => putBrand(desk, brand, film)} onNew={() => putBrandInNew(desk, brand)} />}
    <button ref={trigger} type="button" className={page.icon} aria-label={t('libraryKinds.more')} title={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={Boolean(at)} data-library-brand-more=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.right, y: box.bottom + 6 }); }}><MoreHorizontal size={16} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} align="end" trigger={trigger} onClose={() => setAt(null)} items={[
      { id: 'rename', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => renameBrand(brand) },
      { id: 'line', separator: true },
      { id: 'drop', icon: <Trash2 size={14} />, danger: true, label: fillIn(t('libraryPage.brandDrop'), { name: brand.name }), onSelect: () => void dropBrand(desk, brand) },
    ]} /> : null}
  </>;
}

type Open = BrandPart | 'mark' | 'inks' | 'title' | 'text' | 'voice' | 'music';
/** The pictures its parts are shown over: one's own, each another; with none, the film's own picture. */
function useGrounds(): (i: number) => string {
  const { files } = useLibraryWall();
  const seen = useSeenOn();
  const own = React.useMemo(() => photosOf(files, 5, ['image', 'video']).map((file) => stillOf(file, 960)), [files]);
  return (i) => (own.length ? own[i % own.length]! : seen ?? PLAIN);
}

function Board({ brand }: { brand: Brand }) {
  const t = useT();
  const [open, setOpen] = React.useState<Open | null>(null);
  const ground = useGrounds();
  const close = () => setOpen(null);
  const change = (next: Parameters<typeof changeBrand>[1]) => void changeBrand(brand, next);
  const parts: readonly [BrandPart, string][] = [['opening', ground(0)], ['ending', ground(1)], ['corner', ground(2)], ['captions', ground(3)], ['strap', ground(4)]];
  const part = parts.find(([one]) => one === open);
  return (
    <div className={css.board} data-library-brand={brand.id}>
      <Logo brand={brand} onOpen={() => setOpen('mark')} />
      <Inks brand={brand} onEdit={() => setOpen('inks')} />
      <LettersTile brand={brand} onOpen={setOpen} />
      {parts.map(([one, on]) => <Part key={one} brand={brand} part={one} on={on} onOpen={() => setOpen(one)} />)}
      <Sound brand={brand} onOpen={setOpen} />
      {part ? <PartWindow brand={brand} part={part[0]} on={part[1]} onClose={close} /> : null}
      {open === 'mark' && brand.mark ? <MarkWindow brand={brand} onClose={close} /> : null}
      {open === 'inks' ? <InksWindow brand={brand} onClose={close} /> : null}
      {open === 'title' ? <FontPick title={t('libraryPage.brandTitlePick')} sample={brand.name} now={brand.title} usual={700} onClose={close} onChoose={(title) => change({ title })} /> : null}
      {open === 'text' ? <FontPick title={t('libraryPage.brandTextPick')} sample={textOf(brand, t)} now={brand.text} usual={400} onClose={close} onChoose={(text) => change({ text })} /> : null}
      {open === 'voice' ? <VoicePick name={brand.name} now={brand.voice} onClose={close} onChoose={(voice) => change({ voice })} /> : null}
      {open === 'music' ? <MusicPick name={brand.name} now={brand.music} onClose={close} onChoose={(music) => change({ music })} /> : null}
    </div>
  );
}
/** What its text font is shown in: its own line, else what captions are tried in. */
const textOf = (brand: Brand, t: (key: string) => string): string => brand.line?.split('\n')[0] || t('libraryPage.captionSample');

function Tile({ wide, name, small, tool, children, ...data }: { wide: 2 | 4 | 6; name: string; small?: string; tool?: React.ReactNode; children: React.ReactNode } & { [data: `data-${string}`]: string }) {
  return <div className={css.tile} data-wide={wide} {...data}>{children}<p>{name}{small ? <small>{small}</small> : null}{tool}</p></div>;
}

function Logo({ brand, onOpen }: { brand: Brand; onOpen: () => void }) {
  const t = useT();
  const picker = useFileDialog(([file]) => { if (file) void giveBrand(brand, 'mark', studioHost?.folders?.pathOf(file) ?? ''); });
  return (
    <Tile wide={2} name={t('libraryPage.brandMark')} data-brand-tile="mark">
      {brand.mark ? <button type="button" className={`${css.face} ${css.logo}`} style={{ background: brandInks(brand).seat }} aria-label={t('libraryPage.brandMark')} onClick={onOpen}><Mark brand={brand} /></button>
        : <button type="button" className={`${css.face} ${css.empty}`} onClick={() => picker.open({ accept: PICTURES, many: false })}><Plus size={20} strokeWidth={1.6} />{t('libraryPage.brandMarkAdd')}</button>}
      {picker.input}
    </Tile>
  );
}

function Inks({ brand, onEdit }: { brand: Brand; onEdit: () => void }) {
  const t = useT();
  const copy = (hex: string) => navigator.clipboard.writeText(hex).then(() => say(fillIn(t('libraryPage.copied'), { words: hex })), () => sayError(t('libraryPage.failed')));
  return (
    <Tile wide={4} name={t('libraryPage.brandInks')} data-brand-tile="inks" tool={brand.inks.length ? <button type="button" data-library-brand-inks-edit="" onClick={onEdit}>{t('libraryPage.brandEdit')}</button> : null}>
      {brand.inks.length ? <div className={`${css.face} ${css.inks}`}>{brand.inks.map(({ hex, name }) => (
        <button key={hex} type="button" title={fillIn(t('libraryPage.copyColour'), { words: hex.toUpperCase() })} style={{ background: hex, color: contrast('#ffffff', hex) >= 3.4 ? '#fff' : '#141416' }} onClick={() => void copy(hex.toUpperCase())}>
          <span>{name ? <b>{name}</b> : null}<small>{hex.toUpperCase()}</small></span>
        </button>
      ))}</div> : <button type="button" className={`${css.face} ${css.empty}`} onClick={onEdit}><Plus size={20} strokeWidth={1.6} />{t('libraryPage.brandInksAdd')}</button>}
    </Tile>
  );
}

function LettersTile({ brand, onOpen }: { brand: Brand; onOpen: (open: Open) => void }) {
  const t = useT();
  return (
    <Tile wide={6} name={t('libraryPage.brandLetters')} data-brand-tile="letters">
      <div className={`${css.face} ${css.letters}`}>
        <button type="button" data-brand-letters="title" onClick={() => onOpen('title')}><span style={{ fontFamily: familyOf(brand.title), fontWeight: brand.title?.weight ?? 700, fontSize: 34 }}>{brand.name}</span><small><Named label={t('libraryPage.brandTitle')} letters={brand.title} /></small></button>
        <button type="button" data-brand-letters="text" onClick={() => onOpen('text')}><span style={{ fontFamily: familyOf(brand.text), fontWeight: brand.text?.weight ?? 400, fontSize: 17 }}>{textOf(brand, t)}</span><small><Named label={t('libraryPage.brandText')} letters={brand.text} /></small></button>
      </div>
    </Tile>
  );
}
/** 标题 · 宋体 粗; and when it is not to be had here, that. */
function Named({ label, letters }: { label: string; letters: Letters | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const fonts = useInstalledFonts();
  if (!letters) return <>{label} · {t('libraryPage.brandFontNone')}</>;
  const font = fonts ? fontBy(fonts, letters.family) : undefined;
  return <>{label} · {font ? fontName(font, lang) : letters.family} {weightWords(letters.weight, t)}{fonts && !font ? <> · <i>{t('libraryPage.brandFontAway')}</i></> : null}</>;
}

function Part({ brand, part, on, onOpen }: { brand: Brand; part: BrandPart; on: string; onOpen: () => void }) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const film = part === 'opening' || part === 'ending' ? brand.films?.[part] : undefined;
  const lasts = BRAND_LASTS[part];
  const small = film ? t('libraryPage.brandOwnFilmIs') : (part === 'opening' || part === 'ending') && lasts ? fillIn(t('assetDrawer.seconds'), { s: lasts }) : t(`libraryPage.way_${part}_${wayOf(brand, part)}`);
  return (
    <Tile wide={2} name={t(`libraryPage.brand_${part}`)} small={small} data-brand-tile={part}>
      <button type="button" className={css.face} aria-label={t(`libraryPage.brand_${part}`)} onClick={onOpen} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
        {film ? <BrandFilm brand={brand} file={film} plays={over} /> : <BrandStage brand={brand} part={part} on={on} plays={over} near />}
      </button>
    </Tile>
  );
}

function Sound({ brand, onOpen }: { brand: Brand; onOpen: (open: Open) => void }) {
  const t = useT();
  const voice = useRoleVoice(brand.voice);
  const song = useBrandSong(brand.music);
  const [speaks, plays] = [usePlaying(voice?.key ?? ''), usePlaying(song?.key ?? '')].map((one) => one === 'playing' || one === 'loading');
  React.useEffect(() => () => stopHearing(), []);
  const go = (open: Open) => { stopHearing(); onOpen(open); };
  const Listen = ({ on, thing }: { on: boolean | undefined; thing: Parameters<typeof hear>[0] }) => <button type="button" aria-label={t(on ? 'assetDrawer.pause' : 'assetDrawer.play')} onClick={() => hear(thing)}>{on ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}</button>;
  return (
    <Tile wide={2} name={t('libraryPage.brandSound')} data-brand-tile="sound">
      <div className={css.sounds}>
        <div className={roles.voice}>
          <button type="button" title={brand.voice ? t('libraryPage.changeVoice') : undefined} data-library-brand-voice="" onClick={() => go('voice')}>
            {brand.voice ? <><span className={roles.orb} data-plays={speaks || undefined} style={voice ? voiceLook(voice.voice) : { background: 'var(--bg-pressed)' }} /><span><b>{brand.voice.name}</b><small>{t('libraryPage.brandVoice')}</small></span></>
              : <><span className={css.cover}><Mic size={16} strokeWidth={1.7} /></span><span>{t('libraryPage.brandVoiceAdd')}</span></>}
          </button>
          {voice ? <Listen on={speaks} thing={voice} /> : null}
        </div>
        <div className={roles.voice}>
          <button type="button" title={brand.music ? t('libraryPage.brandMusicOther') : undefined} data-library-brand-music="" onClick={() => go('music')}>
            <span className={css.cover}>{song?.kind === 'item' && song.item.cover ? <img src={libraryUrl(song.item.cover)} alt="" draggable={false} /> : <Music size={16} strokeWidth={1.7} />}</span>
            {brand.music ? <span><b>{song?.kind === 'item' ? song.name : bareName(brand.music.name)}</b><small>{t('libraryPage.brandMusic')}</small></span> : <span>{t('libraryPage.brandMusicAdd')}</span>}
          </button>
          {song ? <Listen on={plays} thing={song} /> : null}
        </div>
      </div>
    </Tile>
  );
}

/** Files dropped on the page: on the logo another logo, on the opening or the ending one's own; a picture elsewhere is a new brand's logo. */
export function dropOnBrands(files: readonly File[], at: string, target: Element, brands: readonly Brand[], onNew: (logo: File) => void): void {
  const [file] = files;
  if (!file) return;
  const brand = brands.find(({ id }) => id === at) ?? brands.find(({ id }) => id === last) ?? brands[0];
  const tile = target.closest<HTMLElement>('[data-brand-tile]')?.dataset.brandTile;
  const path = studioHost?.folders?.pathOf(file) ?? '';
  const video = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
  if (brand && tile === 'mark' && !video) void giveBrand(brand, 'mark', path);
  else if (brand && video && (tile === 'opening' || tile === 'ending')) void giveBrand(brand, tile, path);
  else if (!video) onNew(file);
}
