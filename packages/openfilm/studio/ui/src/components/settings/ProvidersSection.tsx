/**
 * The services at the top of Settings → Services (ServicesBar): what `openfilm media get` gets voices, music, sound
 * effects, transcripts, images, video and web searches from: the connected ones a row each, then those that can be
 * added, a mark each in even lines, the recommended ones first (lib/providers RECOMMENDED_PROVIDERS).
 *
 * Each opens the service's own card (ProviderDialog): who it is, Connect (or how it is connected, its account page for one
 * signed in to, and Disconnect), how it is paid, and every kind it could make with the models it makes it with.
 * Connect is the same for every service:
 * ElevenLabs, OpenAI, Google, Microsoft Azure, fal.ai, OpenRouter, Groq, Pexels, Pixabay, Brave Search and Tavily then
 * take the person's own key, which pays that service directly (a key in the environment shows as such and stays
 * there); OpenFilm signs in to the person's OpenFilm account in their browser; Keenable connects at once and takes a
 * key afterwards, for higher limits.
 * Each links its own pricing page; what is free and what is paid is the service's to say.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AudioWaveform, Captions, ChevronRight, ChevronUp, Clapperboard, createLucideIcon, Ellipsis, ExternalLink, Globe, Image, Mic, Music, Plus, ScanSearch, Scissors, Speech } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { AZURE_SERVICES, SERVICE_VERBS, providerAbout, siteOf, azureKey, dashscopeKey, foldGroups, membersOf, providerOrder, type OwnProvider, type ProviderVerb, type ProvidersHook } from '@/lib/providers';
import { customProblem } from './CustomServices';
import { ProviderMark } from './ProviderMark';
import { DialogClose, DialogIdentity } from './DialogIdentity';
import { SettingsButton, SettingsField, SettingsGroup, SettingsLinkButton, settingsError, settingsLink, settingsOpen } from './ui';
import css from './settings.module.css';

/** Where a new built-in provider is proposed, and what it needs. */
const ADDING_PROVIDERS = 'https://github.com/openfilm/openfilm/blob/main/CONTRIBUTING.md#adding-a-media-provider';

/** Video search: a clip's frame with its play mark, found with a magnifier (as image search finds a picture). */
const VideoSearch = createLucideIcon('video-search', [
  ['path', { d: 'M13 17H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v5', key: 'frame' }],
  ['path', { d: 'M8 8.5v5l4-2.5z', key: 'play' }],
  ['circle', { cx: '17', cy: '17', r: '3', key: 'lens' }],
  ['path', { d: 'm22 22-2.8-2.8', key: 'handle' }],
]);

/** Each kind's picture, wherever kinds are listed. */
export const KIND_ICON: Partial<Record<ProviderVerb, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>>> = {
  tts: Mic, sts: Speech, music: Music, sfx: AudioWaveform, asr: Captions, cutout: Scissors, image: Image, 'image-search': ScanSearch, video: Clapperboard, 'video-search': VideoSearch, 'web-search': Globe,
};

/** A service as the page lists it. */
export interface ServiceEntry {
  id: string;
  mark: React.ReactNode;
  name: string;
  on: boolean;
  /** what it makes, or how, under its name while it is connected */
  about?: string;
  /** what pays for it, at the row's end */
  by?: string;
}

/** One connected: its mark, its name over what it makes, what pays for it. */
function ServiceRow({ service, onOpen }: { service: ServiceEntry; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} data-service={service.id} className={`${css.service} ${settingsOpen}`}>
      <span className={css.tile}>{service.mark}</span>
      <span className={css.words}><b>{service.name}</b>{service.about ? <small title={service.about}>{service.about}</small> : null}</span>
      {service.by ? <em>{service.by}</em> : null}
      <ChevronRight size={15} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/** One that can be added: its mark, its name under it. */
function ServiceTile({ mark, name, onOpen, ...rest }: { mark: React.ReactNode; name: string; onOpen: () => void } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} onClick={onOpen} title={name} className={css.app}>
      <span className={css.tile}>{mark}</span>
      <span>{name}</span>
    </button>
  );
}

/** How many marks a line of the ones to add has (settings.module.css `.apps`): one line at first, its last the way to the rest. */
const LINE = 8;

/**
 * Every service: the connected ones first, a row each, OpenFilm's own at their head; then those that can be added,
 * in the default order (lib/providers providerOrder), `local` (this computer's models, the
 * person's ComfyUI) after the recommended ones. Each opens the service's card (`onOpen` with its id).
 */
export function ServicesBar({ hook, onOpen, local }: { hook: ProvidersHook; onOpen: (id: string) => void; local: ServiceEntry[] }) {
  const t = useT();
  /* the services as the person sees them (Volcengine's Ark and Doubao Speech one) */
  const rows = foldGroups(hook.state?.providers ?? []);
  const own = rows.find((p) => p.id === 'openfilm');
  /* Local services and ComfyUI, on the person's own computer, are said by `local` */
  const order = providerOrder(rows.filter((p) => p !== own && p.id !== 'local' && p.id !== 'comfyui'));
  const [all, setAll] = React.useState(false);
  if (!hook.state) return null;
  const entry = (p: OwnProvider): ServiceEntry => ({
    id: p.id, name: p.name, on: Boolean(p.source), mark: <ProviderMark id={p.id} size={18} />,
    about: SERVICE_VERBS.filter((verb) => p.verbs.includes(verb)).map((verb) => t(`settings.providers.verbs.${verb}`)).join(' · '),
    by: p.signIn ? t('settings.models.credits') : p.source === 'env' ? t('settings.models.yourEnvKey').replace('{env}', p.env)
      : p.last4 ? t('settings.models.yourKey').replace('{last4}', p.last4) : undefined,
  });
  const connected = [...(own?.source ? [entry(own)] : []), ...order.connected.map(entry), ...local.filter((s) => s.on)];
  const others = [...(own && !own.source ? [entry(own)] : []), ...order.recommended.map(entry), ...local.filter((s) => !s.on), ...order.more.map(entry)];
  const folds = others.length > LINE;
  const shown = folds && !all ? others.slice(0, LINE - 1) : others;
  return (
    <>
      {connected.length ? (
        <SettingsGroup title={t('settings.providers.connected')}>
          {connected.map((s) => <ServiceRow key={s.id} service={s} onOpen={() => onOpen(s.id)} />)}
        </SettingsGroup>
      ) : null}
      {others.length ? (
        <SettingsGroup title={t('settings.providers.add')} plain>
          <div className={css.apps}>
            {shown.map((s) => <ServiceTile key={s.id} data-service={s.id} mark={React.isValidElement<{ size?: number }>(s.mark) ? React.cloneElement(s.mark, { size: 22 }) : s.mark} name={s.name} onOpen={() => onOpen(s.id)} />)}
            {folds ? <ServiceTile data-services-more="" aria-expanded={all} onOpen={() => setAll(!all)}
              mark={all ? <ChevronUp size={20} strokeWidth={1.75} /> : <Ellipsis size={20} strokeWidth={1.75} />}
              name={all ? t('settings.providers.fewer') : t('settings.providers.moreCount').replaceAll('{n}', String(others.length - shown.length))} /> : null}
          </div>
        </SettingsGroup>
      ) : null}
      {own?.source && own.modelsStatus ? <ModelNotice provider={own} hook={hook} /> : null}
      {/* a key that was refused says why in its card; a custom service's under its form */}
      {hook.problem && !rows.some((p) => p.id === hook.problemFor) && !customProblem(hook) ? <p className={settingsError}>{hook.problem}</p> : null}
    </>
  );
}

function ModelNotice({ provider, hook }: { provider: OwnProvider; hook: ProvidersHook }) {
  const t = useT();
  const [retrying, setRetrying] = React.useState(false);
  const loading = retrying || provider.modelsStatus === 'loading';
  return (
    <div className="mt-3 flex items-center gap-3 px-1 text-[13px] text-[var(--text-muted)]">
      <span role="status">{t(loading ? 'settings.providers.modelsLoading' : 'settings.providers.modelsUnavailable')}</span>
      {!loading ? (
        <SettingsButton onClick={() => {
          setRetrying(true);
          void hook.reload('openfilm').finally(() => setRetrying(false));
        }}>{t('settings.providers.retryModels')}</SettingsButton>
      ) : null}
    </div>
  );
}

/** A card over Settings. Esc or a click beside it closes it, not Settings; a field's own Esc closes only that field. */
export function Card({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[10070] grid place-items-center bg-[var(--dialog-shade)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={label}
        className="relative flex max-h-[86dvh] w-[640px] max-w-full flex-col overflow-y-auto rounded-[16px] border border-[var(--dialog-line)] bg-[var(--dialog-bg)] p-7 shadow-[var(--dialog-shadow)]">
        <DialogClose label={t('settings.done')} onClose={onClose} />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** The provider's own pricing page, a link after how it is paid. */
function PricingLink({ provider }: { provider: OwnProvider }) {
  const t = useT();
  return (
    <>
      <span aria-hidden className="text-[var(--text-faint)]">·</span>
      <a href={provider.pricingUrl} target="_blank" rel="noreferrer" className={settingsLink}
        aria-label={t('settings.providers.pricingOf').replaceAll('{name}', provider.name)}>
        {t('settings.providers.pricing')}
      </a>
    </>
  );
}

/**
 * A service's card: its mark, name and website, with Connect (or how it is connected, and Disconnect); who it is; and
 * every kind it could make, with its models or a dash; at the foot, how it is paid.
 */
export function ProviderDialog({ provider: shown, hook, onClose }: { provider: OwnProvider; hook: ProvidersHook; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  /* a service that is more than one key (Volcengine's Ark and Doubao Speech): a part for each, the whole's models */
  const members = membersOf(shown.id, hook.state?.providers ?? []);
  const parts = members.length > 1 ? members : null;
  const provider = parts ? foldGroups(members)[0]! : shown;
  const site = siteOf(provider);
  const kinds = SERVICE_VERBS;
  const paid = provider.signIn ? t('settings.providers.balanceNote').replaceAll('{name}', provider.name)
    : provider.keyless ? t(provider.noKey ? 'settings.providers.noKeyNeeded' : 'settings.providers.keyless').replaceAll('{name}', provider.name)
      : t('settings.providers.keyNote');
  return (
    <Card label={provider.name} onClose={onClose}>
      {parts ? (
        <>
          <DialogIdentity name={provider.name} mark={<ProviderMark id={provider.id} size={24} />}
            website={site ? { href: `https://${site}`, label: site } : undefined} />
          {/* each key its own part: what it makes, how it is connected, connecting it */}
          <div className="mt-5 flex flex-col gap-4" data-service-parts="">
            {parts.map((part) => (
              <div key={part.id} data-service-part={part.id} className="rounded-[10px] border border-[var(--border)] px-4 py-3">
                <Connection provider={part} hook={hook} header={(status, action) => (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 text-[14.5px] text-[var(--text)]">{t(`settings.providers.parts.${part.id}`)}</span>
                    {action}
                    <span className="w-full text-[13px] text-[var(--text-muted)]">{status}</span>
                  </div>
                )} />
              </div>
            ))}
          </div>
        </>
      ) : (
        <Connection provider={provider} hook={hook} header={(status, action) => (
          /* the status line runs on under the buttons, which are no taller than the name and website */
          <DialogIdentity name={provider.name} mark={<ProviderMark id={provider.id} size={24} />}
            website={site ? { href: `https://${site}`, label: site } : undefined} actions={action} status={status} />
        )} />
      )}
      <p className="mt-5 text-[14.5px] leading-relaxed text-[var(--text-muted)]">{provider.added ? t('settings.providers.aboutAdded') : (parts ?? [provider]).map((p) => providerAbout(p, language) ?? t(`settings.providers.about.${p.id}`)).join(' ')}</p>
      <h3 className="mb-1 mt-7 text-[13px] font-medium text-[var(--text-faint)]">{t('settings.providers.makes')}</h3>
      {provider.modelsStatus ? (
        <div data-provider-makes={provider.id}><ModelNotice provider={provider} hook={hook} /></div>
      ) : <ProviderMakes provider={provider} kinds={kinds} />}
      <p className="mt-5 inline-flex flex-wrap items-center gap-x-1.5 text-[13px] leading-relaxed text-[var(--text-faint)]">{paid}{provider.pricingUrl ? <PricingLink provider={provider} /> : null}</p>
    </Card>
  );
}

/** Every kind a service could make, with its models (or a dash): its card's list. */
function ProviderMakes({ provider, kinds = SERVICE_VERBS }: { provider: OwnProvider; kinds?: readonly ProviderVerb[] }) {
  const t = useT();
  return (
    <div className="flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]" data-provider-makes={provider.id}>
      {kinds.map((verb) => {
        const models = provider.verbs.includes(verb) ? provider.models[verb] ?? [] : [];
        const makes = provider.verbs.includes(verb);
        const Icon = KIND_ICON[verb] ?? Globe;
        return (
          <div key={verb} className="flex items-start gap-3 py-3">
            <Icon size={16} strokeWidth={1.75} className={`mt-[3px] shrink-0 ${makes ? 'text-[var(--text-muted)]' : 'text-[var(--text-faint)] opacity-60'}`} />
            <span className={`w-[132px] shrink-0 text-[14.5px] ${makes ? 'text-[var(--text)]' : 'text-[var(--text-faint)]'}`}>{t(`settings.providers.verbs.${verb}`)}</span>
            {models.length ? (
              <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {models.map((m) => <span key={m.id} className="rounded-[6px] bg-[var(--bg-field)] px-2 py-0.5 text-[13.5px] text-[var(--text-muted)]">{m.name}</span>)}
              </div>
            ) : <span className="text-[14px] text-[var(--text-faint)]">{makes ? t('settings.providers.included') : '—'}</span>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * How a provider is connected, and connecting it: `header` lays out its status beside the name and its action; under
 * it, the key's field while one is being pasted, and why the last try failed. Connect signs in (OpenFilm), connects at
 * once (a keyless one), or asks for the key; Microsoft Azure's key comes with its region (`<region>:<key>`).
 */
function Connection({ provider, hook, header }: {
  provider: OwnProvider;
  hook: ProvidersHook;
  header: (status: React.ReactNode, action: React.ReactNode) => React.ReactNode;
}) {
  const t = useT();
  const [adding, setAdding] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [region, setRegion] = React.useState('');
  const azure = provider.id === 'azure';
  const dashscope = provider.id === 'dashscope';
  const busy = hook.busy === provider.id;
  const signing = hook.state?.signingIn;
  const waiting = signing?.provider === provider.id;
  const signIn = provider.signIn && provider.source !== 'env';
  /* a key can be pasted while there is none: not connected, or a keyless one connected without one */
  const keyWanted = !signIn && !provider.noKey && (!provider.source || (Boolean(provider.keyless) && !provider.last4));
  const key = azure ? azureKey(region, draft) : dashscope ? dashscopeKey(region, draft) : draft.trim() ? draft : null;
  const close = () => { setAdding(false); setDraft(''); setRegion(''); };
  const save = async () => { if (key && !busy && await hook.saveKey(provider.id, key)) close(); };
  const problem = (hook.problemFor === provider.id ? hook.problem : null) ?? (signing?.errorFor === provider.id ? signing.error : null) ?? provider.connectionError;
  const pasteLabel = azure || dashscope ? t('settings.providers.key') : t('settings.providers.pasteKey').replaceAll('{name}', provider.name);
  const escape = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };

  /* one line, never broken: the dot, Connected, and as whom (an account's email, or a key's last four); cut short when
     the card is too narrow for it */
  const status = provider.source ? (
    <span className="min-w-0 max-w-full truncate text-[var(--text-muted)]" title={provider.account || undefined}>
      <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--ok)] align-middle" aria-hidden />
      {t('settings.providers.connected')}
      {provider.account ? <span className="text-[var(--text-faint)]"> · {provider.account}</span> : null}
      {!provider.account && provider.last4 ? <span className="font-mono tabular-nums text-[var(--text-faint)]" aria-label={t('settings.providers.keyEnding').replaceAll('{last4}', provider.last4)}> · •••• {provider.last4}</span> : null}
    </span>
  ) : waiting ? <span className="text-[var(--text-muted)]">{t('settings.providers.signingIn')}</span> : null;

  const action = provider.source ? (
    <>
      {/* signed in: the account's own page, where its balance, usage and computers are */}
      {signIn ? <SettingsLinkButton href={provider.keysUrl}>{t('settings.providers.account')}<ExternalLink size={12} /></SettingsLinkButton> : null}
      {keyWanted && !adding ? <SettingsButton variant="quiet" onClick={() => setAdding(true)}>{t('settings.providers.addKey')}</SettingsButton> : null}
      <SettingsButton variant="quiet" disabled={busy} onClick={() => void hook.removeKey(provider.id)}>{t('settings.providers.disconnect')}</SettingsButton>
    </>
  ) : waiting ? (
    <SettingsButton variant="quiet" disabled={busy} onClick={() => void hook.cancelSignIn(provider.id)}>{t('settings.providers.cancel')}</SettingsButton>
  ) : adding ? null : (
    <SettingsButton variant="primary" disabled={busy}
      onClick={() => (signIn ? void hook.signIn(provider.id) : provider.keyless || provider.noKey ? void hook.saveKey(provider.id, '') : setAdding(true))}>
      {t('settings.providers.connect')}
    </SettingsButton>
  );

  return (
    <>
      {header(status, action)}
      {adding && keyWanted ? (
        <form className="mt-5 flex flex-col gap-3 rounded-[12px] border border-[var(--border)] p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {azure ? (
            <p className="text-[13.5px] leading-relaxed text-[var(--text-faint)]"><span className="font-medium text-[var(--text)]">{AZURE_SERVICES[0]!.name}</span> · {t('settings.providers.azureNote')}</p>
          ) : null}
          {dashscope ? (
            <SettingsField autoFocus autoComplete="off" spellCheck={false} value={region} onChange={(e) => setRegion(e.target.value)} onKeyDown={escape}
              placeholder={t('settings.providers.dashscopeHost')} aria-label={t('settings.providers.dashscopeHost')} className="font-mono placeholder:font-sans" />
          ) : null}
          <div className="flex items-center gap-2">
            {azure ? (
              <div className="w-[150px] shrink-0">
                <SettingsField autoFocus autoComplete="off" spellCheck={false} value={region} onChange={(e) => setRegion(e.target.value)} onKeyDown={escape}
                  placeholder={t('settings.providers.region')} aria-label={t('settings.providers.region')} className="font-mono placeholder:font-sans" />
              </div>
            ) : null}
            <SettingsField type="password" autoFocus={!azure && !dashscope} autoComplete="off" spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={escape}
              placeholder={pasteLabel} aria-label={pasteLabel} className="flex-1 font-mono placeholder:font-sans" />
            <SettingsButton variant="quiet" onClick={close}>{t('settings.providers.cancel')}</SettingsButton>
            <SettingsButton type="submit" variant="primary" disabled={!key || busy}>{t('settings.providers.save')}</SettingsButton>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a href={provider.keysUrl} target="_blank" rel="noreferrer" className={`${settingsLink} text-[14px]`}>
              {t('settings.providers.getKey').replaceAll('{name}', provider.name)}<ExternalLink size={12} />
            </a>
            {/* the environment has a key for it: connect with that one, nothing to paste */}
            {provider.envKey ? (
              <button type="button" disabled={busy} onClick={() => void hook.useEnvKey(provider.id).then((ok) => { if (ok) close(); })} className={`${settingsLink} text-[14px]`}>
                {t('settings.providers.useEnv').replaceAll('{env}', provider.env)}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
      {problem && (adding || !provider.source) ? <p className={`${settingsError} mt-3`} role="alert">{problem}</p> : null}
    </>
  );
}

/** Adding a provider: what a built-in one has to be, and the custom services every other one works through today. */
export function AddProviderDialog({ onCustom, onClose }: { onCustom: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <Card label={t('settings.providers.addTitle')} onClose={onClose}>
      <div className="flex items-start gap-4 pr-8">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] border border-dashed border-[var(--border-strong)] text-[var(--text-muted)]"><Plus size={22} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text)]">{t('settings.providers.addTitle')}</h2>
          <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--text-muted)]">{t('settings.providers.addIntro')}</p>
        </div>
      </div>
      <ol className="mt-6 flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {(['addKnown', 'addOther', 'addCustom'] as const).map((key, i) => (
          <li key={key} className="flex gap-4 py-4">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--bg-field)] text-[12.5px] font-medium text-[var(--text-muted)]">{i + 1}</span>
            <span className="text-[14.5px] leading-relaxed text-[var(--text)]">{t(`settings.providers.${key}`)}</span>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <SettingsButton variant="primary" onClick={onCustom}>{t('settings.providers.addCustomAction')}</SettingsButton>
        <a href={ADDING_PROVIDERS} target="_blank" rel="noreferrer" className={`${settingsLink} text-[14.5px]`}>
          {t('settings.providers.addHow')}<ExternalLink size={12} />
        </a>
      </div>
    </Card>
  );
}
