/** A skill or a connector opened, in the window of all the tools: what it makes or how it is talked to, what it needs, what is known of it. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { sourcesApi } from '@/lib/project-sources';
import { CommentsSection } from '../../library/WorkComments';
import { connectorFailure, ConnectorWebsite } from '../../library/ConnectorFailure';
import { fillIn } from '../../library-page/words';
import type { Hearing } from '../hearing';
import { ThingIcon, madeBy, pointsOf, type Thing } from '../things';
import { connects } from '../use-thing';
import { ActButton, Needs, OwnButtons } from './bits';
import { skillOf, type Doing, type SkillPart } from './do';
import { Preview, saidOf } from './Preview';
import { isHere } from './shared';
import { makerName, warningOf } from './ToolSide';
import type { Tools } from './use-tools';
import bits from './bits.module.css';
import css from './ToolPage.module.css';

const Text = React.lazy(() => import('../../SkillPage').then(({ InstructionsView }) => ({ default: InstructionsView })));
const Versions = React.lazy(() => import('../../SkillPage').then(({ VersionsSection }) => ({ default: VersionsSection })));

function Instructions({ uid }: { uid: string }) {
  const [read, setRead] = React.useState<Awaited<ReturnType<typeof sourcesApi.skillText>> | null>(null);
  React.useEffect(() => { let live = true; setRead(null); void sourcesApi.skillText(uid, null).then((said) => { if (live) setRead(said); }, () => { if (live) setRead({ text: '', files: [], more: 0 }); }); return () => { live = false; }; }, [uid]);
  return <Text read={read} />;
}

export function ToolPage({ thing, part, onPart, tools, doing, hearing, publish, own }: { thing: Thing; /** come to from among one's own, where it is turned off and uninstalled */ own?: boolean; part: SkillPart | undefined; onPart: (part: SkillPart) => void; tools: Tools; doing: Doing; hearing: Hearing; /** how one's own stands in the Community, and its button */ publish?: React.ReactNode }) {
  const t = useT(), language = useLanguage();
  const skill = skillOf(thing), who = madeBy(thing), connector = thing.kind === 'connector', state = tools.stateOf(thing), act = doing.act(thing), newer = doing.newer(thing);
  const said = saidOf(thing, language), warning = warningOf(thing, tools, doing, t), installs = tools.installs(thing), service = connector && connects(thing);
  const shown = thing.kind === 'connector' ? thing.plugin.showcase?.highlights : undefined, points = shown?.[language] ?? shown?.en ?? pointsOf(thing, language);
  /* the skill one of OpenFilm's own works by, where it is published, is what is commented on */
  const about = skill ?? (thing.kind === 'scene' ? thing.skill : undefined);
  const parts: SkillPart[] = !about ? [] : [
    ...(about.source === 'official' && !connector ? ['comments' as const] : []),
    ...(about.source === 'official' && !about.core && isHere(thing) && about.installed !== false ? ['versions' as const] : []),
    ...(connector ? [] : ['text' as const]),
  ];
  const at = part && parts.includes(part) ? part : parts[0];
  const local = state?.local || state?.here;
  const login = !service ? 'here' : local ? 'open' : state?.key || state?.asks?.length ? 'key' : state?.open ? 'open' : 'in';
  const how = !service ? [] : local
    ? (state.here ? ['connectorHereStep1', 'connectorHereStep2'] : ['connectorLocalStep1', 'connectorLocalStep2']).map((key) => t(`assetDrawer.${key}`))
    : (login === 'key' ? ['key_1', 'key_2', 'key_3'] : login === 'open' ? ['open_1', 'open_2'] : ['in_1', 'in_2']).map((key) => t(`homeTools.step_${key}`));
  const localDetails = connector && local && (thing.plugin.details?.[language] ?? thing.plugin.details?.en);
  const facts: [string, string][] = ([
    ['maker', makerName(thing, t)],
    ['version', state?.version ?? (who === 'openfilm' ? '' : skill?.version ?? '')],
    ['many', installs ? fillIn(t('homeTools.times'), { n: installs.toLocaleString(language) }) : ''],
    ['sort', connector ? t(`libraryPage.con_${tools.purposeOf(thing)}`) : t(`assetDrawer.skillCat_${tools.sortOf(thing)}`)],
    connector ? ['login', t(`homeTools.login_${login}`)] : ['scripts', about?.scripts ? fillIn(t('homeTools.withScripts'), { n: about.scripts }) : t('homeTools.noScripts')],
  ] satisfies [string, string][]).filter(([, fact]) => fact);
  const tell = (lines: typeof said) => <div className={css.says}>{lines.slice(0, 4).map(({ say, does }) => <button key={say} type="button" data-say="" disabled={thing.kind !== 'scene' && act.what !== 'use'} onClick={() => doing.use(thing, say)}>{say}{does ? <small>{does}</small> : null}</button>)}</div>;
  return (
    <div className={css.page} data-tool-page={thing.id}>
      <div className={css.head}>
        {connector ? <ThingIcon thing={thing} size={60} /> : null}
        <div><h3>{thing.name}</h3><p title={thing.said ?? thing.gist}>{connector ? thing.said ?? thing.gist : thing.gist}</p></div>
        <div>
          {newer && !newer.needsOpenFilm && act.what === 'use' ? <button type="button" className={bits.second} data-round="" data-act="update" onClick={() => doing.update(thing)}>{t('homeTools.update')}</button> : null}
          {publish}
          {own && tools.mine(thing) ? <OwnButtons thing={thing} doing={doing} on={tools.on(thing)} round /> : null}
          {state?.signingIn || doing.going(thing) === 'connecting' ? <button type="button" className={bits.second} data-round="" onClick={() => doing.cancel(thing)}>{t('homeTools.cancel')}</button> : null}
          <ActButton thing={thing} doing={doing} round />
        </div>
      </div>
      {state?.unavailableStatus && !state.connected && !state.signingIn ? (
        <p role="alert" className={css.warning}>{connectorFailure(t, thing.name, state)}<ConnectorWebsite id={state.id} failure={state} /></p>
      ) : warning ? <p className={css.warning}>{warning}</p> : newer?.notes ? <p className={css.fresh}>{fillIn(t('gallery.verNotes'), { version: newer.version, notes: newer.notes })}</p> : null}
      <div className={css.top}>
        <div className={css.seen}><Preview key={thing.id} thing={thing} tools={tools} hearing={hearing} /></div>
        <div className={css.beside}>
          {localDetails ? <section><h4>{t(state?.connected ? 'homeTools.isConnected' : 'assetDrawer.connectorHow')}</h4>
            {localDetails.split(/\n+/).filter(Boolean).map((line) => <p key={line}>{line}</p>)}
          </section> : connector ? state?.connected ? (
            <section><h4>{t('homeTools.isConnected')}</h4><p>{fillIn(t('homeTools.connectedNote'), { name: thing.name })}</p></section>
          ) : how.length ? <section><h4>{t(local ? 'assetDrawer.connectorHow' : 'homeTools.howTo')}</h4><ol>{how.map((step) => <li key={step}>{fillIn(step, { name: thing.name })}</li>)}</ol></section>
            : thing.kind === 'connector' && skill?.needs ? <section><h4>{t('homeTools.needs')}</h4><p>{skill.needs[language] ?? skill.needs.en}</p></section> : null
            : <>
              {thing.kind === 'scene' ? <section className={css.needs}><h4>{t('homeTools.needs')}</h4><Needs thing={thing} /></section> : skill?.needs ? <section><h4>{t('homeTools.needs')}</h4><p>{skill.needs[language] ?? skill.needs.en}</p></section> : null}
              {said.length ? <section><h4>{t('homeTools.canSay')}</h4>{tell(said)}</section> : null}
            </>}
        </div>
      </div>
      <dl className={css.facts}>{facts.map(([name, fact]) => <div key={name}><dt>{t(`homeTools.fact_${name}`)}</dt><dd title={fact}>{fact}</dd></div>)}</dl>
      {points.length ? <section className={css.can}><h4>{t('homeTools.canDo')}</h4><div>{points.map((point) => <p key={point.title}><b>{point.title}</b>{point.text}</p>)}</div></section> : null}
      {connector && said.length ? <section className={css.can}><h4>{t('homeTools.canSay')}</h4>{tell(said)}</section> : null}
      {connector && state?.tools?.length ? <section className={css.can}><h4>{t('homeTools.itsTools')}</h4><div>{state.tools.map((tool) => <p key={tool.name}><b>{tool.title ?? tool.name}</b>{tool.description}</p>)}</div></section> : null}
      {about && at ? <>
        <div className={css.parts} role="tablist">{parts.map((one) => <button key={one} type="button" role="tab" aria-selected={one === at} data-part={one} onClick={() => onPart(one)}>{t(`homeTools.part_${one}`)}</button>)}</div>
        <React.Suspense fallback={null}>
          {at === 'comments' ? <CommentsSection key={about.uid} entry={`skill:${about.uid.toLowerCase()}`} inTab /> : at === 'versions' ? <Versions skill={about} onChanged={() => {}} /> : <Instructions uid={about.uid} />}
        </React.Suspense>
      </> : null}
    </div>
  );
}
