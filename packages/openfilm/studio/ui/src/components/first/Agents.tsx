/**
 * Which AI makes the films: OpenFilm's own, those found on this computer, or one with a key of one's own. A press picks
 * one; going on sees that it can be used, which is when one is asked to sign in or to fill in the key, and goes on by
 * itself once that is done.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import type { HostAgent, HostAgentId } from '@/lib/host';
import { studioHost } from '@/lib/host';
import { useProviders } from '@/lib/providers';
import { BrandLogo } from '../BrandLogo';
import { AgentMark, OwnModelForm, useHostAgents } from '../settings/AgentsSection';
import css from './first.module.css';

interface Row { id: HostAgentId; name: string; say: string }
export interface Picking {
  rows: readonly Row[];
  /** it is still being looked what there is on this computer */
  looking: boolean;
  picked: HostAgentId;
  pick: (id: HostAgentId) => void;
  move: (by: 1 | -1) => void;
  go: () => void;
  /** the one that waits to be signed in to */
  waiting: HostAgentId | null;
  stop: () => void;
  error: string;
  /** the key is being filled in */
  form: boolean;
  /** done with it: on, when a key is there */
  leaveForm: () => void;
  /** back to the choice */
  closeForm: () => void;
  keys: HostAgent | undefined;
}

/** Found here, with what may still be missing of it: an agent that cannot be started is not offered. */
const FOUND: ReadonlySet<HostAgent['status']> = new Set(['ready', 'off', 'sign-in', 'waiting']);
/** What is known of a sign-in that ended comes a moment after its end (ms). */
const SETTLES = 1500;

export function usePicking(onDone: () => void): Picking {
  const t = useT();
  const agents = useHostAgents();
  const { state, signIn, cancelSignIn } = useProviders();
  const own = state?.providers.find((one) => one.id === 'openfilm');
  const signedIn = Boolean(own?.source && !own.connectionError);
  const signing = state?.signingIn?.provider === 'openfilm';
  const refused = state?.signingIn?.errorFor === 'openfilm' ? state.signingIn.error ?? '' : '';
  const [chosen, setChosen] = React.useState<HostAgentId | null>(null);
  const [waiting, setWaiting] = React.useState<HostAgentId | null>(null);
  const [error, setError] = React.useState('');
  const [form, setForm] = React.useState(false);

  const statusOf = (id: HostAgentId) => agents?.find((one) => one.id === id)?.status;
  const ready = (id: HostAgentId) => (id === 'openfilm' ? signedIn : statusOf(id) === 'ready');
  const rows: Row[] = [
    { id: 'openfilm', name: 'OpenFilm', say: t(signedIn ? 'firstTime.agent_openfilmIn' : 'firstTime.agent_openfilm') },
    ...(agents ?? []).filter((one) => one.id !== 'openfilm' && one.id !== 'byok' && FOUND.has(one.status) && !one.problem)
      .map((one) => ({ id: one.id, name: one.name, say: t(one.status === 'sign-in' ? 'firstTime.agent_signIn' : 'firstTime.agent_found') })),
    { id: 'byok', name: t('firstTime.ownKey'), say: t(ready('byok') ? 'firstTime.agent_keyIn' : 'firstTime.agent_key') },
  ];
  /* until one is picked: the one the chat works with, else one that is ready, else ours */
  const usual = studioHost?.firstTime?.agent();
  const picked = rows.find((one) => one.id === chosen)?.id ?? rows.find((one) => one.id === usual && ready(one.id))?.id ?? rows.find((one) => ready(one.id))?.id ?? 'openfilm';

  const pick = (id: HostAgentId) => { if (waiting) return; setError(''); setChosen(id); };
  const done = (id: HostAgentId) => { studioHost?.firstTime?.pick(id); setWaiting(null); setForm(false); onDone(); };
  const failed = (why = '') => { setWaiting(null); setError(why || t('firstTime.notSignedIn')); };
  const go = () => {
    if (waiting) return;
    setError('');
    setChosen(picked);
    if (ready(picked)) { done(picked); return; }
    if (picked === 'byok') { setForm(true); return; }
    setWaiting(picked);
    if (picked === 'openfilm') void signIn('openfilm');
    else void studioHost?.agents?.connect(picked).then((answer) => { if (!answer.ok) failed(answer.error); }, () => failed());
  };
  const stop = () => {
    if (!waiting) return;
    if (waiting === 'openfilm') void cancelSignIn('openfilm'); else void studioHost?.agents?.cancelSignIn?.(waiting);
    setWaiting(null);
  };

  /* signed in: on by itself. Begun and over without that: said, and one can try again */
  const busy = waiting === 'openfilm' ? signing : waiting !== null && statusOf(waiting) === 'waiting';
  const began = React.useRef(false);
  React.useEffect(() => {
    if (!waiting) { began.current = false; return undefined; }
    if (ready(waiting)) { done(waiting); return undefined; }
    if (busy) { began.current = true; return undefined; }
    if (waiting === 'openfilm' && refused) { failed(refused); return undefined; }
    if (!began.current) return undefined;
    const timer = window.setTimeout(() => failed(), SETTLES);
    return () => window.clearTimeout(timer);
  }, [waiting, busy, refused, signedIn, agents]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    rows, picked, pick, go, waiting, stop, error, form,
    looking: !agents || agents.some((one) => one.status === 'checking'),
    move: (by) => { const next = rows[Math.min(rows.length - 1, Math.max(0, rows.findIndex((one) => one.id === picked) + by))]; if (next) pick(next.id); },
    /* closed, whether with a key kept or without: which of the two is asked of the app */
    leaveForm: () => { void studioHost?.agents?.list().then((list) => { if (list.some((one) => one.id === 'byok' && one.status === 'ready')) done('byok'); else setForm(false); }, () => setForm(false)); },
    closeForm: () => setForm(false),
    keys: agents?.find((one) => one.id === 'byok'),
  };
}

export function Agents({ rows, looking, picked, pick, waiting, error, form, leaveForm, keys }: Picking) {
  const t = useT();
  return <>
    <h1>{t(form ? 'firstTime.ownKey' : 'firstTime.agent')}</h1>
    <p>{t(form ? 'firstTime.agent_key' : 'firstTime.agentSay')}</p>
    {form ? <div className={css.form} data-first-form=""><OwnModelForm models={keys?.byok?.models ?? []} onDone={leaveForm} /></div> : (
      <div role="radiogroup" aria-label={t('firstTime.agent')} className={css.agents} data-waiting={waiting ? '' : undefined}>
        {rows.map((one) => (
          <button key={one.id} type="button" role="radio" aria-checked={picked === one.id} tabIndex={picked === one.id ? 0 : -1} data-first-agent={one.id}
            disabled={waiting !== null && waiting !== one.id} onClick={() => pick(one.id)}>
            <i>{one.id === 'openfilm' ? <BrandLogo size={21} /> : <AgentMark id={one.id} size={21} />}</i>
            <span><b>{one.name}</b><small>{waiting === one.id ? t(one.id === 'openfilm' ? 'firstTime.waitBrowser' : 'firstTime.waitWindow') : one.say}</small></span>
            <u />
          </button>
        ))}
      </div>
    )}
    {error ? <p role="alert" className={css.failed}>{error}</p> : looking && !form ? <small role="status">{t('firstTime.looking')}</small> : null}
  </>;
}
