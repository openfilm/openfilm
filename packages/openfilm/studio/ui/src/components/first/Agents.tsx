/** Use the same live roster as Settings. The welcome screen never runs an installer. */
import * as React from 'react';
import { useT } from '@/i18n';
import { firstReadyLocalAgent, welcomeAgentOrder } from '@/lib/agent-row';
import type { HostAgent, HostAgentId } from '@/lib/host';
import { studioHost } from '@/lib/host';
import { useProviders } from '@/lib/providers';
import { OwnModelForm } from '../settings/AgentsSection';
import css from './first.module.css';

export interface Row {
  id: HostAgentId;
  name: string;
  say: string;
  status: HostAgent['status'];
  next: 'use' | 'signIn' | 'connect' | 'key' | 'install' | 'setup' | 'wait' | 'unavailable';
  page?: string;
}
export interface Picking {
  rows: readonly Row[];
  picked: HostAgentId;
  selected: Row;
  looking: boolean;
  disabled: boolean;
  action: string;
  pick: (id: HostAgentId) => void;
  move: (by: number) => void;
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

/** Missing, disabled and already connected agents are different choices. */
function localChoice(agent: HostAgent, t: ReturnType<typeof useT>): Row {
  const { id, name, status, install } = agent;
  const row = { id, name, status };
  if (agent.problem) return { ...row, status: 'unavailable', next: 'unavailable', say: t('settings.agents.hintUnusable') };
  switch (status) {
    case 'ready':
      return { ...row, next: 'use', say: t('firstTime.agent_found') };
    case 'off':
      return { ...row, next: 'connect', say: t('settings.agents.available') };
    case 'sign-in':
      return { ...row, next: 'signIn', say: t('firstTime.agent_signIn') };
    case 'waiting':
      return { ...row, next: 'wait', say: t('firstTime.waitWindow') };
    case 'checking':
      return { ...row, next: 'wait', say: t('settings.agents.checking') };
    case 'missing': {
      if (agent.installing) return { ...row, next: 'wait', say: t('settings.agents.installing') };
      if (agent.setupRequired === 'code-tab' && studioHost?.agents?.openSetup) {
        return { ...row, next: 'setup', say: t('settings.agents.claudeSetup') };
      }
      if (!install || !/^https:\/\//.test(install)) return { ...row, next: 'unavailable', say: t('settings.agents.missing') };
      const say = agent.app ? t('settings.agents.appOnly').replace('{app}', agent.app).replaceAll('{name}', name) : t('firstTime.agent_missing');
      return { ...row, next: 'install', say, page: install };
    }
    default:
      return { ...row, next: 'unavailable', say: t('settings.agents.unavailable') };
  }
}

const verbs = {
  use: 'firstTime.useAgent', connect: 'firstTime.connectAgent', signIn: 'firstTime.signInAgent',
  key: 'firstTime.setKey', install: 'firstTime.installAgent', setup: 'settings.agents.openClaude',
  wait: 'settings.agents.checking', unavailable: 'settings.agents.connect',
} as const;

/** What is known of a sign-in that ended comes a moment after its end (ms). */
const SETTLES = 1500;

/** Only a check ahead of the first usable local agent can still change the default. */
function checkingDefault(agents: HostAgent[] | null, preferred?: HostAgentId) {
  if (!agents) return true;
  for (const agent of agents) {
    if (agent.id === preferred) return false;
    if (agent.id !== 'openfilm' && agent.shown && agent.status === 'checking') return true;
  }
  return false;
}

export function usePicking(agents: HostAgent[] | null, onDone: () => void): Picking {
  const t = useT();
  const { state, signIn, cancelSignIn, problem, problemFor } = useProviders();
  const own = state?.providers.find((one) => one.id === 'openfilm');
  const signedIn = Boolean(own?.source && !own.connectionError);
  const signing = state?.signingIn?.provider === 'openfilm';
  const refused = state?.signingIn?.errorFor === 'openfilm' ? state.signingIn.error ?? '' : '';
  const [chosen, setChosen] = React.useState<HostAgentId | null>(null);
  const [waiting, setWaiting] = React.useState<HostAgentId | null>(null);
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState('');
  const [form, setForm] = React.useState<number | null>(null);
  /* A stopped attempt may still answer after a retry. Browser requests also write to the same provider
     snapshot, so finish cancelling one before opening the next. */
  const attempt = React.useRef(0);
  const browser = React.useRef(Promise.resolve());
  React.useEffect(() => () => { attempt.current++; }, []);

  const cloud = agents?.find((one) => one.id === 'openfilm');
  const keys = agents?.find((one) => one.id === 'byok');
  // The provider reports a fresh login before the desktop's next account poll.
  const cloudStatus = cloud?.shown === false ? 'off' : cloud?.status ?? (signedIn ? 'ready' : 'sign-in');
  const reconnect = cloudStatus === 'off' || cloudStatus === 'offline' || cloudStatus === 'unavailable';
  const cloudReady = !reconnect && (cloudStatus === 'ready' || signedIn);
  const openfilm: Row = {
    id: 'openfilm', name: 'OpenFilm', status: cloudReady ? 'ready' : cloudStatus,
    say: t(reconnect ? `settings.agents.${cloudStatus}` : cloudReady ? 'firstTime.agent_openfilmIn' : 'firstTime.agent_openfilm'),
    next: reconnect ? 'connect' : cloudReady ? 'use' : 'signIn',
  };
  const configured = keys?.status === 'ready' || (keys?.status === 'off' && !!keys.byok?.models.length);
  const byok: Row = {
    id: 'byok', name: t('firstTime.ownKey'), status: keys?.status ?? 'key',
    say: t(configured ? 'firstTime.agent_keyIn' : 'firstTime.agent_key'),
    next: !configured ? 'key' : keys?.status === 'off' || keys?.shown === false ? 'connect' : 'use',
  };
  const others = (agents ?? []).filter((one) => one.id !== 'openfilm' && one.id !== 'byok').map((one) => localChoice(one, t));
  const rows = [openfilm, byok, ...others].sort(welcomeAgentOrder);
  /* A click or arrow key takes precedence over later discovery results. */
  const preferred = chosen ?? firstReadyLocalAgent(agents);
  const selected = rows.find((one) => one.id === preferred) ?? openfilm;
  const picked = selected.id;
  // Opening immediately can beat the first scan. Never flash an interim sign-in action
  // or hold up a manual selection if a local program takes too long to answer.
  const [settled, setSettled] = React.useState(false);
  const looking = !settled && !chosen && (checkingDefault(agents, preferred) || (!preferred && !cloudReady && cloudStatus === 'checking'));
  React.useEffect(() => {
    if (settled) return;
    if (!looking) { setSettled(true); return; }
    const timer = window.setTimeout(() => setSettled(true), 1500);
    return () => window.clearTimeout(timer);
  }, [looking, settled]);
  const action = t(verbs[selected.next]).replace('{name}', selected.name);
  const disabled = looking || waiting !== null || selected.next === 'wait' || selected.next === 'unavailable';

  const pick = (id: HostAgentId) => { if (waiting) return; attempt.current++; setError(''); setChosen(id); };
  const closeForm = () => { attempt.current++; setForm(null); };
  const done = (id: HostAgentId) => { studioHost?.firstTime?.pick(id); setWaiting(null); closeForm(); onDone(); };
  const failed = (why = '') => { setWaiting(null); setError(why || t('firstTime.notSignedIn')); };
  const go = () => {
    if (disabled || form !== null) return;
    setError('');
    setChosen(picked);
    if (selected.next === 'use') { done(picked); return; }
    if (selected.next === 'install') {
      if (selected.page) window.open(selected.page, '_blank', 'noopener,noreferrer');
      return;
    }
    const turn = ++attempt.current;
    if (selected.next === 'setup') {
      void studioHost?.agents?.openSetup?.(picked).then((result) => {
        if (turn === attempt.current && !result.ok) setError(result.error || t('settings.agents.failed'));
      }, () => { if (turn === attempt.current) setError(t('settings.agents.failed')); });
      return;
    }
    if (selected.next === 'key') { setForm(turn); return; }
    setWaiting(picked);
    setOpening(true);
    const start = async () => {
      if (turn !== attempt.current) return;
      try {
        if (picked === 'openfilm' && selected.next === 'signIn') await signIn('openfilm');
        else {
          const answer = await studioHost?.agents?.connect(picked);
          if (!answer?.ok) throw new Error(answer?.error);
        }
        if (turn === attempt.current) setOpening(false);
      } catch (error) {
        if (turn === attempt.current) failed(error instanceof Error ? error.message : '');
      }
    };
    if (picked === 'openfilm') browser.current = browser.current.then(start);
    else void start();
  };
  const stop = () => {
    if (!waiting) return;
    attempt.current++;
    if (waiting === 'openfilm') browser.current = Promise.allSettled([browser.current, cancelSignIn('openfilm')]).then(() => {});
    else void studioHost?.agents?.cancelSignIn?.(waiting).catch(() => {});
    setWaiting(null);
  };

  /* Wait for this request before reading an error left by the last one. A rejected request can end
     without the provider ever reporting a pending sign-in. */
  const pending = agents?.find((one) => one.id === waiting);
  const busy = (waiting === 'openfilm' && signing) || pending?.status === 'waiting' || pending?.status === 'checking';
  const connected = waiting !== null && rows.some((row) => row.id === waiting && row.next === 'use');
  const failure = waiting === 'openfilm' ? (problemFor === 'openfilm' && problem) || refused : '';
  React.useEffect(() => {
    if (!waiting || opening) return undefined;
    if (connected) { done(waiting); return undefined; }
    if (failure) { failed(failure); return undefined; }
    if (busy) return undefined;
    const turn = attempt.current;
    const timer = window.setTimeout(() => { if (turn === attempt.current) failed(); }, SETTLES);
    return () => window.clearTimeout(timer);
  }, [waiting, opening, connected, busy, failure]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    rows, picked, selected, looking, action, disabled, pick, go, waiting, stop, error, form: form !== null,
    move: (by) => { const next = rows[Math.min(rows.length - 1, Math.max(0, rows.findIndex((one) => one.id === picked) + by))]; if (next) pick(next.id); },
    /* closed, whether with a key kept or without: which of the two is asked of the app */
    leaveForm: async () => {
      if (form !== attempt.current) return;
      const list = await studioHost?.agents?.list().catch(() => []);
      if (form !== attempt.current) return;
      if (list?.some((one) => one.id === 'byok' && one.status === 'ready')) done('byok');
      else closeForm();
    },
    closeForm,
    keys,
  };
}

export function KeyForm({ keys, leaveForm }: Picking) {
  return <div className={css.form} data-first-form=""><OwnModelForm compact models={keys?.byok?.models ?? []} onDone={leaveForm} /></div>;
}
