/**
 * What is known of things, beside them: of the one picked (InfoFile), of several together (InfoMany), and while nothing is
 * picked of all the page holds (InfoHere). Among one's files it is a part of the page: what opens it is over the wall, and
 * it has no head of its own. On the other kinds it comes for who asks (⌘I), with the way to put it away.
 */
import * as React from 'react';
import { ExternalLink, Info as InfoMark, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { BIN, useLibrarySpot } from '@/lib/library-kinds';
import { paceOf } from '@/lib/library-parts';
import { usePicked } from '@/lib/library-picked';
import { siteName, useStockSites, type Stock } from '@/lib/library-stock';
import { useLibraryVoices, type LibraryVoice } from '@/lib/library-voices';
import { languageName, mannersOf, wordOfUse, usesOf } from '@/lib/voice-words';
import { Tooltip } from '../Tooltip';
import { turnInfo, useInfo } from './info-open';
import css from './info.module.css';
import { InfoFile } from './InfoFile';
import { InfoBin, InfoGone } from './InfoGone';
import { InfoHere } from './InfoHere';
import { InfoMany } from './InfoMany';
import page from './page.module.css';
import { Picture } from './Picture';
import type { Thing } from './things';
import { Line, Whose } from './Whose';
import { clock, feelOf, listed, partOf } from './words';

export function Info() {
  const { open, belongs } = useInfo();
  return open ? <Panel own={belongs} /> : null;
}

/** What opens it over one's files and puts it away; none, where it does not belong. */
export function InfoButton() {
  const t = useT();
  const { open, belongs } = useInfo();
  if (!belongs) return null;
  const words = t('libraryPage.info');
  return <Tooltip label={`${words} ⌘I`} side="bottom"><button type="button" className={page.icon} aria-label={words} aria-pressed={open} data-lit={open || undefined} data-library-info-button="" onClick={() => turnInfo(!open)}><InfoMark size={16} strokeWidth={1.7} /></button></Tooltip>;
}

function Panel({ own }: { own: boolean }) {
  const t = useT();
  const { list } = usePicked<Thing>();
  const { kind, at } = useLibrarySpot();
  const one = list.length === 1 ? list[0]! : null;
  const file = one?.kind === 'file' || one?.kind === 'liked' ? one : null;
  /* another thing begins at its top; one given another name is still the same */
  const of = file ? `${file.file.size}:${file.file.mtimeMs}` : one ? one.key : String(list.length > 1);
  const scroll = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [of]);
  return (
    <aside className={css.info} aria-label={t('libraryPage.info')} data-library-info={list.length > 1 ? 'many' : one ? 'one' : 'here'} data-keep-picked="">
      {own ? null : <header><b>{t('libraryPage.info')}</b><button type="button" className={page.icon} aria-label={t('libraryPage.closeInfo')} title={`${t('libraryPage.closeInfo')} ⌘I`} onClick={() => turnInfo(false)}><X size={14} strokeWidth={1.9} /></button></header>}
      <div ref={scroll} className={css.scroll}>
        {list.length > 1 ? <InfoMany things={list} /> : file ? <InfoFile thing={file} /> : one?.kind === 'gone' ? <InfoGone thing={one} /> : one ? <Other thing={one} /> : kind === 'files' && at === BIN ? <InfoBin /> : <InfoHere />}
      </div>
    </aside>
  );
}

/** What is not one's own file: what it is, what it is like, whose it is. */
function Other({ thing }: { thing: Thing }) {
  return <>
    <div className={css.view} style={{ aspectRatio: ratioOf(thing) }}><Picture thing={thing} large /></div>
    <h3 className={css.title}>{thing.name}</h3>
    {thing.kind === 'item' ? <OfItem item={thing.item} /> : thing.kind === 'voice' ? <OfVoice voice={thing.voice} /> : thing.kind === 'stock' ? <OfStock stock={thing.stock} /> : null}
  </>;
}
/** The picture in its own shape, none so tall that the words under it are out of sight. */
function ratioOf(thing: Thing): number {
  if (thing.kind === 'stock' && thing.stock.w && thing.stock.h) return Math.max(0.8, thing.stock.w / thing.stock.h);
  return thing.kind === 'item' && (thing.item.cat === 'music' || thing.item.cat === 'sticker') ? 1.4 : thing.kind === 'voice' || thing.kind === 'own-voice' ? 2.4 : 16 / 9;
}

function OfItem({ item }: { item: LibraryItem }) {
  const t = useT();
  const lang = useLanguage();
  const music = item.cat === 'music';
  const bpm = (item as { bpm?: number }).bpm;
  const about = item.words?.about?.[lang];
  const from = item.source && 'url' in item.source ? item.source : null;
  return (
    <dl className={css.facts}>
      {about ? <Line name={t('libraryPage.about')}>{about}</Line> : null}
      <Line name={t(music ? 'libraryPage.feels' : 'libraryPage.sortOf')}>{music ? listed(feelOf(item, lang), lang) : partOf(item, lang)}</Line>
      {music && bpm ? <Line name={t('libraryPage.pace')}><span className={css.numbers}>{t(`libraryPage.pace_${paceOf(bpm)}`)} · {Math.round(bpm)} BPM</span></Line> : null}
      {item.durationMs && item.cat !== 'sticker' ? <Line name={t('libraryPage.length')}><span className={css.numbers}>{clock(item.durationMs)}</span></Line> : null}
      {item.license ? <Line name={t('libraryPage.license')}>{item.license}{item.credit ? <p>{item.credit}</p> : null}</Line> : null}
      {from ? <Line name={t('libraryPage.source')}><a className={css.link} href={from.url} target="_blank" rel="noreferrer">{'name' in from ? from.name : new URL(from.url).hostname}<ExternalLink size={12} strokeWidth={1.8} /></a></Line> : null}
    </dl>
  );
}

function OfStock({ stock }: { stock: Stock }) {
  const t = useT();
  const lang = useLanguage();
  const site = useStockSites()?.find((one) => one.id === stock.service);
  return (
    <dl className={css.facts}>
      <Whose from={{ credit: stock.credit, license: stock.license, page: stock.page, by: siteName(site, lang) || undefined, note: stock.note }} />
      <Line name={t('libraryPage.size')}>{stock.w && stock.h ? <span className={css.numbers}>{stock.w} × {stock.h}</span> : null}</Line>
      <Line name={t('libraryPage.length')}>{stock.durationMs ? <span className={css.numbers}>{clock(stock.durationMs)}</span> : null}</Line>
    </dl>
  );
}

function OfVoice({ voice }: { voice: LibraryVoice }) {
  const t = useT();
  const lang = useLanguage();
  const service = useLibraryVoices()?.providers.find((one) => one.id === voice.provider)?.name;
  return (
    <dl className={css.facts}>
      <Line name={t('libraryPage.language')}>{voice.language ? languageName(voice.language, lang) : ''}</Line>
      <Line name={t('libraryPage.sounds')}>{listed([...(voice.gender === 'f' || voice.gender === 'm' ? [t(`libraryPage.voice_${voice.gender}`)] : []), ...mannersOf(voice, lang, 4)], lang)}</Line>
      <Line name={t('libraryPage.goodFor')}>{listed(usesOf(voice).map((use) => wordOfUse(use, lang)), lang)}</Line>
      <Line name={t('libraryPage.source')}>{service ?? ''}</Line>
    </dl>
  );
}
