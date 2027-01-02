/**
 * Settings → Agents, inside an app that has a chat (lib/host.ts `agents`): the agents its chat can use, each connected
 * or not and shown in the chat's menu or not.
 *
 * Codex, Claude Code and the others are the person's own programs, on the account signed in on the computer:
 * connecting opens their own sign-in only when they are signed out (the app waits for it), disconnecting only stops
 * the app using them, and connecting again uses the account signed in then. Switch account signs one out with its own
 * command and opens its sign-in (the person agrees first); one without such a command says where it switches (its
 * maker's app, or the agent itself), and Done reconnects it. A row says whose account it is when the agent tells it,
 * and Codex's what is left of its plan. Codex and Claude Code
 * are always listed under the person's agents, with the person's own key; the others there once switched on (connecting
 * one does), else under "More agents", with where to get them when they are not installed. The person's own key is on a service of theirs, with a model that reads pictures (the agent looks at its own frames).
 *
 * One not found, or one disconnected, can be pointed at: connection help opens the system's folder dialog, and the
 * app finds and tries its connection program before using it (Find automatically goes back). An app with a bundled
 * agent resolves to that agent. Connection actions stay beside the visibility switch. One not found that
 * has an official installer is installed from here: Install shows the exact command, which runs in a terminal window
 * once the person agrees; the row says when only the maker's desktop app is here.
 *
 * Under a connected agent: the MCP servers the person added to it themselves, each off in the app until let in
 * (its maker's own are always on). Skills are managed in Community.
 */
import React from 'react';
import { Check, CircleHelp, Download, ExternalLink, KeyRound, Loader2, Plus, RefreshCw, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { BYOK_EFFORTS, studioHost, type HostAgent, type HostAgentDiagnosis, type HostAgentId, type HostAgentUsage, type HostByokEffort, type HostByokEffortLevel, type HostByokFormat, type HostOwnModel } from '@/lib/host';
import { parseContextLength } from '@/lib/context-length';
import { useKeepsakeScope } from '@/lib/keepsakes';
import { PROVIDER_SITES } from '@/lib/providers';
import { accountOrg, maskedAgentEmail, missingActions, ownModelError, ownNetwork, switchOffer } from '@/lib/agent-row';

/** The words under an agent waiting for its sign-in, for those whose sign-in needs more than the usual hint. */
const WAITING_HINTS: Partial<Record<HostAgentId, string>> = {
  minimax: 'settings.agents.waitingHintMinimax',
  codebuddy: 'settings.agents.waitingHintCodebuddy',
  doubao: 'settings.agents.waitingHintDoubao',
};
import { ProviderMark } from './ProviderMark';
import { agentMark } from '@/lib/provider-marks';
import { SettingsSelect } from './SettingsSelect';
import { SettingsButton, SettingsField, SettingsGroup, SettingsInset, SettingsItem, SettingsLinkButton, SettingsPage, SettingsStatus, SettingsSwitch, settingsError, underMark } from './ui';
import { AgentConnectionHelp } from './AgentConnectionHelp';
import { OpenFilmAgentDialog } from './OpenFilmAgentDialog';

/** What the app knows of the agents, as it changes; null: not said yet. */
export function useHostAgents(): HostAgent[] | null {
  const [agents, setAgents] = React.useState<HostAgent[] | null>(null);
  React.useEffect(() => {
    const host = studioHost?.agents;
    if (!host) return undefined;
    let live = true;
    let revision = 0;
    const read = (ask: () => Promise<HostAgent[]>) => {
      const started = revision;
      void ask().then((list) => { if (live && revision === started) setAgents(list); }).catch(() => {});
    };
    const stop = host.onChange((list) => { revision++; if (live) setAgents(list); });
    read(() => host.list());
    /* a sign-in finished in Terminal: coming back is the moment to look again */
    const onFocus = () => read(() => host.list());
    window.addEventListener('focus', onFocus);
    return () => { live = false; stop(); window.removeEventListener('focus', onFocus); };
  }, []);
  return agents;
}

/** The person's own agents (the app's AGENTS), in the roster's order. */
const OWN: readonly HostAgentId[] = ['codex', 'claude', 'copilot', 'cursor', 'opencode', 'codebuddy', 'qwen', 'kimi', 'minimax', 'deepseek', 'antigravity',
  'qoder', 'grok', 'kiro', 'mimo', 'devin', 'muse', 'hermes', 'doubao', 'zcode', 'atomcode'];
const MORE_ORDER: Partial<Record<HostAgentId, number>> = { antigravity: 0, deepseek: 1 };
/** whose maker's mark is its company's */
export function AgentMark({ id, size = 20 }: { id: HostAgentId; size?: number }) {
  return id === 'byok' ? <KeyRound size={size - 1} /> : <ProviderMark id={agentMark(id)} size={size} />;
}

/** Codex reports its account and plan together. A reconnect can change both while status stays ready. */
function useCodexUsage(agents: HostAgent[] | null): HostAgentUsage | null | undefined {
  const agent = agents?.find((a) => a.id === 'codex');
  const email = agent?.account?.email?.trim().toLowerCase();
  const method = agent?.account?.method;
  const connection = agent?.status === 'ready' && method !== 'api-key'
    ? JSON.stringify([agent.configurationRevision, method, email, agent.path]) : null;
  const [report, setReport] = React.useState<{ connection: string; value: HostAgentUsage | null }>();
  React.useEffect(() => {
    const ask = studioHost?.agents?.usage;
    if (!ask || !connection) { setReport(undefined); return; }
    let latest = 0;
    const read = async (fresh: boolean) => {
      const request = ++latest;
      const value = await ask('codex', fresh).catch(() => null);
      if (request === latest) setReport({ connection, value });
    };
    void read(true);
    const onFocus = () => void read(false);
    window.addEventListener('focus', onFocus);
    return () => { latest++; window.removeEventListener('focus', onFocus); };
  }, [connection]);
  if (!connection) return null;
  if (report?.connection !== connection) return undefined;
  const reportedEmail = report.value?.account?.email?.trim().toLowerCase();
  return email && reportedEmail && reportedEmail !== email ? null : report.value;
}

/** One window of a plan: what it is, a bar of its share used, and when it resets. */
function UsageBar({ window: w }: { window: HostAgentUsage['windows'][number] }) {
  const t = useT();
  const language = useLanguage();
  const label = w.kind === 'five_hour' ? t('settings.agents.usageFiveHour')
    : w.kind === 'seven_day' ? t('settings.agents.usageWeek')
    : t('settings.agents.usageWindow').replace('{hours}', String(Math.round((w.minutes ?? 0) / 60)));
  const used = Math.round(w.usedPercent);
  const resets = (() => {
    if (w.resetsAt == null) return null;
    const minutes = Math.max(0, Math.round((w.resetsAt - Date.now()) / 60_000));
    const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
    const when = minutes < 60 ? rtf.format(minutes, 'minute') : minutes < 48 * 60 ? rtf.format(Math.round(minutes / 60), 'hour') : rtf.format(Math.round(minutes / 1440), 'day');
    return t('settings.agents.usageResets').replace('{time}', when);
  })();
  return (
    <div className="flex items-center gap-3 text-[12px]">
      <span className="w-[76px] shrink-0 text-[var(--text-muted)]">{label}</span>
      <div className="h-1 min-w-[80px] flex-1 overflow-hidden rounded-full bg-[var(--bg-field)]" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${used >= 90 ? 'bg-[var(--err)]' : 'bg-[var(--text)]'}`} style={{ width: `${Math.max(used, 1.5)}%` }} />
      </div>
      <span className="w-[84px] shrink-0 whitespace-nowrap text-right tabular-nums text-[var(--text)]">{t('settings.agents.usageUsed').replace('{percent}', String(used))}</span>
      <span className="w-[120px] shrink-0 truncate text-[var(--text-faint)]">{resets ?? ''}</span>
    </div>
  );
}

export function AgentsSection() {
  const t = useT();
  const signedIn = Boolean(useKeepsakeScope());
  const agents = useHostAgents();
  const codexUsage = useCodexUsage(agents);
  const host = studioHost?.agents;
  const [busy, setBusy] = React.useState<HostAgentId | null>(null);
  const [error, setError] = React.useState<{ id: HostAgentId; text: string } | null>(null);
  const [help, setHelp] = React.useState<HostAgentId | null>(null);
  const [notice, setNotice] = React.useState<{ id: HostAgentId; text: string } | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [refreshError, setRefreshError] = React.useState<string | null>(null);
  const [keyOpen, setKeyOpen] = React.useState(false);
  const [openfilmOpen, setOpenfilmOpen] = React.useState(false);
  const [diagnosis, setDiagnosis] = React.useState<{ id: HostAgentId; report: HostAgentDiagnosis | null; checking?: boolean; copied?: boolean } | null>(null);
  /* the agent whose installer the person is asked about */
  const [confirming, setConfirming] = React.useState<HostAgentId | null>(null);
  /* the agent whose account the person is switching: asked first, or told where it switches */
  const [switching, setSwitching] = React.useState<HostAgentId | null>(null);
  if (!host) return null;
  // The OpenFilm model can be ready with an environment key alone, or while sign-out propagates.
  const offerSwitch = (agent: HostAgent) => agent.id === 'openfilm' && !signedIn ? null
    : switchOffer(agent, { switchAccount: Boolean(host.switchAccount) });
  const refreshAgents = () => {
    setRefreshing(true);
    setRefreshError(null);
    setError(null);
    setNotice(null);
    setDiagnosis(null);
    void (host.refresh ? host.refresh() : host.list())
      .catch((e: unknown) => setRefreshError(e instanceof Error ? e.message : String(e)))
      .finally(() => setRefreshing(false));
  };
  const checkUpdates = async () => {
    setCheckingUpdates(true); setRefreshError(null);
    try { await host.checkUpdates?.(); }
    catch (e) { setRefreshError(e instanceof Error ? e.message : String(e)); }
    finally { setCheckingUpdates(false); }
  };

  const act = (id: HostAgentId, run: () => Promise<{ ok?: boolean; error?: string } | unknown>) => {
    setBusy(id);
    setError(null);
    setNotice(null);
    const failed = (text: string) => { setError({ id, text }); if (OWN.includes(id)) setHelp(id); };
    void run()
      .then((r) => { const res = r as { ok?: boolean; error?: string } | undefined; if (res && res.ok === false) failed(res.error ?? t('settings.agents.failed')); })
      .catch((e: unknown) => failed(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(null));
  };

  /* find and try the connection program in the chosen installation folder; cancelling says nothing */
  const locate = (agent: HostAgent) => act(agent.id, async () => {
    const r = await host.locate!(agent.id, { title: t('settings.agents.locateFolderTitle').replace('{name}', agent.name), button: t('settings.agents.locateButton'), kind: 'folder' });
    if (r.ok) setDiagnosis(null);
    if (r.ok) {
      setNotice({ id: agent.id, text: `${t('settings.agents.programReady')}${r.version ? ` · ${r.version}` : ''}` });
      return { ok: true };
    }
    if (!r.error && !r.code) return { ok: true };
    /* another tool called `doubao` is not ByteDance's Doubao CLI: no component of it here either */
    if (r.code === 'not-a-program' || r.code === 'not-doubao-cli') {
      setHelp(agent.id);
      setNotice({ id: agent.id, text: t('settings.agents.folderNoAgent').replaceAll('{name}', agent.name) });
      return { ok: true };
    }
    if (r.code === 'app' || r.code === 'not-cursor-agent') {
      setHelp(agent.id);
      setNotice({ id: agent.id, text: t('settings.agents.appNeedsComponent').replaceAll('{name}', agent.name) });
      return { ok: true };
    }
    if (r.code === 'did-not-start') return { ok: false, error: `${t('settings.agents.didNotStart')} ${r.error ?? ''}`.trim() };
    return r;
  });

  const diagnose = (agent: HostAgent) => {
    setHelp(agent.id);
    setDiagnosis({ id: agent.id, report: null, checking: true });
    void host.diagnose!(agent.id)
      .then((report) => setDiagnosis((d) => (d?.id === agent.id ? { id: agent.id, report, checking: false } : d)))
      .catch((e: unknown) => { setDiagnosis(null); setError({ id: agent.id, text: e instanceof Error ? e.message : String(e) }); });
  };

  const hintOf = (report: HostAgentDiagnosis) => {
    switch (report.hint) {
      case 'chosen-missing': return t('settings.agents.hintChosenMissing');
      case 'wsl': return t('settings.agents.hintWsl');
      case 'unusable': return t('settings.agents.hintUnusable');
      case 'none': return t('settings.agents.hintNone').replaceAll('{program}', report.program ?? '');
      default: return report.found ? t('settings.agents.hintFound').replace('{path}', report.found) : null;
    }
  };

  const copyReport = (report: HostAgentDiagnosis, id: HostAgentId) => {
    void navigator.clipboard.writeText(report.text)
      .then(() => setDiagnosis((d) => (d?.id === id ? { ...d, copied: true } : d)))
      .catch(() => {});
  };

  const statusLine = (agent: HostAgent) => {
    if (agent.connectionIssue && (agent.status === 'ready' || agent.status === 'off')) return t(`settings.agents.${agent.connectionIssue.kind === 'quota' ? 'quotaReached' : 'modelCredentials'}`);
    switch (agent.status) {
      case 'off': return t(agent.shown ? 'settings.agents.off' : 'settings.agents.available');
      case 'sign-in': return t(agent.id === 'openfilm' ? 'settings.agents.off' : 'settings.agents.signedOut');
      case 'waiting': return t('settings.agents.waiting');
      case 'missing':
        if (agent.setupRequired === 'code-tab') return t('settings.agents.claudeSetup');
        if (agent.installIssue) return t(`settings.agents.installIssue_${agent.installIssue}`);
        if (agent.installing) return t('settings.agents.installing');
        return agent.app ? t('settings.agents.appOnly').replace('{app}', agent.app).replaceAll('{name}', agent.name) : t('settings.agents.missing');
      case 'key': return t('settings.agents.needsKey');
      case 'unavailable': return t('settings.agents.unavailable');
      case 'offline': return t('settings.agents.offline');
      case 'checking': return t('settings.agents.checking');
      default: return null;
    }
  };

  /* whose sign-in it is: an account's organization, email and plan as the program says them, or how it signs in */
  const accountLine = (agent: HostAgent) => {
    if (agent.id === 'openfilm' && !signedIn) return null;
    /* Codex says its email and plan only to its app server: the usage's answer, when it has come */
    const told = agent.id === 'codex' ? codexUsage?.account : undefined;
    const a = agent.account;
    const how = a?.method === 'chatgpt' ? t('settings.agents.accountChatgpt') : a?.method === 'api-key' ? t('settings.agents.accountApiKey')
      : a?.method === 'console' ? t('settings.agents.accountConsole') : null;
    const org = a && accountOrg(a);
    const email = maskedAgentEmail(a?.email ?? told?.email);
    const plan = a?.plan ?? told?.plan;
    const parts = [org, email, plan && plan.charAt(0).toUpperCase() + plan.slice(1), email || org ? null : how].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  };

  /* `chosen`: among the agents in use (not under "More agents", where one ready to use is offered to connect) */
  const action = (agent: HostAgent, chosen = true, inHelp = false) => {
    const working = busy === agent.id;
    if (agent.status === 'ready' && chosen) {
      return <>
        {offerSwitch(agent) ? <SettingsButton variant="quiet" disabled={working || switching === agent.id} onClick={() => { if (inHelp) setHelp(null); setSwitching(agent.id); }}>{t('settings.agents.switchAccount')}</SettingsButton> : null}
        <SettingsButton variant="quiet" disabled={working} title={t(agent.id === 'openfilm' ? 'settings.agents.openfilmDisconnect' : 'settings.agents.disconnectHint')} onClick={() => act(agent.id, () => host.disconnect(agent.id))}>{t('settings.agents.disconnect')}</SettingsButton>
      </>;
    }
    if (agent.status === 'missing') {
      if (agent.setupRequired === 'code-tab') return host.openSetup ? (
        <SettingsButton disabled={working} onClick={() => act(agent.id, () => host.openSetup!(agent.id))}>{t('settings.agents.openClaude')}</SettingsButton>
      ) : null;
      if (agent.installing && host.stopInstallCheck) return (
        <SettingsButton variant="quiet" disabled={working} onClick={() => act(agent.id, () => host.stopInstallCheck!(agent.id))}>
          {t('settings.agents.stopInstallCheck')}
        </SettingsButton>
      );
      const offer = missingActions(agent, { locate: Boolean(host.locate), install: Boolean(host.install) });
      if (!offer.install) return null;
      return (
        <>
          {/* its official installer, run once the person agrees to the command; else its install page */}
          {offer.install === 'run' ? (
            <SettingsButton disabled={working || agent.installing || confirming === agent.id} onClick={() => { if (inHelp) setHelp(null); setConfirming(agent.id); }}>
              <Download size={16} />{t('settings.agents.installComponent')}
            </SettingsButton>
          ) : offer.install === 'page' && agent.install ? <SettingsLinkButton href={agent.install}><Download size={16} />{t('settings.agents.installComponent')}</SettingsLinkButton> : null}
        </>
      );
    }
    if (agent.status === 'key') return <SettingsButton onClick={() => setKeyOpen(true)}>{t('settings.agents.setUpKey')}</SettingsButton>;
    if (agent.status === 'unavailable' || agent.status === 'offline') return agent.id === 'openfilm' ? <SettingsButton disabled={working} onClick={() => act(agent.id, () => host.connect(agent.id))}>{t('settings.agents.connect')}</SettingsButton> : null;
    if (agent.status === 'checking') return <Loader2 size={16} className="animate-spin text-[var(--text-muted)]" aria-hidden />;
    if (agent.status === 'waiting') return (
      <SettingsButton variant="quiet" disabled={working} onClick={() => act(agent.id, () => host.cancelSignIn ? host.cancelSignIn(agent.id) : host.disconnect(agent.id))}>
        {t('settings.agents.cancel')}
      </SettingsButton>
    );
    /* Manual location is in connection help. Connecting reuses an existing sign-in. */
    return (
      <>
        <SettingsButton disabled={working} onClick={() => act(agent.id, () => host.connect(agent.id))}>
          {working ? <Loader2 size={16} className="animate-spin" aria-hidden /> : null}
          {t('settings.agents.connect')}
        </SettingsButton>
      </>
    );
  };

  const row = (agent: HostAgent, chosen = true) => {
    const ownKey = agent.id === 'byok' && agent.byok;
    /* found, but it cannot read its own settings, so no session starts: what it says, to fix in its config file */
    const problem = agent.status === 'ready' && agent.problem ? agent.problem : null;
    /* older than the chat was tried with: it works, but may not list the newest models; how to update it */
    const outdated = chosen && agent.status === 'ready' && agent.outdated ? agent.outdated : null;
    const said = error?.id === agent.id ? error.text : agent.id === 'openfilm' ? undefined : agent.error ?? (problem ? `${t('settings.agents.unreadable')} ${problem}` : undefined);
    const open = agent.id === 'byok' && keyOpen;
    /* where it is not found: why, on asking (Claude Code waiting for its app's Code tab is not lost) */
    const showHelper = OWN.includes(agent.id) || agent.id === 'byok';
    const description = agent.connectionIssue ? statusLine(agent) : agent.status === 'ready' ? chosen ? accountLine(agent) : t('settings.agents.available') : statusLine(agent);
    const helpLabel = agent.id === 'openfilm' ? t('settings.agents.openfilmInfo') : t('settings.agents.helpFor').replace('{name}', ownKey ? t('settings.agents.byokName') : agent.name);
    const helpButton = showHelper || agent.id === 'openfilm' ? <button type="button" aria-label={helpLabel} title={helpLabel}
      onClick={() => agent.id === 'openfilm' ? setOpenfilmOpen(true) : setHelp(agent.id)} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><CircleHelp size={15} aria-hidden /></button> : null;
    const connectedStatus = agent.status === 'ready' && chosen && !problem && !agent.connectionIssue
      ? <SettingsStatus>{t('settings.agents.ready')}</SettingsStatus> : null;
    /* what is left of its plan: while being asked, and once told (an agent that can't say shows nothing) */
    const plan = agent.id === 'codex' ? codexUsage : null;
    const meter = chosen && Boolean(host.usage) && (plan === undefined || Boolean(plan?.windows.length));
    const asking = confirming === agent.id && agent.status === 'missing' && agent.installer && host.install ? agent.installer : null;
    /* Switch account: here, once the person agrees to the sign-out; elsewhere, where (in its maker's app or itself) */
    const switchHow = chosen && switching === agent.id ? offerSwitch(agent) : null;
    const whereKey = `settings.agents.switchWhere.${agent.id}`;
    const where = t(whereKey) === whereKey ? agent.name : t(whereKey);
    return (
      <SettingsItem
        key={agent.id}
        mark={<AgentMark id={agent.id} />}
        title={agent.id === 'byok' ? t('settings.agents.byokName') : agent.name}
        badge={(
          <>
            {/* a subscription you already pay for is the cheapest way to run a strong model */}
            {agent.id === 'codex' || agent.id === 'claude' ? (
              <span title={t('settings.agents.recommendedHint')}
                className="inline-flex h-[18px] items-center rounded-full border border-[var(--border)] px-1.5 text-[11px] text-[var(--text-muted)]">
                {t('settings.agents.recommended')}
              </span>
            ) : null}
            {connectedStatus || !description && helpButton ? <span className="inline-flex items-center gap-1">
              {connectedStatus}{!description ? helpButton : null}
            </span> : null}
            {agent.path && agent.update && ['available', 'unknown', 'unconfirmed', 'queued', 'updating', 'error'].includes(agent.update.status) ? <button type="button" onClick={() => setHelp(agent.id)}
              className="rounded-full border border-[var(--border)] px-1.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]">
              {t(`settings.agents.updates.${agent.update.status}`)}
            </button> : null}
          </>
        )}
        description={description ? <div className="flex items-center gap-1">
          <span className="min-w-0">{description}</span>{helpButton}
        </div> : null}
        control={(
          <>
            {ownKey && !open ? <SettingsButton variant="quiet" onClick={() => setKeyOpen(true)}>{t('settings.agents.change')}</SettingsButton> : null}
            {action(agent, chosen)}
            {action(agent, chosen) ? <span className="mx-0.5 h-4 w-px bg-[var(--border)]" aria-hidden /> : null}
            <SettingsSwitch checked={agent.shown} label={t('settings.agents.showInChat')} onChange={(v) => void host.setShown(agent.id, v)} />
          </>
        )}
      >
        {agent.status === 'waiting' || open || said || asking || switchHow || agent.chosen || meter || outdated || notice?.id === agent.id || (chosen && agent.status === 'ready' && host.mcp) ? (
          <div className={`flex flex-col gap-1.5 ${underMark}`}>
            {notice?.id === agent.id ? <p role="status" className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">{notice.text}</p> : null}
            {said ? <p role="alert" className={settingsError}>{said}</p> : null}
            {outdated ? (
              <div className="flex flex-col gap-1.5">
                <p role="status" className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                  {t(outdated.update ? 'settings.agents.outdated' : outdated.app ? 'settings.agents.outdatedApp' : 'settings.agents.outdatedOther')
                    .replace('{name}', agent.name).replace('{version}', outdated.version).replace('{tested}', outdated.tested)}
                </p>
                {outdated.update ? <code className="block break-all rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 font-mono text-[12.5px] text-[var(--text)]">{outdated.update}</code> : null}
              </div>
            ) : null}
            {meter ? (
              <div className="flex flex-col gap-1.5" aria-label={t('settings.agents.usage')}>
                {plan === undefined ? (
                  <p className="flex items-center gap-1.5 text-[13px] text-[var(--text-faint)]"><Loader2 size={13} className="animate-spin" aria-hidden />{t('settings.agents.usageLoading')}</p>
                ) : plan?.windows.map((w) => <UsageBar key={w.kind + (w.minutes ?? '')} window={w} />)}
              </div>
            ) : null}
            {chosen && agent.status === 'ready' && host.mcp ? <AgentMcp agent={agent} /> : null}
            {agent.chosen ? (
              <p className="break-all text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                {t('settings.agents.chosenAt').replace('{path}', agent.chosen)}{' '}
                {host.useAutomatic ? (
                  <button type="button" onClick={() => act(agent.id, () => host.useAutomatic!(agent.id))} className="underline underline-offset-2 hover:text-[var(--text)]">{t('settings.agents.automatic')}</button>
                ) : null}
              </p>
            ) : null}
            {asking ? (
              <SettingsInset>
                <p className="text-[14px] leading-relaxed text-[var(--text)]">{t('settings.agents.installConfirm').replace('{name}', agent.name)}</p>
                <code className="block break-all rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 font-mono text-[12.5px] text-[var(--text)]">{asking}</code>
                <div className="flex justify-end gap-1.5">
                  <SettingsButton variant="quiet" onClick={() => setConfirming(null)}>{t('settings.agents.cancel')}</SettingsButton>
                  <SettingsButton variant="primary" onClick={() => { setConfirming(null); act(agent.id, () => host.install!(agent.id)); }}>{t('settings.agents.installRun')}</SettingsButton>
                </div>
              </SettingsInset>
            ) : null}
            {switchHow ? (
              <SettingsInset>
                <p className="text-[14px] leading-relaxed text-[var(--text)]">
                  {switchHow === 'here'
                    ? t(agent.id === 'openfilm' ? 'settings.agents.openfilmSwitch' : 'settings.agents.switchConfirm').replaceAll('{name}', agent.name)
                    : switchHow === 'terminal'
                      ? t('settings.agents.switchTerminal').replaceAll('{name}', agent.name).replace('{command}', agent.switchIn ?? '/logout')
                      : t('settings.agents.switchElsewhere').replaceAll('{name}', agent.name).replace('{where}', where)}
                </p>
                <div className="flex justify-end gap-1.5">
                  <SettingsButton variant="quiet" onClick={() => setSwitching(null)}>{t('settings.agents.cancel')}</SettingsButton>
                  <SettingsButton variant="primary" onClick={() => {
                    setSwitching(null);
                    act(agent.id, () => (switchHow === 'elsewhere' ? host.connect(agent.id) : host.switchAccount!(agent.id)));
                  }}>
                    {switchHow === 'here' ? t('settings.agents.switchRun') : switchHow === 'terminal' ? t('settings.agents.switchOpen') : t('settings.agents.switchDone')}
                  </SettingsButton>
                </div>
              </SettingsInset>
            ) : null}
            {agent.status === 'waiting' ? (
              <p className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                {t(WAITING_HINTS[agent.id] ?? 'settings.agents.waitingHint')}{' '}
                <button type="button" disabled={busy === agent.id} onClick={() => act(agent.id, () => host.connect(agent.id))} className="underline underline-offset-2 hover:text-[var(--text)]">{t('settings.agents.startAgain')}</button>
              </p>
            ) : null}
            {open ? <OwnModels agent={agent} onDone={() => setKeyOpen(false)} /> : null}
          </div>
        ) : null}
      </SettingsItem>
    );
  };

  const list = agents ?? [];
  const dialogStatus = (agent: HostAgent) => {
    const connected = agent.status === 'ready' && !agent.connectionIssue;
    const text = connected ? t('settings.agents.ready') : statusLine(agent);
    const account = accountLine(agent);
    return text ? <span className="min-w-0 max-w-full truncate text-[var(--text-muted)]" title={account ?? undefined}>
      {connected ? <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--ok)] align-middle" aria-hidden /> : null}
      {text}{account ? <span className="text-[var(--text-faint)]"> · {account}</span> : null}
    </span> : null;
  };
  const helpAgent = list.find((agent) => agent.id === help);
  const helpDiagnosis = diagnosis?.id === help ? diagnosis : null;
  const helpError = helpAgent ? error?.id === help ? error.text : helpAgent.error ?? (helpAgent.problem ? `${t('settings.agents.unreadable')} ${helpAgent.problem}` : undefined) : undefined;
  const byId = (id: HostAgentId) => list.find((a) => a.id === id);
  /* always listed: Codex, Claude Code, OpenFilm and your own key; the others appear here once switched on */
  const always = (['codex', 'claude', 'openfilm', 'byok'] as const).map(byId).filter((a): a is HostAgent => Boolean(a));
  const others = list.filter((a) => OWN.includes(a.id) && !always.includes(a));
  const more = others.filter((a) => !a.shown).sort((a, b) => (MORE_ORDER[a.id] ?? 2) - (MORE_ORDER[b.id] ?? 2));
  const openfilmAgent = byId('openfilm');
  return (
    <SettingsPage note={t('settings.agents.intro')}>
      {refreshError ? <p role="alert" className={`mb-3 px-1 ${settingsError}`}>{refreshError}</p> : null}
      <SettingsGroup title={t('settings.agents.groupYours')} action={<>
        {host.checkUpdates ? <SettingsButton variant="quiet" disabled={checkingUpdates} aria-busy={checkingUpdates} onClick={() => void checkUpdates()}>
          <RefreshCw size={14} className={checkingUpdates ? 'animate-spin' : ''} />{t('settings.agents.updates.checkAll')}
        </SettingsButton> : null}
        <SettingsButton variant="quiet" disabled={refreshing} aria-busy={refreshing} onClick={refreshAgents}><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />{t('settings.agents.refreshCheck')}</SettingsButton>
      </>} footnote={<>
        {t('settings.agents.showHint')}
        {host.refresh ? <span className="mt-1 block">{t('settings.agents.accountRefreshHint').replace('{refresh}', t('settings.agents.refreshCheck'))}</span> : null}
      </>}>
        {[...always, ...others.filter((a) => a.shown)].map((a) => row(a))}
      </SettingsGroup>
      {more.length ? <SettingsGroup title={t('settings.agents.groupMore')}>{more.map((a) => row(a, false))}</SettingsGroup> : null}
      {openfilmOpen && openfilmAgent ? <OpenFilmAgentDialog agent={openfilmAgent} onClose={() => setOpenfilmOpen(false)}
        connectionStatus={dialogStatus(openfilmAgent)}
        connectionError={error?.id === 'openfilm' ? error.text : openfilmAgent.error}
        actions={openfilmAgent.status === 'ready' ? <>
          {signedIn ? <SettingsLinkButton href={`https://${PROVIDER_SITES.openfilm}/account`}>{t('settings.providers.account')}<ExternalLink size={12} /></SettingsLinkButton> : null}
          <SettingsButton variant="quiet" disabled={busy === 'openfilm'} title={t('settings.agents.openfilmDisconnect')}
            onClick={() => act('openfilm', () => host.disconnect('openfilm'))}>{t('settings.providers.disconnect')}</SettingsButton>
        </> : action(openfilmAgent)} /> : null}
      {helpAgent ? <AgentConnectionHelp key={helpAgent.id} agent={helpAgent}
        actions={action(helpAgent, always.includes(helpAgent) || helpAgent.shown, true)} connectionStatus={dialogStatus(helpAgent)}
        status={helpAgent.status === 'ready' && !helpAgent.connectionIssue ? t('settings.agents.ready') : statusLine(helpAgent)}
        report={helpDiagnosis?.report ?? null} checking={Boolean(helpDiagnosis?.checking)}
        hint={helpDiagnosis?.report ? hintOf(helpDiagnosis.report) : null} error={helpError} notice={notice?.id === helpAgent.id ? notice.text : undefined} copied={helpDiagnosis?.copied}
        onClose={() => setHelp(null)} onCheck={host.diagnose ? () => diagnose(helpAgent) : undefined}
        onLocate={host.locate && ['missing', 'off'].includes(helpAgent.status) ? () => locate(helpAgent) : undefined}
        onCopy={helpDiagnosis?.report ? () => copyReport(helpDiagnosis.report!, helpAgent.id) : undefined} /> : null}
    </SettingsPage>
  );
}

/**
 * The MCP servers the person added to an agent themselves: how many are used in the app, and on
 * asking, a switch for each (its maker's own are always on). An agent that cannot be told says it uses them all.
 * None: nothing shown.
 */
function AgentMcp({ agent }: { agent: HostAgent }) {
  const t = useT();
  const host = studioHost?.agents;
  type Item = { name: string; detail: string; allowed: boolean };
  const [listing, setListing] = React.useState<{ filtered: boolean; items: Item[] } | null>(null);
  const [open, setOpen] = React.useState(false);
  const load = React.useCallback(() => {
    const read = host?.mcp?.(agent.id).then((r) => ({ filtered: r.filtered, items: r.servers }));
    void read?.then(setListing).catch(() => {});
  }, [host, agent.id]);
  React.useEffect(load, [load]);
  const allowIt = host?.allowMcp;
  if (!allowIt || !listing?.items.length) return null;
  const name = agent.id === 'byok' ? t('settings.agents.byokName') : agent.name;
  const key = (k: string) => t(`settings.agents.mcp${k}`);
  if (!listing.filtered) {
    return <p className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">{key('Unfiltered').replace('{agent}', name).replace('{n}', String(listing.items.length))}</p>;
  }
  const on = listing.items.filter((i) => i.allowed).length;
  const allow = (item: string, allowed: boolean) => {
    setListing((l) => (l ? { ...l, items: l.items.map((i) => (i.name === item ? { ...i, allowed } : i)) } : l));
    void allowIt(agent.id, item, allowed).finally(load);
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">
        {key('Summary').replace('{n}', String(listing.items.length)).replace('{on}', String(on))}{' '}
        <button type="button" onClick={() => setOpen((o) => !o)} className="underline underline-offset-2 hover:text-[var(--text)]">
          {open ? t('settings.agents.mcpDone') : t('settings.agents.mcpManage')}
        </button>
      </p>
      {open ? (
        <SettingsInset>
          <p className="text-[13px] leading-relaxed text-[var(--text-faint)]">{key('Note').replaceAll('{agent}', name)}</p>
          {listing.items.map((item) => (
            <div key={item.name} className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] text-[var(--text)]">{item.name}</div>
                {item.detail ? <div className="line-clamp-2 text-[12.5px] leading-snug text-[var(--text-faint)]">{item.detail}</div> : null}
              </div>
              <SettingsSwitch checked={item.allowed} label={key('Allow').replace('{name}', item.name)} onChange={(v) => allow(item.name, v)} />
            </div>
          ))}
        </SettingsInset>
      ) : null}
    </div>
  );
}

/** Each API format and the address it starts with. */
const FORMATS: ReadonlyArray<{ value: HostByokFormat; label: string; address: string }> = [
  { value: 'responses', label: 'OpenAI Responses', address: 'https://api.openai.com/v1' },
  { value: 'chat', label: 'OpenAI Chat Completions', address: 'https://api.openai.com/v1' },
  { value: 'anthropic', label: 'Anthropic Messages', address: 'https://api.anthropic.com' },
];

/** Where a service is, for a model's line: its host, or the address as typed when it is not one. */
const hostOf = (address: string) => { try { return new URL(address).host; } catch { return address; } };

/** An address as kept: trimmed, no trailing slash (the roster keeps it so). */
const addressKey = (address: string) => address.trim().replace(/\/+$/, '');

/**
 * The own key's models, each set up on its own: a line each (its name; the model at its service, where, its key) to
 * change or remove, and one to add. The form takes a line's place while it is changed. With none yet, the form opens.
 */
function OwnModels({ agent, onDone }: { agent: HostAgent; onDone: () => void }) {
  const t = useT();
  const host = studioHost?.agents;
  const models = agent.byok?.models ?? [];
  /* the model being changed, 'new' for one being added, null for none */
  const [editing, setEditing] = React.useState<string | null>(models.length ? null : 'new');
  const level = (l: HostByokEffortLevel) => t(`settings.agents.effortLevels.${l}`);
  return (
    <SettingsInset>
      {models.map((m) => (editing === m.id
        ? <OwnModelForm key={m.id} model={m} models={models} onDone={() => setEditing(null)} />
        : (
          <div key={m.id} className="flex min-h-12 items-center gap-2 rounded-[8px] border border-[var(--border)] px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] text-[var(--text)]" title={m.name}>{m.name}</span>
              <span className="truncate text-[12.5px] text-[var(--text-muted)]">
                <span className="font-mono">{m.model}</span>{` · ${hostOf(m.baseUrl)}${m.last4 ? ` · •••• ${m.last4}` : ''}`}
                {m.levels.length > 1 ? ` · ${m.levels.map(level).join(' / ')}` : ''}
              </span>
            </div>
            <SettingsButton variant="quiet" disabled={editing !== null} onClick={() => setEditing(m.id)}>{t('settings.agents.edit')}</SettingsButton>
            <button type="button" disabled={editing !== null} onClick={() => void host?.removeOwnModel(m.id)}
              aria-label={t('settings.agents.removeModel').replace('{name}', m.name)} title={t('settings.agents.removeModel').replace('{name}', m.name)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40">
              <X size={14} aria-hidden />
            </button>
          </div>
        )))}
      {editing === 'new' ? <OwnModelForm models={models} onDone={() => (models.length ? setEditing(null) : onDone())} /> : null}
      {editing === null ? (
        <div className="flex items-center justify-between gap-2">
          <SettingsButton onClick={() => setEditing('new')}><Plus size={15} aria-hidden />{t('settings.agents.addModel')}</SettingsButton>
          <SettingsButton variant="quiet" onClick={onDone}>{t('settings.agents.done')}</SettingsButton>
        </div>
      ) : null}
      <p className="text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.agents.byokNote')}</p>
      <p className="text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.agents.byokRules')}</p>
    </SettingsInset>
  );
}

/** A choice offered under a field of the own-model form: a service found here, or a model at the address. */
function Offer({ chosen, dim, title, onClick, children }: { chosen: boolean; dim?: boolean; title?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={chosen}
      className={`rounded-[6px] border px-2 py-0.5 text-[12.5px] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${chosen ? 'border-[var(--accent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'} ${dim ? 'opacity-60' : ''}`}>
      {children}
    </button>
  );
}

/**
 * One own model, set up or changed: its name (the model, when empty), the API format, the service's address, the
 * model asked for there, the key (left empty: its own, or another model's on the same address; none for a service on
 * the person's own machines), the efforts it takes (each a toggle, at least one on) with the one a conversation starts
 * on, and its context length (empty: 128K). Checked before it is kept. The model services running on this computer
 * are offered under the address, and the models at an address on the person's own machines under the model.
 */
export function OwnModelForm({ model, models, onDone, compact = false }: {
  model?: HostOwnModel; models: HostOwnModel[]; onDone: () => void; compact?: boolean;
}) {
  const t = useT();
  const host = studioHost?.agents;
  const [name, setName] = React.useState(model?.name ?? '');
  const [format, setFormat] = React.useState<HostByokFormat>(model?.format ?? 'responses');
  const official = FORMATS.find((f) => f.value === format)!;
  const [baseUrl, setBaseUrl] = React.useState(model?.baseUrl ?? official.address);
  const [modelId, setModelId] = React.useState(model?.model ?? '');
  const [key, setKey] = React.useState('');
  const [effort, setEffort] = React.useState<HostByokEffort>({ levels: model?.levels ?? ['auto'], effort: model?.effort ?? 'auto' });
  const [contextText, setContextText] = React.useState(model?.context ? String(model.context) : '');
  /* {} when empty (128K), null when what is typed does not hold */
  const context = parseContextLength(contextText);
  const [state, setState] = React.useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  /* another model on this address, whose key an empty field takes */
  const sameService = models.find((m) => m.id !== model?.id && addressKey(m.baseUrl) === addressKey(baseUrl) && m.last4);
  /* on the person's own machines: no key needed, and http:// may be used */
  const here = ownNetwork(baseUrl);
  /* the model services running on this computer, asked once; the models at the address, asked as it changes */
  const [services, setServices] = React.useState<Array<{ name: string; baseUrl: string }>>([]);
  React.useEffect(() => {
    let on = true;
    void host?.localServices?.().then((found) => { if (on) setServices(found); }, () => {});
    return () => { on = false; };
  }, [host]);
  const [served, setServed] = React.useState<Array<{ id: string; pictures?: false }>>([]);
  React.useEffect(() => {
    setServed([]);
    if (!here || !host?.modelsAt) return;
    let on = true;
    const asking = setTimeout(() => {
      void host.modelsAt!(format, baseUrl).then((found) => { if (on) setServed(found ?? []); }, () => {});
    }, 400);
    return () => { on = false; clearTimeout(asking); };
  }, [host, here, format, baseUrl]);
  const pickService = (address: string) => {
    setFormat('chat');
    setBaseUrl(address);
  };
  /* another format: its official address, unless the person typed one of their own */
  const pickFormat = (next: HostByokFormat) => {
    if (FORMATS.some((f) => f.address === baseUrl.trim()) || !baseUrl.trim()) setBaseUrl(FORMATS.find((f) => f.value === next)!.address);
    setFormat(next);
  };
  const ready = modelId.trim() && baseUrl.trim() && (key.trim() || model || sameService || here) && context;
  /* a key that would go over the person's network in the clear */
  const inClear = here === 'network' && baseUrl.trim().toLowerCase().startsWith('http:') && Boolean(key.trim() || model?.last4 || sameService);
  const save = () => {
    if (!host || !ready) return;
    setState({ busy: true, error: null });
    void host.saveOwnModel({ ...(model ? { id: model.id } : {}), name, format, baseUrl, model: modelId, ...(key.trim() ? { key } : {}), levels: effort.levels, effort: effort.effort, ...context })
      .then((r) => { if (r.ok) onDone(); else setState({ busy: false, error: ownModelError(r, t) || t('settings.agents.failed') }); })
      .catch((e: unknown) => setState({ busy: false, error: e instanceof Error ? e.message : String(e) }));
  };
  const keyHint = model?.last4 ? t('settings.agents.keyKept').replace('{last4}', model.last4)
    : sameService ? t('settings.agents.keySame').replace('{name}', sameService.name)
      : here ? t('settings.agents.keyNotNeeded') : t('settings.agents.keyPlaceholder');
  const offers = 'flex flex-wrap items-center gap-1.5 pl-[100px]';
  const label = (text: string) => <span className="w-[92px] shrink-0 text-[13px] text-[var(--text-muted)]">{text}</span>;
  const tuning = (
    <>
      <div className="flex items-start gap-2">
        <span className="flex h-8 items-center">{label(t('settings.agents.efforts'))}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <EffortPicker value={effort} onChange={setEffort} />
          <p className="text-[12.5px] leading-relaxed text-[var(--text-faint)]">{t('settings.agents.effortHint')}</p>
        </div>
      </div>
      <div className="flex items-start gap-2">
        <span className="flex h-10 items-center">{label(t('settings.agents.context'))}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <SettingsField value={contextText} onChange={(e) => setContextText(e.target.value)} inputMode="numeric" placeholder="128000"
            aria-label={t('settings.agents.context')} aria-invalid={!context} className="font-mono placeholder:font-sans" spellCheck={false} />
          <p className={context ? 'text-[12.5px] leading-relaxed text-[var(--text-faint)]' : 'text-[12.5px] leading-relaxed text-[var(--err)]'}>
            {t(context ? 'settings.agents.contextHint' : 'settings.agents.contextBad')}
          </p>
        </div>
      </div>
    </>
  );
  return (
    <form className="flex flex-col gap-2.5 rounded-[8px] border border-[var(--border-strong)] p-3" onSubmit={(e) => { e.preventDefault(); if (!state.busy) save(); }}>
      <div className="flex items-center gap-2">
        {label(t('settings.agents.name'))}
        <SettingsField value={name} onChange={(e) => setName(e.target.value)} placeholder={t('settings.agents.namePlaceholder')} aria-label={t('settings.agents.name')} />
      </div>
      <div className="flex items-center gap-2">
        {label(t('settings.agents.format'))}
        <SettingsSelect<HostByokFormat> label={t('settings.agents.format')} value={format} onChange={pickFormat} width={220}
          options={FORMATS.map((f) => ({ value: f.value, label: f.label }))} />
      </div>
      <div className="flex items-center gap-2">
        {label(t('settings.agents.address'))}
        <SettingsField value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={official.address} aria-label={t('settings.agents.address')} spellCheck={false} />
      </div>
      {services.length ? (
        <div className={offers} data-own-services="">
          <span className="text-[12.5px] text-[var(--text-faint)]">{t('settings.agents.foundHere')}</span>
          {services.map((s) => (
            <Offer key={s.baseUrl} chosen={addressKey(baseUrl) === s.baseUrl} title={s.baseUrl} onClick={() => pickService(s.baseUrl)}>{s.name}</Offer>
          ))}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        {label(t('settings.agents.model'))}
        <SettingsField value={modelId} onChange={(e) => setModelId(e.target.value)} placeholder={t('settings.agents.modelPlaceholder')} aria-label={t('settings.agents.model')}
          className="font-mono placeholder:font-sans" spellCheck={false} />
      </div>
      {served.length ? (
        <div className={offers} data-own-models="">
          {served.slice(0, 24).map((m) => (
            <Offer key={m.id} chosen={modelId.trim() === m.id} dim={m.pictures === false} onClick={() => setModelId(m.id)}
              title={m.pictures === false ? `${m.id} · ${t('settings.agents.noPictures')}` : m.id}>
              <span className="font-mono">{m.id}</span>
              {m.pictures === false ? <span className="ml-1 text-[var(--text-faint)]">· {t('settings.agents.noPictures')}</span> : null}
            </Offer>
          ))}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        {label(t('settings.agents.key'))}
        <SettingsField type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" className="font-mono placeholder:font-sans"
          placeholder={keyHint} aria-label={t('settings.agents.key')} />
      </div>
      {inClear ? <p className="pl-[100px] text-[12.5px] leading-relaxed text-[var(--warn)]">{t('settings.agents.keyInClear')}</p> : null}
      {compact ? <details>
        <summary className="cursor-pointer text-[13px] text-[var(--text-muted)]">
          {t('settings.agents.efforts')} · {t('settings.agents.context')}
        </summary>
        <div className="mt-2.5 flex flex-col gap-2.5">{tuning}</div>
      </details> : tuning}
      {state.error ? <p className={settingsError}>{state.error}</p> : null}
      <div className="flex justify-end gap-1.5">
        <SettingsButton variant="quiet" onClick={onDone}>{t('settings.agents.cancel')}</SettingsButton>
        <SettingsButton type="submit" variant="primary" disabled={state.busy || !ready}>
          {state.busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
          {state.busy ? t('settings.agents.checkingKey') : t('settings.agents.save')}
        </SettingsButton>
      </div>
    </form>
  );
}

/** The efforts a model takes (each a toggle, at least one on) and, when it takes more than one, the one it starts on. */
function EffortPicker({ value, onChange }: { value: HostByokEffort; onChange: (value: HostByokEffort) => void }) {
  const t = useT();
  const name = (level: HostByokEffortLevel) => t(`settings.agents.effortLevels.${level}`);
  const toggle = (level: HostByokEffortLevel) => {
    const on = value.levels.includes(level);
    if (on && value.levels.length === 1) return;
    const levels = BYOK_EFFORTS.filter((l) => (l === level ? !on : value.levels.includes(l)));
    onChange({ levels, effort: levels.includes(value.effort) ? value.effort : levels[0]! });
  };
  return (
    <>
      <div role="group" aria-label={t('settings.agents.efforts')} className="flex flex-wrap items-center gap-1">
        {BYOK_EFFORTS.map((level) => {
          const on = value.levels.includes(level);
          return (
            <button key={level} type="button" aria-pressed={on} onClick={() => toggle(level)}
              className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12.5px] transition ${
                on ? 'border-[var(--text-muted)] bg-[var(--bg-field)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'
              }`}>
              {on ? <Check size={12} aria-hidden /> : null}
              {name(level)}
            </button>
          );
        })}
      </div>
      {value.levels.length > 1 ? (
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-[13px] text-[var(--text-muted)]">{t('settings.agents.effortStart')}</span>
          <SettingsSelect<HostByokEffortLevel> label={t('settings.agents.effortStart')} value={value.effort} width={128}
            onChange={(effort) => onChange({ ...value, effort })} options={value.levels.map((l) => ({ value: l, label: name(l) }))} />
        </div>
      ) : null}
    </>
  );
}
