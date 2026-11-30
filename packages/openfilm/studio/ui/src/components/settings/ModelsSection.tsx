/**
 * Settings → Services: every service, then what each kind of media is made with. Services and models are Settings'
 * alone (River 11-29: not the Community's); each service is still a plugin of its own underneath.
 *
 * First the services as chips (ServicesBar): OpenFilm's account (credits), the connected ones, the recommended ones,
 * this computer's models (LocalModels), and the rest behind "N more". A chip opens its card (a key pasted, changed or
 * taken away; an account signed in to).
 * Then the defaults, one line per kind (Default models): the model tag every place that makes media shows
 * (components/models/ModelMenu), here setting what the kind is made with (Settings, or a place's "Set as default").
 * A model that cannot run now opens the card of what it needs (a key, or the OpenFilm account), here or asked for from
 * elsewhere (lib/service-connect).
 *
 * Media, and web search (for an agent that has none of its own), in one list. Writing and looking at pictures are
 * the agent's own work, with its own model; translating too, by the agent, model and thinking chosen in its own row
 * (TranslateRow), else the chat's.
 *
 * Under them, the person's custom services, which their agent calls itself (CustomServices).
 */
import React from 'react';
import { Check, ChevronDown, FolderSearch, Languages } from 'lucide-react';
import { studioHost, type HostWritingModel } from '@/lib/host';
import { useT } from '@/i18n';
import { SERVICE_VERBS, groupLead, offered, useProviders, type OwnProvider, type ProviderVerb, type ProvidersHook } from '@/lib/providers';
import { keyOf, madeWithOf } from '@/lib/models';
import { useConnectAsk } from '@/lib/service-connect';
import { Popover } from '@/components/Popover';
import { ModelTag } from '@/components/models/ModelMenu';
import { ProviderMark } from './ProviderMark';
import { KIND_ICON, ProviderDialog, ServicesBar } from './ProvidersSection';
import { SettingsGroup, SettingsItem, SettingsPage } from './ui';
import { CustomServices } from './CustomServices';
import { LocalModelsChip, LocalModelsDialog } from './LocalModels';
import { useLocalModels } from '@/lib/local-models';

/** One thing a kind of media can be made with: a provider and its model (the library's search line). */
interface Choice {
  value: string;
  provider: string;
  name: string;
  model: string;
}

export function ModelsSection() {
  const t = useT();
  const got = useProviders();
  /* Local services' name said in the person's language (the server's is English) */
  const hook = { ...got, state: got.state && { ...got.state, providers: got.state.providers.map((p) => (p.id === 'local' ? { ...p, name: t('settings.models.localName') } : p)) } };
  const local = useLocalModels();
  /* a Local model that came, went, or was turned on or off changes what can make each kind */
  const usable = (local.models ?? []).filter((m) => m.on).map((m) => m.id).join();
  React.useEffect(() => { if (local.models) void got.reload(); }, [usable]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = hook.state;
  /* the card open over the page: a provider's id, or 'local' (this computer's models) */
  const [card, setCard] = React.useState<string | null>(null);
  /* a model menu elsewhere asked for a service to be connected (a part of one, as Doubao Speech is Volcengine's: its card) */
  useConnectAsk((id) => setCard(groupLead(id)));
  const shown = card === 'local' ? null : state?.providers.find((p) => p.id === card) ?? null;
  /* a service not connected chosen in a menu: its card, to connect it (a part of one: the whole's card) */
  const connect = (provider: string) => setCard(groupLead(provider));

  return (
    <SettingsPage note={t('settings.models.desc')}>
      {state ? (
        <>
          <ServicesBar hook={hook} onOpen={setCard} local={<LocalModelsChip hook={local} onOpen={() => setCard('local')} />} />
          <SettingsGroup title={t('settings.models.defaults')} footnote={t('settings.models.defaultsNote')}>
            {SERVICE_VERBS.filter((verb) => offered(state, verb)).map((verb) => <DefaultRow key={verb} verb={verb} hook={hook} onConnect={connect} />)}
            <LibraryRow hook={hook} />
            <TranslateRow hook={hook} />
          </SettingsGroup>
        </>
      ) : null}
      <CustomServices hook={hook} adding={0} />
      {shown ? <ProviderDialog provider={shown} hook={hook} onClose={() => setCard(null)} /> : null}
      {card === 'local' ? <LocalModelsDialog hook={local} onClose={() => setCard(null)} /> : null}
    </SettingsPage>
  );
}

/** One kind of media and what it is made with: the model tag, which sets the kind's default here. */
function DefaultRow({ verb, hook, onConnect }: { verb: ProviderVerb; hook: ProvidersHook; onConnect: (provider: string) => void }) {
  const t = useT();
  const state = hook.state!;
  const label = t(`settings.providers.verbs.${verb}`);
  const Icon = KIND_ICON[verb];
  const now = madeWithOf(state, verb);
  /* music and sound effects can be made by nothing (paid generation off) */
  const audio = verb === 'music' || verb === 'sfx';
  return (
    <SettingsItem
      mark={Icon ? <Icon size={17} strokeWidth={1.75} /> : undefined}
      title={label}
      description={t(`settings.models.about.${verb}`)}
      control={(
        <ModelTag verb={verb} state={state} pick={null} label={label} disabled={hook.busy === verb}
          onPick={(pick) => { if (pick) void hook.chooseModel(verb, keyOf(pick.via, pick.model), pick.via); }}
          onConnect={onConnect}
          none={audio ? { label: t('settings.models.none'), on: Boolean(now && 'off' in now), pick: () => void hook.choose(verb, '') } : undefined} />
      )}
    />
  );
}

/**
 * Translating: subtitles in the editor, posts and comments in the Community. By the agent, model and thinking chosen
 * here (the agent's model picker, as the canvas's writing has it), on the person's own subscription; none chosen, the
 * agent the chat is on. Only a change the person makes is kept (the picker says what it shows as it opens). In the
 * browser there are no agents here, so no row: the translation service does it.
 */
function TranslateRow({ hook }: { hook: ProvidersHook }) {
  const t = useT();
  const Picker = studioHost?.canvasWriting?.Picker;
  const saved = hook.state?.translateWith ?? null;
  /* the picker says what it shows as it opens and as its agents load, more than once: only a change after the person
     pressed or typed in it (its menu too, a portal of it) is their choice */
  const touched = React.useRef(false);
  const onSelection = React.useCallback((model: { agent: string; options: Record<string, string | number | boolean> } | null) => {
    if (!touched.current || !model || JSON.stringify(model) === JSON.stringify(saved)) return;
    void hook.setTranslateWith(model);
  }, [hook, saved]);
  if (!Picker) return null;
  return (
    <SettingsItem
      mark={<Languages size={17} strokeWidth={1.75} />}
      title={t('settings.models.translate.title')}
      description={<>{t('settings.models.translate.about')}{saved ? <> <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => { touched.current = false; void hook.setTranslateWith(null); }} data-translate-follow="">{t('settings.models.translate.follow')}</button></> : <> {t('settings.models.translate.following')}</>}</>}
      control={(
        <div data-translate-with={saved?.agent ?? 'chat'} onPointerDownCapture={() => { touched.current = true; }} onKeyDownCapture={() => { touched.current = true; }}>
          <Picker key={JSON.stringify(saved)} isolated initial={saved as HostWritingModel | null} onSelection={onSelection} />
        </div>
      )}
    />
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
  const only: Choice = { value: 'openfilm:library', provider: 'openfilm', name: t('settings.models.library.engine'), model: '' };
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
 * The button showing what makes a kind of media, and its menu: every service that makes it, each with its models.
 * The connected ones first, to choose from (and None); then the others, their models shown as what connecting brings,
 * each opening its card to connect it.
 */
function ModelPicker({ label, connected, waiting, choicesOf, current, busy, empty, onPick, onConnect }: {
  label: string;
  connected: OwnProvider[];
  waiting: OwnProvider[];
  choicesOf: (p: OwnProvider) => Choice[];
  current: Choice | null;
  busy: boolean;
  /** what the button says when nothing is chosen (else "Choose a model") */
  empty?: string;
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
      className={`flex h-10 w-[300px] items-center gap-2.5 rounded-[9px] border px-3 text-left text-[14.5px] text-[var(--text)] transition disabled:opacity-60 ${open ? 'border-[var(--text-muted)]' : 'border-[var(--border)] hover:border-[var(--border-strong)]'}`}>
      {current ? <ProviderMark id={current.provider} size={15} /> : null}
      <span className={`min-w-0 flex-1 truncate ${current ? '' : 'text-[var(--text-muted)]'}`}>
        {current ? current.name : empty ?? t('settings.models.choose')}
      </span>
      <ChevronDown size={15} className="shrink-0 text-[var(--text-muted)]" />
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
          {connected.length ? option(null, t('settings.models.none')) : null}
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
