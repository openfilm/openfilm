/**
 * 连接器: the services one uses, so that things come straight from them and a film goes straight to them. Those in use
 * stand first, then each by what it is for (lib/connector-uses): its name, what one has of it in a word or three, and
 * one button. Open a row to read its details in the same column.
 */
import * as React from 'react';
import { Check, Loader2, Plus, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { handToChat } from '@/lib/chat-hand';
import { usedTool } from '@/lib/home-tools';
import { sideHistory } from '@/lib/side-history';
import { PURPOSES } from '@/lib/connector-uses';
import { studioHost, type HostConnector } from '@/lib/host';
import { COMMUNITY, communityItem, TOOL_PUBLISH } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import { answers } from '@/lib/library-search';
import { sourcesApi } from '@/lib/project-sources';
import { sentencesOf } from '@/lib/sentences';
import { AddConnectorDialog, ConnectorKeyDialog, useConnectorStates } from '../library/ConnectorPanel';
import { ConnectorWebsite } from '../library/ConnectorFailure';
import { sortDetails } from '../library/DocSections';
import { WorkbenchMark } from '../WorkbenchMark';
import { BrowserRow, useBrowsers } from './Browsers';
import { cell } from './cell';
import css from './connectors.module.css';
import { hush } from './listen';
import { queryCell, useDesk } from './desk';
import { Blank, Frame, Section, type Chip } from './Frame';
import page from './page.module.css';
import { partCell, showPart } from './parted';
import { inUse, useGives, useJoining, useServices, type Joining, type Service } from './services';
import { ToolCommunity, ToolPublication } from './ToolCommunity';
import { tellAgent } from './tell-agent';
import type { Thing } from './things';

const NONE: readonly Thing[] = [];
/** One's own is being added by its address: asked for from the page or from its ＋. */
export const addressCell = cell(false);

/** Carry the selected connector and optional example into an unsent draft, just as the composer does. */
function startChat(service: Service, words = '') {
  const id = `connector:${service.skill?.uid ?? service.plugin.id}` as const;
  hush();
  usedTool(id);
  handToChat({ files: [], words, uses: { id } });
  sideHistory.open({ page: 'home' });
}

type OpenService = (id: string) => void;
/** `first`: rows of another making before them. */
function Services({ of, states, onOpen, first }: { of: readonly Service[]; states: ReadonlyMap<string, HostConnector> | null; onOpen: OpenService; first?: React.ReactNode }) {
  return <div className={css.services} data-library-services="">{first}{of.map((service) => <Row key={service.id} service={service} state={states?.get(service.id)} onOpen={onOpen} />)}</div>;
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
  const desktop = useLibraryPlace() === 'page';
  const look = `${page.button} ${main ? page.full : `${page.soft} ${page.small}`}`;
  if (waits) return <Waits state={state} cancel={cancel} />;
  if (joined && desktop) return <button type="button" className={look} data-service-use="" onClick={() => startChat(service)}>{t('homePage.use')}</button>;
  if (joined) return tell ? <button type="button" className={look} data-service-tell="" onClick={tell}>{t('filmLibrary.tell')}</button>
    : state?.connected && !main ? <span className={css.joined} title={t('assetDrawer.connectorConnected')}><Check size={15} aria-label={t('assetDrawer.connectorConnected')} /></span> : null;
  const again = t(state?.expired ? 'assetDrawer.connectorReconnect' : 'assetDrawer.connectorConnect');
  return <button type="button" className={look} disabled={busy} data-service-connect="" aria-label={`${again} ${service.title}`} onClick={connect}>{again}</button>;
}

const Row = React.memo(function Row({ service, state, onOpen }: { service: Service; state: HostConnector | undefined; onOpen: OpenService }) {
  const desk = useDesk();
  const gives = useGives();
  const joining = useJoining(service, state);
  const { id, title, summary, plugin } = service;
  const film = desk.place === 'film';
  return (
    <div className={css.service} data-library-service={id} data-joined={joining.joined ? '' : undefined}>
      <button type="button" className={css.whole} aria-label={title} title={joining.wrong || summary} onClick={() => { onOpen(id); desk.go({ kind: 'connector', at: '' }); }} />
      <span className={css.mark}><WorkbenchMark plugin={plugin} size={film ? 32 : 36} /></span>
      <span className={css.words}><b>{title}</b><small data-wrong={joining.wrong ? '' : undefined}>{joining.wrong || (!film && summary) || gives(service)}</small></span>
      <span className={css.act}><Act service={service} state={state} joining={joining} /></span>
    </div>
  );
});

/** One of them: what to say to use it, what it does, what it takes. */
function One({ service, onBack }: { service: Service; onBack: () => void }) {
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
        <WorkbenchMark plugin={plugin} size={desk.place === 'film' ? 44 : 48} />
        <span className={css.words}><b>{title}</b><small>{gives(service)}</small></span>
        <Act service={service} state={state} joining={joining} main />
      </header>
      {joining.wrong || state?.expired ? <p role="alert" className={css.wrong}>{joining.wrong || t(state?.key ? 'assetDrawer.connectorKeyExpired' : 'assetDrawer.connectorExpired').replaceAll('{name}', title)}
        {joining.wrong && state ? <ConnectorWebsite id={service.id} failure={state} /> : null}
        {state?.download ? <> <a href={state.download} target="_blank" rel="noreferrer">{t('assetDrawer.connectorDownload')}</a></> : null}</p> : null}
      {about.map((line) => <p key={line.text}>{line.lead ? <b>{line.lead}{line.lead.endsWith('：') ? '' : ' '}</b> : null}{line.text}</p>)}
      {says.length ? <>
        <h3>{t('libraryPage.conSay')}{joining.joined ? <small>{t('libraryPage.conSayNote')}</small> : null}</h3>
        <ul className={css.says}>{says.map((one) => (typeof one === 'string' ? { say: one, does: '' } : one)).map((one) => (
          <li key={one.say}><button type="button" disabled={!joining.joined} data-service-say="" onClick={() => desk.place === 'film' ? tellAgent(desk, one.say) : startChat(service, one.say)}><b>{one.say}</b>{one.does ? <small>{one.does}</small> : null}</button></li>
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
        <button type="button" className={`${page.button} ${page.soft} ${page.small}`} disabled={joining.busy} data-service-leave="" onClick={() => { joining.leave(); if (skill) onBack(); }}>{t(skill ? 'gallery.remove' : state?.connected || state?.expired ? 'assetDrawer.connectorDisconnect' : 'assetDrawer.manageOff')}</button>
        {off ? <span>{off}</span> : null}
      </footer> : null}
    </div>
  );
}

const wordsIn = (typed: string): string[] => typed.split(/\s+/).filter(Boolean);
const found = (list: readonly Service[], words: readonly string[], gives: (service: Service) => string): readonly Service[] =>
  list.filter((one) => answers(words, `${one.title} ${one.id} ${one.summary} ${gives(one)}`));
export function ConnectorsPage({ at = '' }: { at?: string }) {
  const t = useT();
  const { projectId, go } = useDesk();
  const place = useLibraryPlace();
  const all = useServices();
  const states = useConnectorStates();
  const gives = useGives();
  const query = React.useDeferredValue(queryCell.use()).trim();
  const part = partCell.use().connector ?? '';
  const film = place === 'film';
  const community = film ? null : communityItem(at);
  const [opened, setOpened] = React.useState<string | null>(null);
  const closeService = () => setOpened(null);
  const adding = addressCell.use();
  const browsers = useBrowsers();
  React.useEffect(() => () => addressCell.set(false, place), [place]);
  React.useEffect(() => setOpened(null), [query]);
  const used = all.filter((service) => inUse(service, states?.get(service.id)));
  const shelves = PURPOSES.map((purpose) => ({ purpose, list: all.filter((service) => service.purpose === purpose) }));
  const chip = query ? '' : part;
  const choose = (id: string) => {
    closeService();
    queryCell.set('');
    if (!film && (at === TOOL_PUBLISH || community !== null || id === COMMUNITY)) go({ kind: 'connector', at: id === COMMUNITY ? COMMUNITY : '' });
    if (id !== COMMUNITY) showPart('connector', id);
  };
  const columnWords = useColumnText();
  const chips: Chip[] = [
    { id: '', label: film ? t('libraryPage.everything') : columnWords('all_connector'), count: film ? undefined : all.length + browsers.length },
    ...(!film ? [{ id: 'on', label: t('libraryPage.con_on'), count: used.length + browsers.length }] : []),
    ...shelves.map(({ purpose, list }) => ({ id: purpose, label: t(`libraryPage.con_${purpose}`), count: film ? undefined : list.length })),
    ...(!film ? [{ id: COMMUNITY, label: columnWords('community') }] : []),
  ];
  /* Keep one row per service on the desktop, with those in use first. The film's shorter list previews each section. */
  const rows = query ? found(all, wordsIn(query), gives)
    : chip === 'on' ? used : chip ? shelves.find(({ purpose }) => purpose === chip)?.list ?? []
    : film ? null : [...used, ...all.filter((service) => !inUse(service, states?.get(service.id)))];
  const first = !query && (!chip || chip === 'on') ? browsers.map((one) => <BrowserRow key={one.id} browser={one} />) : [];

  const one = opened && (rows ?? all).find(({ id }) => id === opened);
  const dialogs = <><ConnectorKeyDialog /><AddConnectorDialog open={adding} onClose={() => addressCell.set(false)} onAdded={() => { sourcesApi.skills(projectId).catch(() => {}); }} /></>;
  const title = t('libraryKinds.connector');
  if (!film && at === TOOL_PUBLISH) return <><ToolPublication kind="connector" chips={chips} onChip={choose} />{dialogs}</>;
  if (community !== null) return <><ToolCommunity page="connectors" item={community} chips={chips} onChip={choose} />{dialogs}</>;
  if (one) return (
    <Frame at={`connector:${one.id}`} title={title} order={NONE} chips={film ? undefined : chips} chip={chip} onChip={choose}
      back={{ label: title, onBack: closeService }}>
      <One key={one.id} service={one} onBack={closeService} />{dialogs}
    </Frame>
  );
  return (
    <Frame at={`connector:${query ? 'search' : chip}`} title={title} say={t('libraryPage.connectorSay')} order={NONE}
      count={!film && rows ? rows.length + first.length : undefined} chips={film && query ? undefined : chips} chip={chip} onChip={choose}>
      {rows ? rows.length || first.length ? <Services onOpen={setOpened} of={rows} states={states} first={first} />
        : <Blank title={t(query ? 'libraryPage.conNone' : 'desktopNavigation.libEmptyHere')} /> : <>
        {used.length || first.length ? <><Section name={t('libraryPage.con_on')} /><Services onOpen={setOpened} of={used} states={states} first={first} /></> : null}
        {shelves.filter(({ list }) => list.length).map(({ purpose, list }) => (
          <React.Fragment key={purpose}>
            <Section name={t(`libraryPage.con_${purpose}`)} {...(list.length > 4 ? { more: list.length, onMore: () => choose(purpose) } : {})} />
            <Services onOpen={setOpened} of={list.slice(0, 4)} states={states} />
          </React.Fragment>
        ))}
      </>}
      {studioHost?.connectors?.add ? <div className={film ? page.own : css.add}><p>{t('libraryPage.conMissing')}</p>
        <button type="button" className={`${page.button} ${page.soft}`} data-add-connector-open="" onClick={() => addressCell.set(true)}><Plus size={14} />{t('libraryPage.conAdd')}</button></div> : null}
      {dialogs}
    </Frame>
  );
}
