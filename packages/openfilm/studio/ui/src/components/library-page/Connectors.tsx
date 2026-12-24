/**
 * 连接器: the services one uses, so that things come straight from them and a film goes straight to them. Those in use
 * stand first, then each by what it is for (lib/connector-uses): its name, what one has of it in a word or three, and
 * one button. The rest of a row opens its own page: what to say to use it, what it does, what it takes to connect it.
 */
import * as React from 'react';
import { Check, Loader2, Plus, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { PURPOSES } from '@/lib/connector-uses';
import { studioHost, type HostConnector } from '@/lib/host';
import { useLibraryPlace } from '@/lib/library-place';
import { answers } from '@/lib/library-search';
import { sourcesApi } from '@/lib/project-sources';
import { sentencesOf } from '@/lib/sentences';
import { AddConnectorDialog, ConnectorKeyDialog, useConnectorStates } from '../library/ConnectorPanel';
import { sortDetails } from '../library/DocSections';
import { WorkbenchMark } from '../WorkbenchMark';
import { BrowserRow, useBrowsers } from './Browsers';
import { cell } from './cell';
import css from './connectors.module.css';
import { queryCell, useDesk } from './desk';
import { Blank, Frame, Section } from './Frame';
import page from './page.module.css';
import { partCell, showPart } from './parted';
import { roomCell } from './room';
import { inUse, useGives, useJoining, useServices, type Joining, type Service } from './services';
import { tellAgent } from './tell-agent';
import type { Thing } from './things';

const NONE: readonly Thing[] = [];
/** One's own is being added by its address: asked for from the page or from its ＋. */
export const addressCell = cell(false);
/** The one whose own page is open, in each of the two rooms. */
const openedCell = cell('');

/** `first`: rows of another making before them. */
export function Services({ of, first }: { of: readonly Service[]; first?: React.ReactNode }) {
  const states = useConnectorStates();
  return <div className={css.services} data-library-services="">{first}{of.map((service) => <Row key={service.id} service={service} state={states?.get(service.id)} />)}</div>;
}

function Waits({ state, cancel }: { state: HostConnector | undefined; cancel: () => void }) {
  const t = useT();
  return (
    <span className={css.waits}><Loader2 size={13} className="animate-spin" aria-hidden /><span>{t(state?.local || state?.key || state?.open ? 'assetDrawer.connectorSettingUpShort' : 'assetDrawer.connectorSigningShort')}</span>
      <button type="button" className={page.icon} aria-label={t('assetDrawer.connectorCancel')} title={t('assetDrawer.connectorCancel')} onClick={cancel}><X size={14} /></button></span>
  );
}
/** What there is to do with it now. `main`: on its own page, where it is what the page is for. */
function Act({ service, state, joining, main }: { service: Service; state: HostConnector | undefined; joining: Joining; main?: boolean }) {
  const t = useT();
  const { joined, waits, busy, connect, cancel, tell } = joining;
  const look = `${page.button} ${main ? page.full : `${page.soft} ${page.small}`}`;
  if (waits) return <Waits state={state} cancel={cancel} />;
  if (joined) return tell ? <button type="button" className={look} data-service-tell="" onClick={tell}>{t('filmLibrary.tell')}</button>
    : state?.connected && !main ? <span className={css.joined} title={t('assetDrawer.connectorConnected')}><Check size={15} aria-label={t('assetDrawer.connectorConnected')} /></span> : null;
  const again = t(state?.expired ? 'assetDrawer.connectorReconnect' : 'assetDrawer.connectorConnect');
  return <button type="button" className={look} disabled={busy} data-service-connect="" aria-label={`${again} ${service.title}`} onClick={connect}>{again}</button>;
}

function Row({ service, state }: { service: Service; state: HostConnector | undefined }) {
  const desk = useDesk();
  const gives = useGives();
  const joining = useJoining(service, state);
  const { id, title, summary, plugin } = service;
  return (
    <div className={css.service} data-library-service={id} data-joined={joining.joined ? '' : undefined}>
      <button type="button" className={css.whole} aria-label={title} title={joining.wrong || summary} onClick={() => { openedCell.set(id); desk.go({ kind: 'connector', at: '' }); }} />
      <span className={css.mark}><WorkbenchMark plugin={plugin} size={desk.place === 'film' ? 32 : 36} /></span>
      <span className={css.words}><b>{title}</b><small {...(joining.wrong ? { 'data-wrong': '' } : {})}>{joining.wrong || gives(service)}</small></span>
      <span className={css.act}><Act service={service} state={state} joining={joining} /></span>
    </div>
  );
}

/** One of them: what to say to use it, what it does, what it takes. */
function One({ service }: { service: Service }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const gives = useGives();
  const state = useConnectorStates()?.get(service.id);
  const joining = useJoining(service, state);
  const { plugin, skill, title } = service;
  const inTongue = <T,>(said: Readonly<Record<string, T>> | undefined): T | undefined => said?.[lang] ?? said?.en;
  const { about, how, off } = sortDetails(inTongue(plugin.details ?? skill?.shown?.details));
  const steps = how.flatMap((line) => sentencesOf(line, lang));
  const says = inTongue(plugin.examples) ?? [];
  const does = inTongue(plugin.showcase?.highlights) ?? [];
  return (
    <div className={css.one} data-library-service-page={service.id}>
      <header>
        <WorkbenchMark plugin={plugin} size={desk.place === 'film' ? 44 : 56} />
        <span className={css.words}><b>{title}</b><small>{gives(service)}</small></span>
        <Act service={service} state={state} joining={joining} main />
      </header>
      {joining.wrong || state?.expired ? <p role="alert" className={css.wrong}>{joining.wrong || t(state?.key ? 'assetDrawer.connectorKeyExpired' : 'assetDrawer.connectorExpired').replaceAll('{name}', title)}
        {state?.download ? <> <a href={state.download} target="_blank" rel="noreferrer">{t('assetDrawer.connectorDownload')}</a></> : null}</p> : null}
      {about.map((line) => <p key={line.text}>{line.lead ? <b>{line.lead}{line.lead.endsWith('：') ? '' : ' '}</b> : null}{line.text}</p>)}
      {says.length ? <>
        <h3>{t('libraryPage.conSay')}{joining.joined ? <small>{t('libraryPage.conSayNote')}</small> : null}</h3>
        <ul className={css.says}>{says.map((one) => (typeof one === 'string' ? { say: one, does: '' } : one)).map((one) => (
          <li key={one.say}><button type="button" disabled={!joining.joined} data-service-say="" onClick={() => tellAgent(desk, one.say)}><b>{one.say}</b>{one.does ? <small>{one.does}</small> : null}</button></li>
        ))}</ul>
      </> : null}
      {does.length ? <>
        <h3>{t('libraryPage.conDoes')}</h3>
        <dl className={css.does}>{does.map((one) => <div key={one.title}><dt>{one.title}</dt><dd>{one.text}</dd></div>)}</dl>
      </> : null}
      {steps.length ? <>
        <h3>{t('libraryPage.conHow')}</h3>
        <ol className={css.steps}>{steps.map((step) => <li key={step}>{step}</li>)}</ol>
      </> : null}
      {inUse(service, state) ? <footer>
        <button type="button" className={`${page.button} ${page.soft} ${page.small}`} disabled={joining.busy} data-service-leave="" onClick={() => { joining.leave(); if (skill) openedCell.set(''); }}>{t(skill ? 'gallery.remove' : state?.connected || state?.expired ? 'assetDrawer.connectorDisconnect' : 'assetDrawer.manageOff')}</button>
        {off ? <span>{off}</span> : null}
      </footer> : null}
    </div>
  );
}

/** As many of a use as stand among the others: two rows of them, or a hand's worth in one column. */
const someOf = (room: number, place: 'page' | 'film'): number => (place === 'film' ? 4 : Math.max(4, Math.max(1, Math.floor((room + 8) / 272)) * 2));

const wordsIn = (typed: string): string[] => typed.split(/\s+/).filter(Boolean);
const found = (list: readonly Service[], words: readonly string[], gives: (service: Service) => string): readonly Service[] =>
  list.filter((one) => answers(words, `${one.title} ${one.id} ${one.summary} ${gives(one)}`));
/** Those the words find, for the search over all there is. */
export function useServicesFound(words: readonly string[]): readonly Service[] {
  const all = useServices();
  const gives = useGives();
  return React.useMemo(() => found(all, words, gives), [all, words, gives]);
}

export function ConnectorsPage() {
  const t = useT();
  const { projectId } = useDesk();
  const place = useLibraryPlace();
  const all = useServices();
  const states = useConnectorStates();
  const gives = useGives();
  const query = React.useDeferredValue(queryCell.use()).trim();
  const part = partCell.use().connector ?? '';
  const room = roomCell.use();
  const opened = openedCell.use();
  const adding = addressCell.use();
  const browsers = useBrowsers();
  React.useEffect(() => () => { openedCell.set('', place); addressCell.set(false, place); }, [place]);
  /* looked for while one is open: what is found takes its place */
  const asked = React.useRef(query);
  React.useEffect(() => { if (asked.current !== query) openedCell.set('', place); asked.current = query; }, [query, place]);
  const shown = React.useMemo(() => (query ? found(all, wordsIn(query), gives) : all), [all, query, gives]);
  const one = opened ? all.find(({ id }) => id === opened) : undefined;
  const dialogs = <><ConnectorKeyDialog /><AddConnectorDialog open={adding} onClose={() => addressCell.set(false)} onAdded={() => { sourcesApi.skills(projectId).catch(() => {}); }} /></>;
  if (one) return <Frame at={`connector:${one.id}`} title={t('libraryKinds.connector')} order={NONE} back={{ label: t('libraryKinds.connector'), onBack: () => openedCell.set('') }}><One key={one.id} service={one} />{dialogs}</Frame>;

  const used = shown.filter((service) => inUse(service, states?.get(service.id)));
  const shelves = PURPOSES.map((purpose) => ({ purpose, list: shown.filter((service) => service.purpose === purpose) })).filter(({ list }) => list.length);
  const most = someOf(room, place);
  const only = !query && shelves.find(({ purpose }) => purpose === part);
  return (
    <Frame at={`connector:${part}`} title={t('libraryKinds.connector')} say={t('libraryPage.connectorSay')} order={NONE}
      chips={query ? undefined : [{ id: '', label: t('libraryPage.everything') }, ...PURPOSES.map((purpose) => ({ id: purpose, label: t(`libraryPage.con_${purpose}`) }))]} chip={only ? part : ''} onChip={(id) => showPart('connector', id)}>
      {only ? <Services of={only.list} /> : query ? shown.length ? <Services of={shown} /> : <Blank title={t('libraryPage.conNone')} /> : <>
        {used.length || browsers.length ? <><Section name={t('libraryPage.con_on')} /><Services of={used} first={browsers.map((one) => <BrowserRow key={one.id} browser={one} />)} /></> : null}
        {shelves.map(({ purpose, list }) => (
          <React.Fragment key={purpose}>
            <Section name={t(`libraryPage.con_${purpose}`)} {...(list.length > most ? { more: list.length, onMore: () => showPart('connector', purpose) } : {})} />
            <Services of={list.slice(0, most)} />
          </React.Fragment>
        ))}
      </>}
      {studioHost?.connectors?.add ? <div className={page.own}><p>{t('libraryPage.conMissing')}</p>
        <button type="button" className={`${page.button} ${page.soft}`} data-add-connector-open="" onClick={() => addressCell.set(true)}><Plus size={14} />{t('libraryPage.conAdd')}</button></div> : null}
      {dialogs}
    </Frame>
  );
}
