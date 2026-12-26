/**
 * A connector on the Community's pages (library/PluginsPane): whether it is connected, what to do (Get and connect,
 * Connect, Cancel a sign-in waiting for the browser, Disconnect), what a person could say to use it (each put in the
 * chat by a click), what it can do (the tools its server offers, those that change things apart: the agent asks before
 * those) and, in its plugin's own words (`details`), when it is for and how it is used: what it needs there, what it
 * costs, its limits. Signing in is the desktop app's (lib/host connectors): once, in the browser, for every agent.
 * One on this computer (`local`: an app's own MCP server, Blender's) has no sign-in: Connect checks its app and puts in
 * what it needs, once; its page says so, its app's version, and where to get what it lacks. One whose service gives a
 * key in place of a sign-in (GitHub's token, Epidemic Sound's MCP key) asks for it in a dialog (ConnectorKeyDialog,
 * mounted once with the Library's pages), with where to get it; the app keeps it in the system's keychain.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, ExternalLink, Eye, KeyRound, Laptop, Loader2, PencilLine, Plug, Unplug } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { DocAgent, DocHighlights, DocLines, DocOff, DocSection, DocSteps, sortDetails } from './DocSections';
import { studioHost, type HostConnector, type HostConnectorAsk } from '@/lib/host';
import type { Plugin } from '@/lib/plugins';
import { connectorIdOf } from '@/lib/project-plugins';
import { sentencesOf } from '@/lib/sentences';
import { PageButton } from './Store';
import { Card, CardActions, CardButton } from '../Card';
import { SettingsField } from '../settings/ui';

/** Every connector's state, kept up to date (none: Studio without the app, where connectors are not signed in). */
export function useConnectorStates(): Map<string, HostConnector> | null {
  const host = studioHost?.connectors;
  const [states, setStates] = React.useState<Map<string, HostConnector>>(() => new Map());
  React.useEffect(() => {
    if (!host) return undefined;
    let live = true;
    const take = (list: HostConnector[]) => { if (live) setStates(new Map(list.map((c) => [c.id, c]))); };
    void host.list().then(take, () => {});
    const stop = host.onChange(take);
    return () => { live = false; stop(); };
  }, [host]);
  return host ? states : null;
}

/** The connector whose key is asked for now (ConnectorKeyDialog), and what failed the last time it was given. */
type KeyAsked = { id: string; title: string; asks: HostConnectorAsk[]; error?: string; refused?: boolean };
let keyAsked: KeyAsked | null = null;
const keyListeners = new Set<() => void>();
const askKey = (asked: KeyAsked | null) => { keyAsked = asked; for (const listener of keyListeners) listener(); };
const useKeyAsked = () => React.useSyncExternalStore((listener) => { keyListeners.add(listener); return () => { keyListeners.delete(listener); }; }, () => keyAsked);
/* the dialogs mounted (one with each Library pane), the first of which is the one drawn */
const keyDialogs: object[] = [];

/**
 * Sign in to a connector (its service's page opens in the browser); what failed is said in its state. One connected by
 * its key has it asked for in the key dialog.
 */
export async function connectConnector(id: string) {
  const host = studioHost?.connectors;
  if (!host) return undefined;
  const result = await host.connect(id);
  if (!result.ok && result.needsKey) askKey({ id, title: result.title ?? id, asks: result.asks ?? [] });
  return result;
}

/** A connector's word on its card: connected, or to connect. */
export function ConnectorMark({ state, onConnect }: { state: HostConnector | undefined; onConnect: () => void }) {
  const t = useT();
  if (state?.connected) return <span className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--bg-field)] px-2.5 text-[12.5px] font-medium text-[var(--text-muted)]"><Check size={13} aria-hidden />{t('assetDrawer.connectorConnected')}</span>;
  if (state?.signingIn) return <span className="inline-flex h-7 items-center gap-1.5 px-1 text-[12.5px] text-[var(--text-faint)]"><Loader2 size={13} className="animate-spin" aria-hidden />{t(state.local || state.key || state.open ? 'assetDrawer.connectorSettingUpShort' : 'assetDrawer.connectorSigningShort')}</span>;
  return (
    <button type="button" onClick={onConnect} data-connector-connect=""
      className="inline-flex h-7 min-w-[64px] items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] px-3.5 text-[13px] font-semibold text-[var(--accent)] transition hover:bg-[color-mix(in_srgb,var(--accent)_32%,transparent)] active:scale-[0.97]">
      {t('assetDrawer.connectorConnect')}
    </button>
  );
}

/**
 * The top of a connector's page: what to do now. Not the person's: Get and connect (`onGet` does both, the sign-in once
 * it is got). Theirs: Connect (or, waiting for the browser, Cancel), and Disconnect, which lets it go (`onLeave`).
 */
export function ConnectorActions({ plugin, title, state, got, onGet, onLeave, leave }: {
  plugin: Plugin; title: string; state: HostConnector | undefined; got: boolean;
  onGet: () => void; onLeave?: (() => void) | undefined; /** its word: one of the person's own goes to the trash */ leave?: string | undefined;
}) {
  const t = useT();
  const host = studioHost?.connectors;
  const id = connectorIdOf(plugin);
  if (!host) return <p className="text-[13.5px] text-[var(--text-muted)]">{t('assetDrawer.connectorDesktopOnly')}</p>;
  if (!got) return <PageButton kind="main" onClick={onGet}><Plug size={14} aria-hidden />{t('assetDrawer.connectorGetConnect')}</PageButton>;
  const signIn = state?.signingIn
    ? <>
      <PageButton kind="main" disabled busy>{t(state.local || state.key || state.open ? 'assetDrawer.connectorSettingUp' : 'assetDrawer.connectorSigning').replace('{name}', title)}</PageButton>
      <PageButton onClick={() => { void host.cancel(id); }}>{t('assetDrawer.connectorCancel')}</PageButton>
    </>
    : state?.connected && plugin.on ? null
      : <PageButton kind="main" onClick={plugin.on ? () => { void connectConnector(id); } : onGet}>{state?.key ? <KeyRound size={14} aria-hidden /> : <Plug size={14} aria-hidden />}{t(state?.expired ? 'assetDrawer.connectorReconnect' : 'assetDrawer.connectorConnect')}</PageButton>;
  return (
    <>
      {signIn}
      {onLeave ? <PageButton onClick={onLeave}><Unplug size={13} aria-hidden />{leave ?? t('assetDrawer.connectorDisconnect')}</PageButton> : null}
      <span className="ml-1 inline-flex items-center gap-1 text-[13px] text-[var(--text-faint)]" data-connector-state={state?.connected ? 'connected' : 'not'}>
        {state?.connected ? <><Check size={13} aria-hidden />{t('assetDrawer.connectorConnected')}</> : t('assetDrawer.connectorNotConnected')}
      </span>
      {state?.local || state?.here ? (
        <span className="inline-flex items-center gap-1 text-[13px] text-[var(--text-faint)]" data-connector-local="">
          <Laptop size={13} aria-hidden />{state.version ? t('assetDrawer.connectorLocalVersion').replace('{name}', title).replace('{version}', state.version) : t('assetDrawer.connectorLocal')}
        </span>
      ) : null}
    </>
  );
}

/** A connector's page below its top: what failed, what to say, what it can do, how it works. */
export function ConnectorBody({ plugin, title, state }: { plugin: Plugin; title: string; state: HostConnector | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const examples = plugin.examples?.[lang] ?? plugin.examples?.en ?? [];
  const highlights = plugin.showcase?.highlights?.[lang] ?? plugin.showcase?.highlights?.en ?? [];
  const { about, how } = sortDetails(plugin.details?.[lang] ?? plugin.details?.en);
  const steps = how.flatMap((line) => sentencesOf(line, plugin.details?.[lang] ? lang : 'en'));
  const read = state?.tools.filter((tool) => tool.readOnly) ?? [];
  const write = state?.tools.filter((tool) => !tool.readOnly) ?? [];
  /* laid out as every editor's and skill's page: what it does, with the agent, how to use it, then what letting it go does */
  return (
    <div data-connector-body={plugin.id}>
      {state?.error ? (
        <div role="alert" className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] bg-[var(--bg-field)] px-4 py-3 text-[13.5px] text-[var(--warn)]">
          <span>{state.turnedAway || state.away
            ? t(state.away ? 'assetDrawer.connectorAway' : 'assetDrawer.connectorTurnedAway').replaceAll('{name}', title)
            : t('assetDrawer.connectorFailed').replace('{why}', state.error)}</span>
          {state.download ? (
            <a href={state.download} target="_blank" rel="noreferrer" data-connector-download=""
              className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"><Download size={13} aria-hidden />{t('assetDrawer.connectorDownload')}</a>
          ) : null}
        </div>
      ) : null}
      {state?.expired ? <p role="status" className="mb-8 rounded-[12px] bg-[var(--bg-field)] px-4 py-3 text-[13.5px] text-[var(--text-muted)]">{t(state.key ? 'assetDrawer.connectorKeyExpired' : 'assetDrawer.connectorExpired').replaceAll('{name}', title)}</p> : null}

      {/* what it can do: its highlights; once connected, the tools its server offers, read apart from those that change things */}
      <DocSection title={t('assetDrawer.docAbout')} note={state?.connected || highlights.length ? undefined : t('assetDrawer.connectorToolsLater').replace('{name}', title)}>
        {about.length ? <DocLines lines={about} /> : null}
        {highlights.length ? <div className={about.length ? 'mt-6' : ''}><DocHighlights items={highlights} /></div> : null}
        {state?.connected ? (
          <div className={`grid gap-3 sm:grid-cols-2 ${about.length || highlights.length ? 'mt-3' : ''}`}>
            {[{ list: read, icon: Eye, key: 'connectorToolsRead' }, { list: write, icon: PencilLine, key: 'connectorToolsWrite' }].filter((g) => g.list.length).map((g) => (
              <div key={g.key} className="rounded-[14px] bg-[var(--bg-field)] p-4">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-faint)]"><g.icon size={13} aria-hidden />{t(`assetDrawer.${g.key}`)}</div>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {g.list.map((tool) => (
                    <li key={tool.name} title={tool.description} className="truncate text-[13.5px] text-[var(--text)]" data-connector-tool={tool.name}>{tool.title}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </DocSection>

      {/* with the agent: what to say, each put in the chat by a click */}
      {examples.length ? (
        <DocSection title={t('assetDrawer.docAgent')} note={t(state?.connected ? 'assetDrawer.connectorSayNote' : 'assetDrawer.connectorSayFirst').replaceAll('{name}', title)}>
          <DocAgent examples={examples} put={t('assetDrawer.docPut')} />
        </DocSection>
      ) : null}

      {/* how it works: a step to each sentence of its own words; one without any (a person's own), what its kind takes */}
      <DocSection title={t('assetDrawer.connectorHow')}>
        <DocSteps steps={steps.length ? steps : (state?.local ? ['connectorLocalStep1', 'connectorLocalStep2', 'connectorStep3'] : state?.here ? ['connectorHereStep1', 'connectorHereStep2', 'connectorStep3'] : [state?.key ? 'connectorKeyStep1' : state?.open ? 'connectorOpenStep1' : 'connectorStep1', 'connectorStep2', 'connectorStep3'])
          .map((key) => t(`assetDrawer.${key}`).replaceAll('{name}', title))} />
      </DocSection>

      <DocOff text={t('assetDrawer.connectorOffNote').replaceAll('{name}', title)} />
    </div>
  );
}

/** What a pasted address is: an MCP server's, or the one in a service's settings for it (JSON, `mcpServers`), with its name. */
export function serverIn(pasted: string): { url: string; name?: string } {
  const text = pasted.trim();
  if (!text.startsWith('{')) return { url: text };
  try {
    const all = JSON.parse(text) as { mcpServers?: Record<string, { url?: unknown }>; url?: unknown };
    const [name, server] = Object.entries(all.mcpServers ?? { '': all }).find(([, one]) => typeof one?.url === 'string') ?? [];
    return server ? { url: String(server.url), ...(name ? { name } : {}) } : { url: text };
  } catch { return { url: text }; }
}

/** One of the person's own put in by its server's address, then signed in to: the fields, and what came of it. */
export function useAddConnector(onAdded: (id: string) => void) {
  const t = useT();
  const host = studioHost?.connectors;
  const [url, setUrl] = React.useState('');
  const [name, setName] = React.useState('');
  const [key, setKey] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const add = () => {
    if (!host?.add || !url.trim() || busy) return;
    setBusy(true);
    setError(null);
    const given = key.trim();
    void host.add(url.trim(), name.trim() || undefined, Boolean(given)).then(({ id }) => {
      onAdded(id);
      if (!given) { void connectConnector(id); return; }
      /* connected with the key given; one its service refuses is asked for again, saying why */
      void host.connect(id, { token: given }).then((result) => {
        if (!result.ok && !result.cancelled) askKey({ id, title: name.trim() || new URL(url.trim()).host, asks: [{ name: 'token', title: { en: 'token' }, sensitive: true, required: true }], error: t('assetDrawer.connectorFailed').replace('{why}', result.error), ...(result.refused ? { refused: true } : {}) });
      });
    }, (e: unknown) => {
      /* the app's words, without Electron's wrapping */
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
    }).finally(() => setBusy(false));
  };
  return {
    can: Boolean(host?.add), url, name, key, busy, error, add, setName, setKey,
    setUrl: (next: string) => { const server = serverIn(next); setUrl(server.url); if (server.name) setName((now) => now || server.name!); },
    clear: () => { setUrl(''); setName(''); setKey(''); setError(null); setBusy(false); },
  };
}

/**
 * A connector of the person's own, added by its MCP server's address (the desktop app; openfilm/src/connector-list.mjs
 * addConnector): on this computer alone, then signed in to at once. Closed by its × (Esc too while nothing is typed in
 * it); the page under it is not a way out (one look with the app's other dialogs).
 */
export function AddConnectorDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const t = useT();
  const { can, url, setUrl, name, setName, key, setKey, busy, error, add, clear } = useAddConnector(() => { onAdded(); onClose(); });
  React.useEffect(() => { if (open) clear(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const typed = Boolean(url.trim() || name.trim() || key.trim());
  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !typed && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, typed, onClose]);
  if (!open || !can || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-[var(--dialog-shade)] p-4" style={{ animation: 'openfilm-rise 0.16s ease-out both' }}>
      <div className="w-full max-w-[440px] rounded-[12px] shadow-[var(--dialog-shadow)]" role="dialog" aria-modal="true" aria-label={t('assetDrawer.connectorAddTitle')} data-add-connector="">
        <Card title={t('assetDrawer.connectorAddTitle')} body={t('assetDrawer.connectorAddNote')} onClose={onClose}>
          <form className="mt-3 flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <label className="flex flex-col gap-1 text-[12.5px] text-[var(--text-muted)]">
              {t('assetDrawer.connectorAddUrl')}
              <SettingsField autoFocus type="url" inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://example.com/mcp"
                value={url} onChange={(e) => setUrl(e.target.value)} data-add-connector-url="" />
            </label>
            <label className="flex flex-col gap-1 text-[12.5px] text-[var(--text-muted)]">
              {t('assetDrawer.connectorAddName')}
              <SettingsField value={name} maxLength={60} onChange={(e) => setName(e.target.value)} data-add-connector-name="" />
            </label>
            <label className="flex flex-col gap-1 text-[12.5px] text-[var(--text-muted)]">
              {t('assetDrawer.connectorAddKey')}
              <SettingsField type="password" spellCheck={false} autoComplete="off" value={key} maxLength={4096} onChange={(e) => setKey(e.target.value)} data-add-connector-key="" />
              <span className="text-[12px] text-[var(--text-faint)]">{t('assetDrawer.connectorAddKeyNote')}</span>
            </label>
            {error ? <p role="alert" className="text-[12.5px] leading-relaxed text-[var(--err)]">{error}</p> : null}
            <CardActions>
              <CardButton type="button" weight="quiet" onClick={onClose}>{t('confirm.cancel')}</CardButton>
              <CardButton type="submit" weight="primary" disabled={!url.trim() || busy}>{busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}{t('assetDrawer.connectorAddGo')}</CardButton>
            </CardActions>
          </form>
        </Card>
      </div>
    </div>,
    document.body,
  );
}

/**
 * What a connector connected by its key asks for (a key or a token its service gives the person): each value's field,
 * what it is, and where to get it, then Connect, which checks it with the service before keeping it (the desktop app,
 * in the system's keychain, sent to that service alone). Opened by connectConnector, for any connector's Connect;
 * mounted once with the Library's pages. Closed by its × (Esc too while nothing is typed in it).
 */
export function ConnectorKeyDialog() {
  const t = useT();
  const lang = useLanguage();
  const asked = useKeyAsked();
  const host = studioHost?.connectors;
  const [me] = React.useState(() => ({}));
  const [first, setFirst] = React.useState(false);
  React.useEffect(() => {
    keyDialogs.push(me);
    const settle = () => setFirst(keyDialogs[0] === me);
    keyListeners.add(settle);
    settle();
    return () => { keyDialogs.splice(keyDialogs.indexOf(me), 1); keyListeners.delete(settle); for (const listener of keyListeners) listener(); };
  }, [me]);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const refusedWords = (title: string) => t('assetDrawer.connectorKeyRefused').replaceAll('{name}', title);
  React.useEffect(() => { setValues({}); setBusy(false); setError(asked?.refused ? refusedWords(asked.title) : asked?.error ?? null); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const typed = Object.values(values).some((v) => v.trim());
  const close = React.useCallback(() => askKey(null), []);
  React.useEffect(() => {
    if (!asked) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !typed && !busy && !e.defaultPrevented) { e.preventDefault(); close(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asked, typed, busy, close]);
  if (!asked || !first || !host || typeof document === 'undefined') return null;
  const ready = asked.asks.every((a) => !a.required || values[a.name]?.trim());
  const go = () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    void host.connect(asked.id, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]))).then((result) => {
      if (result.ok) { close(); return; }
      if (!result.cancelled) setError(result.refused ? refusedWords(asked.title) : t('assetDrawer.connectorFailed').replace('{why}', result.error));
    }, (e: unknown) => setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')))
      .finally(() => setBusy(false));
  };
  const words = (w: Record<string, string> | undefined) => (w ? w[lang] ?? w.en : undefined);
  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-[var(--dialog-shade)] p-4" style={{ animation: 'openfilm-rise 0.16s ease-out both' }}>
      <div className="w-full max-w-[440px] rounded-[12px] shadow-[var(--dialog-shadow)]" role="dialog" aria-modal="true" aria-label={t('assetDrawer.connectorKeyTitle').replace('{name}', asked.title)} data-connector-key={asked.id}>
        <Card title={t('assetDrawer.connectorKeyTitle').replace('{name}', asked.title)} body={t('assetDrawer.connectorKeyNote').replaceAll('{name}', asked.title)} onClose={close}>
          <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
            {asked.asks.map((a, i) => {
              /* one with no words of its own (an added connector's key) is called a key */
              const label = a.title[lang] ?? (a.title.en && a.title.en !== a.name ? a.title.en : t('assetDrawer.connectorKeyField'));
              const about = words(a.description);
              return (
                <label key={a.name} className="flex flex-col gap-1 text-[12.5px] text-[var(--text-muted)]">
                  <span className="flex items-baseline justify-between gap-3">
                    <span>{label}</span>
                    {a.url ? (
                      <a href={a.url} target="_blank" rel="noreferrer" data-connector-key-where=""
                        className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--accent)] hover:underline">{t('assetDrawer.connectorKeyWhere').replace('{name}', asked.title)}<ExternalLink size={12} aria-hidden /></a>
                    ) : null}
                  </span>
                  <SettingsField autoFocus={i === 0} type={a.sensitive ? 'password' : 'text'} spellCheck={false} autoComplete="off" maxLength={4096}
                    value={values[a.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [a.name]: e.target.value }))} data-connector-key-field={a.name} />
                  {about ? <span className="text-[12px] leading-relaxed text-[var(--text-faint)]">{about}</span> : null}
                </label>
              );
            })}
            {error ? <p role="alert" className="text-[12.5px] leading-relaxed text-[var(--err)]">{error}</p> : null}
            <CardActions>
              <CardButton type="button" weight="quiet" onClick={close}>{t('confirm.cancel')}</CardButton>
              <CardButton type="submit" weight="primary" disabled={!ready || busy}>{busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}{t('assetDrawer.connectorKeyGo')}</CardButton>
            </CardActions>
          </form>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
