/**
 * The composer's agent button: which agent is thinking and with what (its model, reasoning effort and speed), and a
 * menu to change them.
 *
 * The menu opens on a heading with a button to Settings → Agents, then lists the agents switched on there (none when
 * only one is: there is nothing to choose, and the heading names it instead), then its model and effort, always, and
 * its speed when it has one (agent-menu-rows.ts), each with its value; pointing at a row opens its choices in a side
 * menu beside it. Choosing leaves both open (a model and an effort are often changed together); a click elsewhere
 * closes them.
 *
 * Nothing can be drawn outside the window, and the two never cover each other: the side menu stands at the card's right,
 * or at its left where the right has no room, and the card stays under its button. Only where neither side has room
 * enough does the card slide left to make it. The card grows to fit its values on one line, up to half the window.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, KeyRound, Settings } from 'lucide-react';
import { keepFocus, Popover } from './Popover';
import { useT, useUiLocale } from '@/i18n';
import { useFestival } from 'openfilm/studio-ui/components/festival/campaign.ts';
import { deepSeekOffer } from '@/i18n/deepseek-offer';
import { deepSeekModelOffer } from '../../../src/deepseek-offer.mjs';
import { Tooltip } from '@/components/Tooltip';
import { AgentIcon } from '@/components/AgentIcons';
import { BrandLogo } from '@/components/BrandLogo';
import { desktopBridge, type LocalAgentId, type RosterAgent } from '@/lib/desktop-bridge';
import { agentModelSummary, agentOptions, currentAgent, effectivePrefs, offeredChoices, offeredOption, optionLabel, optionValue, shownAgents, useLocalAgents } from '@/state/local-agent-store';
import { chatLayer } from '@/lib/chat-layer';
import { isSpeed, menuOptions, type MenuOption } from '@/lib/agent-menu-rows';
import { writingModel } from '@/lib/writing-menu';

/** Preferred minimum widths, with room to grow for a model name even in the narrowest desktop chat. */
const CARD_W = 236;
const CARD_W_ONE_AGENT = 204;
const CARD_MAX_W = 300;
const SIDE_MIN_W = 156;
/** the narrowest the card gets in a narrow chat */
const CARD_MIN_W = 150;
const SIDE_GAP = 2;
const EDGE = 8;
/** how long a side menu stays once the pointer leaves its row (to cross the gap into it) */
const SIDE_CLOSE_MS = 120;

/* a note in the card (nothing to choose yet, or why): the menu's small muted type, inset as its lines */
const NOTE = 'px-[var(--menu-row-px)] py-1.5 text-[length:var(--menu-font-small)] leading-[18px] text-[var(--menu-muted)]';

/** The monochrome mark for each model provider. */
const MODEL_PROVIDER_ICONS = new Map<string, React.ReactNode>([
  ['anthropic', <AgentIcon id="claude" size={14} />],
  ['openai', <AgentIcon id="codex" size={14} />],
  ['google', <AgentIcon id="gemini" size={14} />],
  ['tencent', <AgentIcon id="hunyuan" size={14} />],
  ['deepseek', <AgentIcon id="deepseek" size={14} />],
  ['minimax', <AgentIcon id="minimax" size={14} />],
]);

type Option = MenuOption;

/** A row's choices: those the agent offers there, or its one value when that is all it has (a "default" too). */
function rowChoices(agent: LocalAgentId, o: Option, chosen: unknown): NonNullable<Option['options']> {
  if (o.fixed) return o.options!.slice(0, 1);
  return offeredChoices(agent, o, chosen);
}

/** Why the agent could not be started for its settings, as it said, on a few lines; none when it started and offered none. */
function failureReason(error: { text: string } | undefined): string | null {
  if (!error || error.text === 'no options') return null;
  return error.text.replace(/\s+/g, ' ').trim().slice(0, 400) || null;
}

export function ChatAgentIcon({ id, size = 14 }: { id: LocalAgentId; size?: number }) {
  if (id === 'openfilm') return <BrandLogo size={size} />;
  if (id === 'byok') return <KeyRound size={size} />;
  return <AgentIcon id={id} size={size} />;
}

export function CanvasModelPicker({ triggerClassName, isolated, onSelection, initial }: {
  triggerClassName?: string;
  isolated?: boolean;
  onSelection?: (model: ReturnType<typeof canvasWritingModel>) => void;
  /** isolated: the agent and options it opens on (a choice kept elsewhere, as Settings › Services › Translate's); else the chat's */
  initial?: { agent: string; options: Record<string, string | number | boolean> } | null;
}) {
  return <div className="of-chat min-w-0" data-canvas-writing-model="">
    {isolated ? <IsolatedModelPicker triggerClassName={triggerClassName} onSelection={onSelection} initial={initial ?? null} />
      : <ModelPopover placement="top" triggerClassName={triggerClassName} />}
  </div>;
}

export function canvasWritingModel() {
  const state = useLocalAgents.getState();
  return writingModel(state, currentAgent(state), state.prefs);
}

function IsolatedModelPicker({ triggerClassName, onSelection, initial }: {
  triggerClassName?: string;
  onSelection?: (model: ReturnType<typeof canvasWritingModel>) => void;
  initial: { agent: string; options: Record<string, string | number | boolean> } | null;
}) {
  const state = useLocalAgents();
  /* a choice kept elsewhere: its agent, its options over that agent's own */
  const [picked, setPicked] = React.useState<LocalAgentId | undefined>(() => (initial?.agent as LocalAgentId | undefined));
  const [prefs, setPrefs] = React.useState<typeof state.prefs>(() => (initial
    ? { ...state.prefs, [initial.agent]: { ...(state.prefs as Record<string, Record<string, unknown> | undefined>)[initial.agent], ...initial.options } }
    : state.prefs));
  const agent = picked ?? currentAgent(state);
  const selection = JSON.stringify(writingModel(state, agent, prefs));
  React.useEffect(() => { onSelection?.(JSON.parse(selection)); }, [onSelection, selection]);
  return <ModelPopover placement="top" triggerClassName={triggerClassName} agent={agent} prefs={prefs} isolated
    onPick={setPicked} onPref={(id, option, value) => setPrefs((was) => ({ ...was, [id]: { ...was[id], [option]: value } }))} />;
}

/**
 * The composer's agent menu. In a conversation, `agent` and `prefs` are the ones it goes on with (lib/conversation-agent),
 * and `onPick` and `onPref` keep a change on it too; without them, the agent and options picked last.
 */
export function ModelPopover({ placement = 'bottom', align = 'start', agent: conversationAgent, prefs: conversationPrefs, onPick, onPref, triggerClassName, isolated, compact }: {
  placement?: 'top' | 'bottom' | 'auto';
  align?: 'start' | 'end';
  /** Chat's home: the model alone, in the page's own button */
  compact?: boolean;
  triggerClassName?: string;
  agent?: LocalAgentId;
  prefs?: Partial<Record<LocalAgentId, Record<string, unknown>>>;
  onPick?: (agent: LocalAgentId) => void;
  onPref?: (agent: LocalAgentId, configId: string, value: unknown) => void;
  isolated?: boolean;
} = {}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  /** the option whose side menu is open */
  const [side, setSide] = React.useState<string | null>(null);
  /** how far the card has slid left to make room for a side menu, where neither side of it had enough; kept within the window on resize */
  const [cardShift, setCardShift] = React.useState(0);
  const [sideStyle, setSideStyle] = React.useState<React.CSSProperties | null>(null);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const sideRef = React.useRef<HTMLDivElement | null>(null);
  const rowRefs = React.useRef<Record<string, HTMLElement | null>>({});
  const closeTimer = React.useRef<number | null>(null);
  const stopTimer = () => { if (closeTimer.current) { window.clearTimeout(closeTimer.current); closeTimer.current = null; } };
  const showSide = (id: string) => { stopTimer(); setSide(id); };
  const hideSideSoon = () => { stopTimer(); closeTimer.current = window.setTimeout(() => setSide(null), SIDE_CLOSE_MS); };
  React.useEffect(() => { if (!open) { stopTimer(); setSide(null); setCardShift(0); } }, [open]);
  React.useEffect(() => stopTimer, []);
  /* the window's width while open: the card and the side menu share it */
  const [windowW, setWindowW] = React.useState(() => window.innerWidth);
  React.useEffect(() => {
    if (!open) return;
    const read = () => setWindowW(window.innerWidth);
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [open]);
  const room = windowW - 2 * EDGE - SIDE_GAP;
  const cardLimit = Math.min(CARD_MAX_W, Math.max(CARD_MIN_W, Math.floor(room / 2)));

  const la = useLocalAgents();
  const { hydrate, refresh, ensureOptions } = la;
  React.useEffect(() => { hydrate(); }, [hydrate]);
  const agent = conversationAgent ?? currentAgent(la);
  const shown = shownAgents(la.roster);
  const ready = (id: LocalAgentId) => shown.find((a) => a.id === id)?.status === 'ready';
  const selectedReady = ready(agent);
  const configurationRevision = la.roster?.find((a) => a.id === agent)?.configurationRevision;
  const agentPath = la.roster?.find((a) => a.id === agent)?.path;
  React.useEffect(() => { if (selectedReady) void ensureOptions(agent); }, [agent, selectedReady, configurationRevision, agentPath, ensureOptions]);
  React.useEffect(() => {
    if (!open) return;
    void refresh();
    if (useLocalAgents.getState().roster?.some((a) => a.id === agent && a.shown && a.status === 'ready')) void ensureOptions(agent, { retry: true });
  }, [open, agent, refresh, ensureOptions]);

  const picked = conversationPrefs ?? la.prefs;
  const options = agentOptions({ ...la, prefs: picked }, agent);
  const prefs = effectivePrefs(picked, agent, la.roster, options);
  const catalog = la.roster?.find((a) => a.id === agent)?.catalog;
  const selectedModel = options?.find((o) => o.category === 'model')?.currentValue;
  const unknownParameters = catalog && typeof selectedModel === 'string' && !catalog.byModel[selectedModel];
  const defaultOption = unknownParameters ? t(catalog.refreshing ? 'composer.optionUpdating' : 'composer.optionUnavailable') : t('composer.optionDefault');
  const optionsError: { text: string; code?: string } | undefined = la.optionsError[agent] ?? (catalog?.error ? { text: catalog.error } : undefined);
  const rows = options?.length ? menuOptions(options, defaultOption).filter((o) => offeredOption(agent, la.roster, o)) : [];
  const summary = agentModelSummary(options, prefs);
  const triggerModel = summary.model;
  const triggerEffort = rows.some((o) => o.category === 'thought_level' && !o.fixed) ? summary.effort : null;
  const valueOf = (o: Option) => (o.fixed ? (optionLabel(options, o.id, optionValue(options, prefs, o.id)) ?? o.options![0]!.name)
    : (o.category === 'model' ? triggerModel : null) ?? optionLabel(options, o.id, optionValue(options, prefs, o.id)) ?? '');
  const rowLabel = (o: Option) => (o.category === 'model' ? t('composer.model') : o.category === 'thought_level' ? t('composer.effort') : isSpeed(o) ? t('composer.speed') : o.name);
  const nameOf = (a: RosterAgent) => (a.id === 'byok' ? t('composer.agentOwnKey') : a.name);

  /* an agent that is not ready: what it needs, said here; setting it up is Settings → Agents */
  const statusOf = (a: RosterAgent): string | null => {
    if (a.status === 'ready') return null;
    if (a.status === 'checking') return t('composer.agentLoading');
    if (a.status === 'missing') return t('composer.agentNotFound');
    if (a.status === 'waiting') return t('composer.agentWaiting');
    /* OpenFilm's service not reached a moment: asked again by itself, the chat staying with it meanwhile */
    if (a.status === 'offline') return t('composer.agentOffline');
    return t('composer.agentSetUp');
  };
  const chooseAgent = (a: RosterAgent) => {
    setSide(null);
    if (a.status === 'ready') { if (!isolated) la.pick(a.id); onPick?.(a.id); return; }
    if (a.status === 'checking' || a.status === 'waiting') return;
    /* not connected, signed out, not found, no key: set up in Settings → Agents, where connecting and signing in are */
    setOpen(false);
    desktopBridge()?.openSettings?.('agents');
  };
  const openSettings = () => { setOpen(false); desktopBridge()?.openSettings?.('agents'); };
  const current = shown.find((a) => a.id === agent);
  const festival = useFestival();
  const copy = deepSeekOffer[useUiLocale() === 'zh-CN' ? 'zh-CN' : 'en'];
  // Isolated service pickers can be embedded in media-generation and publishing forms.
  // Keep the chat offer separate from the price of those actions.
  const offerFor = (id: unknown) => isolated ? null : deepSeekModelOffer(festival, current, id);
  const offer = offerFor(optionValue(options, prefs, 'model'));
  const label = <span className="of-chat-offer">{copy.free}</span>;
  const choosing = side ? rows.find((o) => o.id === side) : undefined;
  const chosenValue = (o: Option) => (o.fixed ? o.options![0]!.value : optionValue(options, prefs, o.id));
  /* a fixed row's one value is already the one in use */
  const pickChoice = (o: Option, value: unknown) => { if (!o.fixed) { if (!isolated) la.setPref(agent, o.id, value); onPref?.(agent, o.id, value); } };

  /* Keep the side menu beside its row and inside the window, including when an agent adds choices while it is open
     or the window's height changes. Measure again after width/height constraints change the rendered menu. */
  const sidePainted = sideStyle !== null;
  React.useLayoutEffect(() => {
    const card = cardRef.current;
    const row = choosing ? rowRefs.current[choosing.id] : null;
    const el = sideRef.current;
    if (!open || !choosing || !card || !row || !el) { setSideStyle(null); return; }
    const update = () => {
      const c = card.getBoundingClientRect();
      const width = window.innerWidth;
      const height = window.innerHeight;
      const sideMax = Math.max(0, width - 2 * EDGE - SIDE_GAP - c.width);
      const minWidth = Math.min(SIDE_MIN_W, sideMax);
      const maxHeight = Math.max(0, height - 2 * EDGE);
      const w = Math.min(sideMax, Math.max(minWidth, el.offsetWidth));
      const h = Math.min(el.offsetHeight, maxHeight);
      const baseLeft = c.left + cardShift;
      const baseRight = c.right + cardShift + SIDE_GAP;
      let shift = 0;
      let left = baseRight;
      const need = baseRight + w - (width - EDGE);
      if (need > 0 && baseLeft - SIDE_GAP - w >= EDGE) left = baseLeft - SIDE_GAP - w;
      else if (need > 0) {
        shift = Math.min(need, Math.max(0, baseLeft - EDGE));
        left -= shift;
      }
      if (shift !== cardShift) setCardShift(shift);
      left = Math.max(EDGE, Math.min(left, width - EDGE - w));
      const top = Math.max(EDGE, Math.min(row.getBoundingClientRect().top - 4, height - EDGE - h));
      setSideStyle((previous) => previous?.left === left && previous.top === top && previous.minWidth === minWidth
        && previous.maxWidth === sideMax && previous.maxHeight === maxHeight ? previous
        : { position: 'fixed', left, top, zIndex: 10001, minWidth, width: 'max-content', maxWidth: sideMax, maxHeight });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    observer.observe(card);
    observer.observe(row);
    // The parent Popover also moves on resize/scroll. Read after its React update has committed.
    let frame = 0;
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the open row
  }, [open, choosing?.id, cardShift, sidePainted, room]);

  const sideMenu = open && choosing && typeof document !== 'undefined' ? createPortal(
    /* the popup menu (Studio's globals.css .of-menu) */
    <div ref={sideRef} onMouseEnter={() => showSide(choosing.id)} onMouseLeave={hideSideSoon} className="of-menu"
      style={{ overflowY: 'auto', ...(sideStyle ?? { position: 'fixed', left: -9999, top: 0 }) }}>
      {/* The model's maker for OpenFilm, then its name; the choices follow Settings' order and visibility. */}
      {rowChoices(agent, choosing, chosenValue(choosing)).map((choice) => {
        const selected = chosenValue(choosing) === choice.value;
        const promoted = !choice.disabled && choosing.category === 'model' && offerFor(choice.value);
        return (
          <button key={String(choice.value)} type="button" onMouseDown={keepFocus}
            disabled={choice.disabled} title={choice.disabled ? t('composer.modelUnavailableInfo') : undefined}
            onClick={() => pickChoice(choosing, choice.value)} className="of-menu-item disabled:cursor-default">
            {agent === 'openfilm' && choosing.category === 'model' ? (
              <span aria-hidden className="of-menu-icon">
                {MODEL_PROVIDER_ICONS.get(String(choice.value).split('/', 1)[0])}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]">{choice.name}</span>
            {promoted ? label : null}
            {choice.disabled ? <span className="of-menu-hint">{t('composer.modelUnavailable')}</span> : null}
            {/* the tick on the one in use; its room kept on the others, so the menu keeps its width as it changes */}
            <Check aria-hidden className={selected ? undefined : 'invisible'} />
          </button>
        );
      })}
    </div>,
    chatLayer(),
  ) : null;

  return (
    <>
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement={placement}
      align={align}
      bare
      shrinks={!compact}
      insideRefs={[sideRef]}
      trigger={
        <Tooltip label={t('composer.model')}>
          <button type="button" onMouseDown={keepFocus} data-home-agent={compact ? '' : undefined}
            aria-expanded={open}
            className={triggerClassName ? `group max-w-full ${triggerClassName}` : 'group inline-flex min-h-8 max-w-full items-center rounded-xl px-2 py-1 text-left text-[12.5px] leading-4 font-medium transition hover:bg-[var(--bg-hover)]'}>
            {compact ? <>
              <ChatAgentIcon id={agent} size={15} />
              <span className={offer ? 'of-chat-offer-model whitespace-nowrap' : undefined}>{(ready(agent) && triggerModel) || (current ? nameOf(current) : t('composer.agentNone'))}</span>
              {offer ? label : null}
              <ChevronDown size={14} className={offer ? 'shrink-0' : undefined} aria-hidden />
            </> : /* always one line: what finds no room beside the name goes to a second line, which is not shown (the effort
                first, then the offer); a name longer than the whole line ends in … */
            <span data-model-line="" className={`flex h-[18px] min-w-0 flex-wrap content-start gap-x-1.5 overflow-hidden leading-[18px] ${triggerClassName ? '' : 'justify-end'}`}>
              <span className="flex h-[18px] min-w-0 max-w-full items-center gap-1.5">
                <span className={triggerClassName ? 'shrink-0' : 'shrink-0 text-[var(--text-muted)]'}><ChatAgentIcon id={agent} size={triggerClassName ? 14 : 13} /></span>
                <span className={triggerClassName ? 'truncate' : 'truncate text-[var(--text-muted)] transition group-hover:text-[var(--text)]'}>
                  {(ready(agent) && triggerModel) || (current ? nameOf(current) : t('composer.agentNone'))}
                </span>
              </span>
              {offer ? label : null}
              {ready(agent) && triggerEffort ? <span className="shrink-0 whitespace-nowrap text-[var(--text-muted)]">{triggerEffort}</span> : null}
            </span>}
            {!compact && triggerClassName ? <ChevronDown size={13} className="shrink-0" /> : null}
          </button>
        </Tooltip>
      }
    >
      {/* the popup menu (Studio's globals.css .of-menu) */}
      <div ref={cardRef} className="of-menu max-h-[var(--popover-max-h)] overflow-y-auto" style={{
        width: 'max-content', minWidth: Math.min(shown.length > 1 ? CARD_W : CARD_W_ONE_AGENT, cardLimit), maxWidth: cardLimit,
        transform: cardShift ? `translateX(-${cardShift}px)` : undefined,
      }}>
        {shown.length === 0 && la.roster ? (
          <div className={NOTE}>
            {t('composer.agentNoneShown')}{' '}
            <button type="button" onMouseDown={keepFocus} onClick={openSettings} className="text-[var(--text)] underline underline-offset-2">{t('composer.openSettings')}</button>
          </div>
        ) : (
          <>
            {/* the heading, and Settings → Agents beside it (where agents are switched on, connected and signed in) */}
            <div className="of-menu-header gap-2 pr-0.5">
              <span className="min-w-0 flex-1 truncate">{shown.length > 1 ? t('composer.agentSection') : current ? nameOf(current) : t('composer.agentSection')}</span>
              <Tooltip label={t('composer.openSettings')}>
                <button type="button" aria-label={t('composer.openSettings')} onMouseDown={keepFocus} onMouseEnter={hideSideSoon} onClick={openSettings}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--menu-row-radius)] text-[var(--menu-muted)] outline-none transition hover:bg-[var(--menu-hover)] hover:text-[var(--menu-text)] focus-visible:bg-[var(--menu-hover)]">
                  <Settings size={13} />
                </button>
              </Tooltip>
            </div>
            {shown.length > 1 ? (
              <>
                {shown.map((a) => {
                  const status = statusOf(a);
                  return (
                    <button key={a.id} type="button" onMouseDown={keepFocus} onMouseEnter={hideSideSoon} onClick={() => chooseAgent(a)} className="of-menu-item">
                      {/* an agent not ready yet reads so: its mark and name muted, what it needs on the right */}
                      <span className={`of-menu-icon ${status ? 'text-[var(--menu-muted)]' : ''}`}><ChatAgentIcon id={a.id} /></span>
                      <span className={`min-w-0 flex-1 truncate ${status ? 'text-[var(--menu-muted)]' : ''}`}>{nameOf(a)}</span>
                      {agent === a.id && !status ? <Check aria-hidden />
                        : status ? <span className="of-menu-hint min-w-0 max-w-[55%] truncate" title={status}>{status}</span> : null}
                    </button>
                  );
                })}
                <div className="of-menu-sep" />
              </>
            ) : null}
            {!ready(agent) ? (
              <div className={NOTE}>
                {current ? `${nameOf(current)}: ${statusOf(current) ?? ''}` : t('composer.agentLoading')}{' '}
                <button type="button" onMouseDown={keepFocus} onClick={openSettings} className="text-[var(--text)] underline underline-offset-2">{t('composer.openSettings')}</button>
              </div>
            ) : rows.length === 0 ? (
              <p className={NOTE}>
                {optionsError
                  ? <>
                    {optionsError.code === 'outdated' ? t('composer.agentOutdated') : t('composer.agentOptionsFailed')} <button type="button" onMouseDown={keepFocus} onClick={() => void la.ensureOptions(agent, { retry: true })} className="text-[var(--text)] underline underline-offset-2">{t('project.retry')}</button>
                    {/* what the agent said, so the person can fix it (a setting it cannot read) or tell us */}
                    {failureReason(optionsError) ? (
                      <span className="mt-1 line-clamp-4 block select-text break-words text-[11.5px] text-[var(--text-faint)]" title={optionsError.text}>{failureReason(optionsError)}</span>
                    ) : null}
                  </>
                  : t('composer.agentLoading')}
              </p>
            ) : rows.map((o, i) => {
              const value = valueOf(o);
              return <React.Fragment key={o.id}>
                {i > 0 ? <div className="of-menu-sep" /> : null}
                {/* its name, its value as the line's hint, the arrow to its choices */}
                <button type="button" data-agent-option={o.id} ref={(el) => { rowRefs.current[o.id] = el; }} aria-haspopup="menu" aria-expanded={side === o.id}
                  onMouseDown={keepFocus} onMouseEnter={() => showSide(o.id)} onMouseLeave={hideSideSoon} onFocus={() => showSide(o.id)}
                  onClick={() => showSide(o.id)}
                  data-active={side === o.id ? '' : undefined} className="of-menu-item">
                  <span className="shrink-0">{rowLabel(o)}</span>
                  <span className="of-menu-hint min-w-0 flex-1 truncate text-right" title={value}>{value}</span>
                  {offer && o.category === 'model' ? label : null}
                  <ChevronRight aria-hidden />
                </button>
              </React.Fragment>;
            })}
          </>
        )}
      </div>
    </Popover>
    {sideMenu}
    </>
  );
}

export { Popover } from './Popover';
