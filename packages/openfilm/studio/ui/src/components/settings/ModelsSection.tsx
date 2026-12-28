/**
 * Settings → Services: every service, then what each kind of media is made with. Services and models are Settings'
 * alone (River 11-29: not the Community's); each service is still a plugin of its own underneath.
 *
 * First the services (ServicesBar): OpenFilm's account (credits) and the connected ones, a row each; then those that can be
 * added, this computer's models (LocalModels) and the person's ComfyUI (ComfyUI) among them. One opens its card (a key pasted, changed or
 * taken away; an account signed in to).
 * Then the defaults, one line per kind (Default models): the model tag every place that makes media shows
 * (components/models/ModelMenu), here setting what the kind is made with (Settings, or a place's "Set as default").
 * A model that cannot run now opens the card of what it needs (a key, or the OpenFilm account), here or asked for from
 * elsewhere (lib/service-connect).
 *
 * Media, and web search (for an agent that has none of its own), in one list. Writing and looking at pictures are
 * the agent's own work, with its own model; translating too, by the agent, model and thinking chosen in its own row
 * (TranslateRow), a box and menu as the others' are, the language posts and comments go into at the menu's foot.
 *
 * Under them, the person's custom services, which their agent calls itself (CustomServices).
 */
import React from 'react';
import { Check, ChevronLeft, ChevronRight, ChevronsUpDown, FolderSearch, Globe, KeyRound, Languages, Mic, Search } from 'lucide-react';
import { studioHost, type HostWritingMenu, type HostWritingModel } from '@/lib/host';
import { agentMark } from '@/lib/provider-marks';
import { openSettings } from '@/studio';
import { useLanguage, useT } from '@/i18n';
import { TRANSLATE_LANGUAGES, languageName, systemTranslateLanguage, useTranslateTo } from '@/lib/translate-to';
import { SERVICE_VERBS, groupLead, offered, useProviders, type OwnProvider, type ProviderVerb, type ProvidersHook } from '@/lib/providers';
import { keyOf, madeWithOf } from '@/lib/models';
import { useConnectAsk } from '@/lib/service-connect';
import { Popover } from '@/components/Popover';
import { ModelTag } from '@/components/models/ModelMenu';
import { ProviderMark } from './ProviderMark';
import { KIND_ICON, ProviderDialog, ServicesBar } from './ProvidersSection';
import { SettingsGroup, SettingsItem, SettingsPage, settingsPick } from './ui';
import { CustomServices } from './CustomServices';
import { localEntry, LocalModelStore, type StorePage } from './LocalModels';
import { LargeDialogPage } from '../LargeDialog';
import { comfyEntry, ComfyUIDialog } from './ComfyUI';
import { useLocalModels, type LocalModelsHook } from '@/lib/local-models';

/** One thing a kind can be made with: a provider and its model (the library's search and voice input lines); `hint`: a word on it. */
interface Choice {
  value: string;
  provider: string;
  name: string;
  model: string;
  hint?: string;
}

export function ModelsSection({ store, onStore, onBack }: {
  store: StorePage | null; onStore: (page: StorePage | null) => void; onBack: () => void;
}) {
  const t = useT();
  const got = useProviders();
  /* Local services' name said in the person's language (the server's is English) */
  const hook = { ...got, state: got.state && { ...got.state, providers: got.state.providers.map((p) => (p.id === 'local' ? { ...p, name: t('settings.models.localName') } : p)) } };
  const local = useLocalModels();
  /* a Local model that came, went, or was turned on or off changes what can make each kind */
  const usable = (local.models ?? []).filter((m) => m.on).map((m) => m.id).join();
  React.useEffect(() => { if (local.models) void got.reload(); }, [usable]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = hook.state;
  /* All entry points, including unavailable models in a picker, use the same full Settings page for local models. */
  const [card, setCard] = React.useState<string | null>(null);
  const open = (id: string) => {
    setCard(id === 'local' ? null : id);
    onStore(id === 'local' ? { model: null } : null);
  };
  const connect = (provider: string) => open(groupLead(provider));
  useConnectAsk(connect);
  const shown = card === 'comfyui' ? null : state?.providers.find((p) => p.id === card) ?? null;
  const services = React.useRef<HTMLDivElement>(null);
  // A direct opening from chat already gets the first catalog request from useLocalModels.
  const wasInStore = React.useRef(!!store);
  React.useLayoutEffect(() => {
    if (store && !wasInStore.current) void local.refresh();
    if (!store && wasInStore.current) services.current?.querySelector<HTMLButtonElement>('[data-service="local"]')?.focus();
    wasInStore.current = !!store;
  }, [store, local.refresh]);

  return (
    <>
      {/* Keep unfinished custom-service forms and the expanded provider list when returning from the store. */}
      <div ref={services} className={store ? 'hidden' : 'contents'}>
        <LargeDialogPage titleId={store ? undefined : 'settings-title'} title={t('settings.sections.models')}>
          <SettingsPage>
            {state ? (
              <>
                <ServicesBar hook={hook} onOpen={open} local={[localEntry(t, local), comfyEntry(t, state.providers.find((p) => p.id === 'comfyui'))]} />
                <SettingsGroup title={t('settings.models.defaults')} footnote={t('settings.models.desc')}>
                  {SERVICE_VERBS.filter((verb) => offered(state, verb)).map((verb) => <DefaultRow key={verb} verb={verb} hook={hook} onConnect={connect} />)}
                  <VoiceInputRow hook={hook} local={local} onConnect={connect} />
                  <LibraryRow hook={hook} />
                  <TranslateRow hook={hook} />
                </SettingsGroup>
              </>
            ) : null}
            <CustomServices hook={hook} adding={0} />
            {shown ? <ProviderDialog provider={shown} hook={hook} onClose={() => setCard(null)} /> : null}
            {card === 'comfyui' ? <ComfyUIDialog onChanged={() => void got.reload()} onClose={() => setCard(null)} /> : null}
          </SettingsPage>
        </LargeDialogPage>
      </div>
      {store && <LocalModelStore hook={local} page={store} onOpen={onStore} onBack={onBack} />}
    </>
  );
}

/** One kind of media and what it is made with: the model tag, which sets the kind's default here. */
function DefaultRow({ verb, hook, onConnect }: { verb: ProviderVerb; hook: ProvidersHook; onConnect: (provider: string) => void }) {
  const t = useT();
  const state = hook.state!;
  const label = t(`settings.providers.verbs.${verb}`);
  const Icon = KIND_ICON[verb];
  const now = madeWithOf(state, verb);
  return (
    <SettingsItem
      mark={Icon ? <Icon size={17} strokeWidth={1.75} /> : undefined}
      title={label}
      description={t(`settings.models.about.${verb}`)}
      control={(
        <ModelTag bare verb={verb} state={state} pick={null} label={label} disabled={hook.busy === verb}
          onPick={(pick) => { if (pick) void hook.chooseModel(verb, keyOf(pick.via, pick.model), pick.via); }}
          onConnect={onConnect}
          none={{ label: t('settings.models.none'), on: Boolean(now && 'off' in now), pick: () => void hook.turnOff(verb) }} />
      )}
    />
  );
}

/**
 * Translating: subtitles in the editor, posts and comments in the Community. By its own agent, model and thinking,
 * chosen here on the person's own subscription; before any is chosen, the chat's agent. The box and its menu are the
 * other services' (ModelTag's), the agents in place of the services: each agent switched on, its models under it, the
 * one in effect ticked; None (nothing translates); then its reasoning effort (and speed); then the agents not ready, which Settings › Agents sets
 * up; at its foot, the language posts and comments go into (lib/translate-to), which opens their list in its place
 * (River 2026-12-04: one row for translating, not two). The agents and their models are the chat's (StudioHost
 * `canvasWriting.menu`); the choice is kept here. In the browser there are no agents here, so no row: the translation
 * service does it.
 */
function TranslateRow({ hook }: { hook: ProvidersHook }) {
  const t = useT();
  const shown = useLanguage();
  const to = useTranslateTo();
  const api = studioHost?.canvasWriting?.menu;
  const saved = (hook.state?.translateWith ?? null) as HostWritingModel | null;
  const [open, setOpen] = React.useState(false);
  const [languages, setLanguages] = React.useState(false);
  const [, changed] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { if (!api) return undefined; api.load(); return api.subscribe(changed); }, [api]);
  if (!api) return null;
  const menu = api.read(saved);
  const label = t('settings.models.translate.title');
  /* None chosen: nothing translates (subtitles, posts, comments) */
  const off = hook.state?.translateOff === true;
  const now = off ? undefined : menu.agents.find((a) => a.id === menu.agent);
  const keep = (model: HostWritingModel | null) => {
    setOpen(false);
    if (model && (off || JSON.stringify(model) !== JSON.stringify(saved))) void hook.setTranslateWith(model);
  };
  const turnOff = () => { setOpen(false); if (!off) void hook.turnTranslateOff(); };
  const trigger = (
    <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} disabled={hook.busy === 'translate-with'} data-translate-with={off ? 'off' : saved?.agent ?? 'chat'}
      className={settingsPick(open)}>
      {off ? null : <AgentMark id={menu.agent} />}
      <span className="min-w-0 flex-1 truncate">
        {off ? t('settings.models.none') : menu.model ?? (now ? agentName(t, now) : t('models.choose'))}
        {!off && menu.effort ? <span className="text-[var(--text-muted)]"> · {menu.effort}</span> : null}
      </span>
      <ChevronsUpDown size={13} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
    </button>
  );
  return (
    <SettingsItem
      mark={<Languages size={17} strokeWidth={1.75} />}
      title={label}
      description={t('settings.models.translate.about').replace('{lang}', languageName(to.target, shown))}
      control={(
        <Popover open={open} onOpenChange={(next) => { setOpen(next); setLanguages(false); if (next) api.load(menu.agent); }} placement="auto" align="end" layer={10060} trigger={trigger}>
          <div className="of-menu p-0">
            {languages
              ? <TranslateToList choice={to.choice} onBack={() => setLanguages(false)} onPick={(code) => { to.set(code); setOpen(false); }} />
              : <AgentModelList menu={menu} off={off} onKeep={keep} onOff={turnOff} onSetUp={() => { setOpen(false); openSettings('agents'); }}
                foot={(
                  <button type="button" data-translate-to={to.choice} onClick={() => setLanguages(true)} className="of-menu-item">
                    <span className="of-menu-icon"><Globe aria-hidden /></span>
                    <span className="min-w-0 flex-1 truncate">{t('settings.models.translateTo.title')}</span>
                    <span className="of-menu-hint max-w-[150px] truncate">{languageName(to.target, shown)}</span>
                    <ChevronRight aria-hidden />
                  </button>
                )} />}
          </div>
        </Popover>
      )}
    />
  );
}

/**
 * The language posts and comments are put into (lib/translate-to), in the translating menu's place: back to it at the
 * top, the system's language (named in the language shown), then every language offered, each in itself so a person
 * finds theirs whatever the app shows, with its name in the language shown beside it; found by either name.
 */
function TranslateToList({ choice, onBack, onPick }: { choice: string; onBack: () => void; onPick: (code: string) => void }) {
  const t = useT();
  const shown = useLanguage();
  const [query, setQuery] = React.useState('');
  const q = query.trim().toLowerCase();
  /* a code chosen that is not listed (kept from elsewhere) is still offered, by its name */
  const listed = TRANSLATE_LANGUAGES.some((l) => l.code === choice) || choice === 'system' ? TRANSLATE_LANGUAGES : [...TRANSLATE_LANGUAGES, { code: choice, native: languageName(choice, choice) }];
  const options = [
    { value: 'system', name: t('settings.models.translateTo.system').replace('{lang}', languageName(systemTranslateLanguage(), shown)), hint: '' },
    ...listed.map((l) => {
      const here = languageName(l.code, shown);
      return { value: l.code, name: l.native, hint: here.toLowerCase() === l.native.toLowerCase() ? '' : here };
    }),
  ].filter((o) => !q || `${o.name} ${o.hint} ${o.value}`.toLowerCase().includes(q));
  return (
    <div className="flex max-h-[min(460px,var(--popover-max-h,460px))] w-[340px] flex-col" role="listbox" aria-label={t('settings.models.translateTo.title')}>
      <div className="p-[var(--menu-pad)] pb-0">
        <button type="button" onClick={onBack} className="of-menu-item" data-translate-back="">
          <span className="of-menu-icon"><ChevronLeft aria-hidden /></span>
          <span className="min-w-0 flex-1 truncate">{t('settings.models.translateTo.title')}</span>
        </button>
      </div>
      <label className="flex items-center gap-2 border-b border-[var(--menu-border,var(--border))] px-3 py-2 text-[var(--menu-muted)]">
        <Search size={14} aria-hidden />
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('settings.models.translateTo.search')}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--menu-text)] outline-none placeholder:text-[var(--menu-muted)]" />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto p-[var(--menu-pad)]">
        {options.map((o) => (
          <div key={o.value} role="option" aria-selected={o.value === choice} tabIndex={0} data-translate-language={o.value}
            onClick={() => onPick(o.value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(o.value); } }}
            className="of-menu-item cursor-default">
            <span className="min-w-0 flex-1 truncate">{o.name}</span>
            {o.value === choice ? <Check aria-hidden /> : o.hint ? <span className="of-menu-hint">{o.hint}</span> : null}
          </div>
        ))}
        {!options.length ? <div className="of-menu-header">{t('models.empty')}</div> : null}
      </div>
    </div>
  );
}

const agentName = (t: ReturnType<typeof useT>, a: { id: string; name: string }) => (a.id === 'byok' ? t('settings.agents.byokName') : a.name);

/** An agent's mark, as Settings › Agents shows it (its maker's; the own key, a key). */
function AgentMark({ id, size = 15 }: { id: string; size?: number }) {
  return id === 'byok' ? <KeyRound size={size} className="shrink-0" /> : <ProviderMark id={agentMark(id)} size={size} />;
}

/** The translation menu's lines, laid out as ModelMenu's: a search when it is long, each agent over its models. */
function AgentModelList({ menu, off, onKeep, onOff, onSetUp, foot }: { menu: HostWritingMenu; off: boolean; onKeep: (model: HostWritingModel | null) => void; onOff: () => void; onSetUp: () => void; foot?: React.ReactNode }) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const q = query.trim().toLowerCase();
  const ready = menu.agents.filter((a) => a.ready);
  const waiting = menu.agents.filter((a) => !a.ready);
  const many = ready.reduce((n, a) => n + a.models.length, 0) > 8;
  const groups = ready.map((a) => ({ ...a, models: a.models.filter((m) => !q || `${m.name} ${agentName(t, a)}`.toLowerCase().includes(q)) }))
    .filter((a) => !q || a.models.length);
  /* a model's line, its name in line with its agent's (the icon's box and the gap before it) */
  const indent = 'pl-[calc(var(--menu-row-px)+var(--menu-icon-box)+var(--menu-gap))]';
  const line = (key: string, name: string, chosen: boolean, choose: (() => void) | null, inset = true) => (
    <div key={key} role="option" aria-selected={chosen} aria-disabled={!choose} tabIndex={choose ? 0 : -1} data-translate-option={key}
      onClick={choose ?? undefined} onKeyDown={(e) => { if (choose && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(); } }}
      className={`of-menu-item cursor-default ${inset ? indent : ''} ${choose ? '' : 'text-[var(--menu-muted)]'}`}>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {chosen ? <Check aria-hidden /> : !choose && inset ? <span className="of-menu-hint">{t('models.unavailable')}</span> : null}
    </div>
  );
  const heading = (a: HostWritingMenu['agents'][number]) => (
    <div className="of-menu-header min-h-[var(--menu-row-h)] gap-[var(--menu-gap)]">
      <span className="of-menu-icon"><AgentMark id={a.id} /></span>
      <span className="min-w-0 flex-1 truncate">{agentName(t, a)}</span>
    </div>
  );
  const rowName = (row: HostWritingMenu['rows'][number]) => (row.kind === 'effort' ? t('settings.models.translate.effort') : row.kind === 'speed' ? t('settings.models.translate.speed') : row.name);

  return (
    <div className="flex max-h-[min(460px,var(--popover-max-h,460px))] w-[340px] flex-col" role="listbox" aria-label={t('settings.models.translate.title')}>
      {many ? (
        <label className="flex items-center gap-2 border-b border-[var(--menu-border,var(--border))] px-3 py-2 text-[var(--menu-muted)]">
          <Search size={14} aria-hidden />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('models.search')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--menu-text)] outline-none placeholder:text-[var(--menu-muted)]" />
        </label>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-[var(--menu-pad)]">
        {groups.map((a) => (
          <div key={a.id} role="group" aria-label={agentName(t, a)} className="pb-1">
            {heading(a)}
            {a.models.length ? a.models.map((m) => line(`${a.id}|${m.value}`, m.name, !off && a.id === menu.agent && m.value === a.model,
              m.disabled ? null : () => onKeep(menu.pick(a.id, m.value))))
              : line(`${a.id}|`, t('models.empty'), false, null)}
          </div>
        ))}
        {!q && groups.length ? line('off', t('settings.models.none'), off, onOff, false) : null}
        {!q && !off ? menu.rows.filter((row) => row.choices.length > 1).map((row) => (
          <div key={row.id} role="group" aria-label={rowName(row)}>
            <div aria-hidden className="of-menu-sep" />
            <div className="of-menu-header">{rowName(row)}</div>
            {row.choices.map((c) => line(`${row.id}=${String(c.value)}`, c.name, c.value === row.value, c.disabled ? null : () => onKeep(menu.set(row.id, c.value)), false))}
          </div>
        )) : null}
        {waiting.length && !q ? (
          <div>
            {groups.length ? <div aria-hidden className="of-menu-sep" /> : null}
            <div className="of-menu-header">{t('settings.models.notConnected')}</div>
            {waiting.map((a) => (
              <button key={a.id} type="button" data-connect={a.id} disabled={a.checking} onClick={onSetUp}
                className="of-menu-item group text-[length:var(--menu-font-small)] text-[var(--menu-muted)] disabled:cursor-default">
                <span className="of-menu-icon"><AgentMark id={a.id} /></span>
                <span className="min-w-0 flex-1 truncate">{agentName(t, a)}</span>
                {a.checking ? null : <span className="of-menu-hint group-hover:text-[var(--menu-text)]">{t('settings.providers.connect')}</span>}
              </button>
            ))}
          </div>
        ) : null}
        {!groups.length && (q || !waiting.length) ? <div className="of-menu-header">{t('models.empty')}</div> : null}
      </div>
      {foot ? <div className="border-t border-[var(--menu-border,var(--border))] p-[var(--menu-pad)]">{foot}</div> : null}
    </div>
  );
}

/**
 * OpenFilm's library searched by what is meant: OpenFilm's service (src/library-semantic.mjs, free, no account), on
 * by default, or none (the library's words alone).
 */
function LibraryRow({ hook }: { hook: ProvidersHook }) {
  const t = useT();
  const openfilm = hook.state?.providers.find((p) => p.id === 'openfilm');
  if (!openfilm) return null;
  const label = t('settings.models.library.title');
  const only: Choice = { value: 'openfilm:library', provider: 'openfilm', name: t('settings.models.library.engine'), model: '', hint: t('settings.models.free') };
  return (
    <SettingsItem
      mark={<FolderSearch size={17} strokeWidth={1.75} />}
      title={label}
      description={t('settings.models.library.about')}
      control={(
        <ModelPicker
          label={label}
          connected={[openfilm]}
          waiting={[]}
          choicesOf={() => [only]}
          current={hook.state?.librarySearch ? only : null}
          busy={hook.busy === 'library-search'}
          empty={t('settings.models.none')}
          onPick={(choice) => void hook.setLibrarySearch(choice !== null)}
          onConnect={() => {}}
        />
      )}
    />
  );
}

/**
 * Speaking instead of typing (the composer's microphone): heard by OpenFilm's own model, the first and the one in use
 * until another is chosen, or by a model on this computer that transcribes (Local services). There is no None: nothing
 * is heard until one presses the microphone. The model chosen gone since: nothing stands chosen, and the microphone
 * says so, rather than what is said going to the service unasked.
 */
function VoiceInputRow({ hook, local, onConnect }: { hook: ProvidersHook; local: LocalModelsHook; onConnect: (provider: string) => void }) {
  const t = useT();
  const { providers, voiceInput, voiceService, voiceModels = [] } = hook.state!;
  const own = ['openfilm', 'local'].map((id) => providers.find((p) => p.id === id)).filter((p): p is OwnProvider => Boolean(p));
  if (!voiceService || !own.length) return null;
  const heard = (p: OwnProvider): Choice[] => (p.id === 'openfilm'
    ? [{ value: 'openfilm', provider: 'openfilm', name: voiceService.name, model: '', ...(voiceService.free ? { hint: t('settings.models.free') } : {}) }]
    /* not installed yet: what there is to install */
    : (voiceModels.length ? voiceModels : (local.models ?? []).filter((m) => m.kind === 'asr')).map((m) => ({ value: `local|${m.id}`, provider: 'local', name: m.name, model: m.id })));
  const ready = (p: OwnProvider) => (p.id === 'openfilm' ? Boolean(p.source) : voiceModels.length > 0);
  const label = t('settings.models.voiceInput.title');
  const chosen = voiceInput ? own.filter((p) => p.id === 'local' && ready(p)).flatMap(heard).find((c) => c.model === voiceInput) : own.filter((p) => p.id === 'openfilm').flatMap(heard)[0];
  return (
    <SettingsItem
      mark={<Mic size={17} strokeWidth={1.75} />}
      title={label}
      description={t('settings.models.voiceInput.about')}
      control={(
        <ModelPicker
          label={label}
          connected={own.filter(ready)}
          waiting={own.filter((p) => !ready(p))}
          choicesOf={heard}
          current={chosen ?? null}
          busy={hook.busy === 'voice-input'}
          none={false}
          onPick={(choice) => void hook.setVoiceInput(choice?.model || null)}
          onConnect={onConnect}
        />
      )}
    />
  );
}

/**
 * The button showing what makes a kind of media, and its menu: every service that makes it, each with its models.
 * The connected ones first, to choose from (and None); then the others, their models shown as what connecting brings,
 * each opening its card to connect it. `none` false: something is always chosen.
 */
function ModelPicker({ label, connected, waiting, choicesOf, current, busy, empty, none = true, onPick, onConnect }: {
  label: string;
  connected: OwnProvider[];
  waiting: OwnProvider[];
  choicesOf: (p: OwnProvider) => Choice[];
  current: Choice | null;
  busy: boolean;
  /** what the button says when nothing is chosen (else "Choose a model") */
  empty?: string;
  none?: boolean;
  onPick: (choice: Choice | null) => void;
  onConnect: (provider: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const list = React.useRef<HTMLDivElement>(null);
  const FOCUSABLE = '[role="option"], [data-connect]';

  /* the menu opens on the chosen one; the arrow keys move between everything in it */
  React.useEffect(() => {
    if (!open) return;
    const r = requestAnimationFrame(() => (list.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus());
    return () => cancelAnimationFrame(r);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const options = Array.from(list.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const at = options.indexOf(document.activeElement as HTMLElement);
    options[(at + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
  };
  const pick = (choice: Choice | null) => { setOpen(false); if (choice?.value !== current?.value) onPick(choice); };
  const connect = (id: string) => { setOpen(false); onConnect(id); };

  /* a model's line, its name in line with its maker's (the icon's box and the gap before it) */
  const indent = 'pl-[calc(var(--menu-row-px)+var(--menu-icon-box)+var(--menu-gap))]';
  const option = (choice: Choice | null, text: string) => {
    const selected = (choice?.value ?? '') === (current?.value ?? '');
    return (
      <button key={choice?.value ?? ''} type="button" role="option" aria-selected={selected} onClick={() => pick(choice)}
        className={`of-menu-item ${indent} ${choice ? '' : 'text-[var(--menu-muted)]'}`}>
        <span className="min-w-0 flex-1 truncate">{text}</span>
        {choice?.hint ? <span className="of-menu-hint">{choice.hint}</span> : null}
        {selected ? <Check aria-hidden /> : null}
      </button>
    );
  };
  /* a provider's name over its models; a provider not connected says so, and its name connects it */
  const heading = (p: OwnProvider, connectable: boolean) => {
    const inner = (
      <>
        <span className="of-menu-icon"><ProviderMark id={p.id} size={15} /></span>
        <span className="min-w-0 flex-1 truncate">{p.name}</span>
        {connectable ? <span className="of-menu-hint group-hover:text-[var(--menu-text)]">{t('settings.providers.connect')}</span> : null}
      </>
    );
    return connectable ? (
      <button type="button" data-connect onClick={() => connect(p.id)}
        className="of-menu-item group text-[length:var(--menu-font-small)] text-[var(--menu-muted)]">{inner}</button>
    ) : <div className="of-menu-header min-h-[var(--menu-row-h)] gap-[var(--menu-gap)]">{inner}</div>;
  };

  const trigger = (
    <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} disabled={busy}
      className={settingsPick(open)}>
      {current ? <ProviderMark id={current.provider} size={15} /> : null}
      <span className={`min-w-0 flex-1 truncate ${current ? '' : 'text-[var(--text-muted)]'}`}>
        {current ? current.name : empty ?? t('settings.models.choose')}
        {current?.hint ? <span className="text-[var(--text-muted)]"> · {current.hint}</span> : null}
      </span>
      <ChevronsUpDown size={13} className="shrink-0 text-[var(--text-faint)]" />
    </button>
  );

  return (
    <div className="shrink-0">
      <Popover open={open} onOpenChange={setOpen} placement="auto" align="end" layer={10060} trigger={trigger}>
        {/* the popup menu (globals.css .of-menu) */}
        <div ref={list} role="listbox" aria-label={label} onKeyDown={onKeyDown}
          className="of-menu max-h-[min(480px,var(--popover-max-h))] w-[340px] overflow-y-auto">
          {connected.map((p) => (
            <div key={p.id} role="group" aria-label={p.name} className="pb-1">
              {heading(p, false)}
              {choicesOf(p).map((c) => option(c, c.name))}
            </div>
          ))}
          {none && connected.length ? option(null, t('settings.models.none')) : null}
          {waiting.length ? (
            <div>
              {connected.length ? <div aria-hidden className="of-menu-sep" /> : null}
              <div className="of-menu-header">{t('settings.models.notConnected')}</div>
              {waiting.map((p) => (
                <div key={p.id} role="group" aria-label={`${p.name}: ${t('settings.providers.connect')}`} className="pb-1">
                  {heading(p, true)}
                  {choicesOf(p).map((c) => (
                    <button key={c.value} type="button" tabIndex={-1} onClick={() => connect(p.id)}
                      className={`of-menu-item ${indent} text-[var(--menu-muted)]`}>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </Popover>
    </div>
  );
}
