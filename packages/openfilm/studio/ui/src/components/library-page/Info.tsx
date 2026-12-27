/**
 * What is known of things, beside them: of the one picked (InfoFile), of several together (InfoMany), and while nothing is
 * picked of all the page holds (InfoHere), with what is done with it at its foot (InfoActs).
 */
import * as React from 'react';
import { ExternalLink } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { boardOf, SITES, useLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { paceOf } from '@/lib/library-parts';
import { usePicked } from '@/lib/library-picked';
import { useBrands } from '@/lib/library-brands';
import { useRoles } from '@/lib/library-roles';
import { siteName, useStockSites, type Stock } from '@/lib/library-stock';
import { useLibraryVoices, type LibraryVoice } from '@/lib/library-voices';
import { languageName, mannersOf, wordOfUse, usesOf } from '@/lib/voice-words';
import { useInfo } from './info-open';
import css from './info.module.css';
import { InfoActs, Sounds } from './InfoActs';
import { InfoFile, Part } from './InfoFile';
import { InfoBoard } from './InfoBoard';
import { InfoHere } from './InfoHere';
import { InfoMany } from './InfoMany';
import { InfoSite } from './InfoSite';
import { SubjectFoot, SubjectInfo, SubjectsHere } from './SubjectInfo';
import { BrandFoot, BrandInfo } from './BrandInfo';
import { useReadyBrand, useReadyRole } from './subject-ready';
import { Picture } from './Picture';
import type { Thing } from './things';
import { useSpaceText } from '@/i18n/library-files';
import { subjectWord, licenseWord } from '@/i18n/subject-pages';
import { Line, Whose } from './Whose';
import { clock, feelOf, listed, partOf } from './words';

export function Info() {
  return useInfo() ? <Panel /> : null;
}

function Panel() {
  const t = useT();
  const { list } = usePicked<Thing>();
  const { kind, at } = useLibrarySpot();
  const one = list.length === 1 ? list[0]! : null;
  const file = one?.kind === 'file' ? one : null;
  /* a subject that is open is told of too, with nothing picked: as it is now, and not as it was when it was picked */
  const roles = useRoles();
  const brands = useBrands()?.list;
  const opened = !one && at !== '';
  /* a ready-made one is among none of one's own */
  const readyRole = useReadyRole(!one && kind === 'role' ? at : ''), readyBrand = useReadyBrand(!one && kind === 'brand' ? at : '');
  const role = one?.kind === 'role' ? roles?.find(({ id }) => id === one.role.id) ?? one.role : !one && kind === 'role' ? readyRole ?? roles?.find(({ id }) => id === at) : undefined;
  const brand = one?.kind === 'brand' ? brands?.find(({ id }) => id === one.brand.id) ?? one.brand : !one && kind === 'brand' ? readyBrand ?? brands?.find(({ id }) => id === at) : undefined;
  /* another thing begins at its top; one given another name is still the same */
  const of = file ? `${file.file.size}:${file.file.mtimeMs}` : one ? one.key : `${kind}:${at}:${list.length > 1}`;
  const scroll = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [of]);
  return (
    <aside className={css.info} aria-label={t('libraryPage.info')} data-library-info={list.length > 1 ? 'many' : one ? 'one' : 'here'} data-keep-picked="">
      <div ref={scroll} className={css.scroll}>
        {list.length > 1 ? <InfoMany things={list} /> : role ? <SubjectInfo key={role.id} role={role} opened={opened} /> : brand ? <BrandInfo key={brand.id} brand={brand} opened={opened} /> : kind === 'role' || kind === 'brand' ? <SubjectsHere brands={kind === 'brand'} /> : file ? <InfoFile thing={file} /> : one ? <Other thing={one} /> : kind === 'files' && at === SITES ? <InfoSite /> : kind === 'files' && boardOf(at) !== null ? <InfoBoard id={boardOf(at)!} /> : kind === 'files' ? <InfoHere /> : <InfoKind kind={kind} />}
      </div>
      {list.length < 2 && role ? <SubjectFoot role={role} /> : list.length < 2 && brand ? <BrandFoot brand={brand} /> : list.length ? <InfoActs things={list} /> : null}
    </aside>
  );
}

/** Nothing picked: what the kind in front of one is for. */
function InfoKind({ kind }: { kind: LibraryKind }) {
  const t = useT();
  return <>
    <h3 className={css.title} data-library-info-kind-name="">{t(`libraryKinds.${kind}`)}</h3>
    <p className={css.about}>{t(`libraryKinds.${kind}Say`)}</p>
  </>;
}

/** What is not one's own file: what it is, what it is like, whose it is. */
function Other({ thing }: { thing: Thing }) {
  const words = useSpaceText();
  return <>
    <div className={css.view} style={{ aspectRatio: ratioOf(thing) }} data-library-info-view=""><Picture thing={thing} large /></div>
    <Sounds thing={thing} />
    <h3 className={css.title}>{thing.name}</h3>
    {thing.kind === 'item' || thing.kind === 'voice' || thing.kind === 'stock' ? (
      <Part name={words('facts')}>{thing.kind === 'item' ? <OfItem item={thing.item} /> : thing.kind === 'voice' ? <OfVoice voice={thing.voice} /> : <OfStock stock={thing.stock} />}</Part>
    ) : null}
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
      {item.license ? <Line name={subjectWord(lang, 'license')}><span title={item.license}>{licenseWord(lang, item.license)}</span>{item.credit ? <p>{item.credit}</p> : null}</Line> : null}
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
