/** What is known of a brand, at the right: its name, the voice that reads its films and the music under them, and whether new films wear it. */
import * as React from 'react';
import { ArrowUpRight, ChevronDown, ExternalLink, Music, PanelsTopLeft, Pause, Pencil, Play, Sparkles, Trash2 } from 'lucide-react';
import { lookup, useT } from '@/i18n';
import { brandActions, useBrands, type Brand } from '@/lib/library-brands';
import { sayError } from '@/lib/library-undo';
import type { ContextMenuEntry } from '../ContextMenu';
import { SettingsSwitch } from '../settings/ui';
import { changeBrand, dropBrand, putBrand, putBrandInNew, renameBrand } from './brand-acts';
import { Seat } from './BrandCard';
import { MusicPick, useBrandSong } from './BrandPick';
import { useDesk, type Desk } from './desk';
import info from './info.module.css';
import { Part } from './InfoFile';
import { Written } from './InfoHere';
import { hear, stopHearing, usePlaying } from './listen';
import { useSaid } from './subject-acts';
import { copyColour } from './subject-colours';
import { FootOf, ReadyFoot, Whence } from './SubjectFoot';
import { SubjectVoice } from './SubjectVoice';
import css from './subjects.module.css';
import { bareName, brandThing } from './things';
import { fillIn } from './words';

/** What can be done with one, in its menus. `of`: where it was asked, which is where its name is written; `open`: from the list of them. */
export function brandEntries(desk: Desk, brand: Brand, of: Element | null, target: Parameters<typeof putBrand>[2] | null, open: boolean, give: readonly ContextMenuEntry[] = []): ContextMenuEntry[] {
  return [
    ...(open ? [{ id: 'open', icon: <PanelsTopLeft size={14} />, label: lookup('libraryPage.openIt'), onSelect: () => desk.go({ kind: 'brand', at: brand.id }) }] : []),
    { id: 'new', icon: <Sparkles size={14} />, label: lookup('libraryPage.putNew'), onSelect: () => void putBrandInNew(desk, brand) },
    ...(target ? [{ id: 'put', icon: <ArrowUpRight size={14} />, label: fillIn(lookup('libraryPage.putIn'), { film: target.name }), onSelect: () => void putBrand(desk, brand, target) }] : []),
    { id: 'line', separator: true },
    { id: 'rename', icon: <Pencil size={14} />, label: lookup('libraryPage.rename'), onSelect: () => renameBrand(brand, of) },
    ...give,
    { id: 'gone', separator: true },
    { id: 'drop', icon: <Trash2 size={14} />, danger: true, label: fillIn(lookup('libraryPage.brandDrop'), { name: brand.name }), onSelect: () => void dropBrand(desk, brand) },
  ];
}

export function BrandInfo({ brand, opened = false }: { brand: Brand; opened?: boolean }) {
  const t = useT();
  const { words } = useSaid();
  const worn = useBrands()?.worn === brand.id;
  if (brand.ready) return <ReadyBrand brand={brand} opened={opened} />;
  return <>
    {opened ? null : <div className={`${css.face} ${css.faced}`} data-library-info-view=""><Seat brand={brand} high={58} /></div>}
    <Written key={`name:${brand.id}`} text={brand.name} says={t('libraryPage.rename')} most={60} data={{ 'data-library-brand-rename': '' }} onKeep={(name) => void changeBrand(brand, { name })} />
    <Written key={`line:${brand.id}`} note text={brand.line ?? ''} says={t('libraryPage.brandLine')} most={200} data={{ 'data-library-brand-line': '' }} onKeep={(line) => void changeBrand(brand, { line })} />
    {brand.inks.length ? <Part name={words('colours')}><Swatches inks={brand.inks} /></Part> : null}
    <Part name={words('voice')}><div data-library-brand-voice=""><SubjectVoice name={brand.name} voice={brand.voice} onChoose={(voice) => void changeBrand(brand, { voice })} /></div></Part>
    <Part name={words('music')}><Song brand={brand} /></Part>
    <div className={`${css.worn} ${info.apart}`} data-library-brand-worn=""><span>{words('worn')}</span><SettingsSwitch label={words('worn')} checked={worn} onChange={(on) => void brandActions.wear(on ? brand.id : null).catch(() => sayError(t('libraryPage.failed')))} /></div>
    <Part name={words('facts')}><Whence thing={brandThing(brand)} created={brand.created} /></Part>
    {brand.site ? <Part name={words('site')}><a className={info.link} href={/^https?:/.test(brand.site) ? brand.site : `https://${brand.site}`} target="_blank" rel="noreferrer">{brand.site.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}<ExternalLink size={12} strokeWidth={1.8} /></a></Part> : null}
  </>;
}

function Swatches({ inks }: { inks: Brand['inks'] }) {
  const { words } = useSaid();
  return <div className={css.sw}>{inks.map(({ hex }) => <button key={hex} type="button" style={{ background: hex }} aria-label={words('copyIt', { hex: hex.toUpperCase() })} title={hex.toUpperCase()} onClick={() => void copyColour(hex)} />)}</div>;
}
/** A ready-made one: what it is, to look at. */
function ReadyBrand({ brand, opened }: { brand: Brand; opened: boolean }) {
  const { words } = useSaid();
  return <>
    {opened ? null : <div className={`${css.face} ${css.faced}`} data-library-info-view=""><Seat brand={brand} high={58} /></div>}
    <h3 className={info.title}>{brand.name}</h3>
    {brand.line ? <p className={`${css.wordy} ${css.gist}`}>{brand.line}</p> : null}
    {brand.inks.length ? <Part name={words('colours')}><Swatches inks={brand.inks} /></Part> : null}
    <Part name={words('facts')}><Whence thing={brandThing(brand)} license={brand.ready?.license} /></Part>
  </>;
}

function Song({ brand }: { brand: Brand }) {
  const t = useT();
  const { words } = useSaid();
  const [open, setOpen] = React.useState(false);
  const song = useBrandSong(brand.music);
  const now = usePlaying(song?.key ?? '');
  const plays = now === 'playing' || now === 'loading';
  const go = () => { stopHearing(); setOpen(true); };
  const name = song?.kind === 'item' ? song.name : brand.music ? bareName(brand.music.name) : '';
  return <>
    {brand.music ? <div className={css.voice}>
      {song ? <button type="button" className={css.hear} data-on={plays || undefined} aria-label={t(plays ? 'assetDrawer.pause' : 'assetDrawer.play')} onClick={() => hear(song)}>{plays ? <Pause size={11} fill="currentColor" strokeWidth={0} /> : <Play size={11} fill="currentColor" strokeWidth={0} />}</button> : null}
      <button type="button" className={css.song} title={name} data-library-brand-music="" onClick={go}><span>{name}</span><ChevronDown size={13} strokeWidth={1.8} /></button>
    </div> : <button type="button" className={css.add} data-library-brand-music="" onClick={go}><Music size={15} strokeWidth={1.7} />{words('musicAdd')}</button>}
    {open ? <MusicPick name={brand.name} now={brand.music} onClose={() => setOpen(false)} onChoose={(music) => void changeBrand(brand, { music })} /> : null}
  </>;
}

export function BrandFoot({ brand }: { brand: Brand }) {
  const { words } = useSaid();
  const desk = useDesk();
  const [busy, setBusy] = React.useState(false);
  if (brand.ready) return <ReadyFoot thing={brandThing(brand)} />;
  return <FootOf thing={brandThing(brand)} data="brand"><button type="button" className={info.main} disabled={busy} data-library-brand-film="" onClick={() => { setBusy(true); void putBrandInNew(desk, brand).finally(() => setBusy(false)); }}>{words('makeFilm')}</button></FootOf>;
}
