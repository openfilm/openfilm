/**
 * The chat's agent and its options, for the composer's agent menu (ModelPopover).
 *
 * Which agents there are, whether each is connected and whether the person switched it on for the chat, is the app's
 * roster (apps/desktop/src/agent-roster.mjs; Settings → Agents changes it): the menu lists the agents switched on,
 * and the chat uses the one picked while it is on and ready, else the first one that is.
 *
 * Kept here, on this computer: which agent was picked, the options picked for each (model, reasoning effort, speed:
 * ACP configOption ids) and the option list each last reported, so the menu shows "6 Astra · Medium" before the
 * first message (the list only comes with a session).
 */
import { create } from 'zustand';
import { isAgentId as isAgent } from '../../../src/agent-definitions.mjs';
import { EFFORT_NAMES } from '../../../src/effort-levels.mjs';
import { orderedModels } from '../../../src/openfilm-models.mjs';
import {
  desktopBridge,
  type LocalAgentId,
  type LocalAgentSessionInfo,
  type RosterAgent,
} from '@/lib/desktop-bridge';
import { forgetLocalAgentSessions } from '@/lib/local-agent-run';
import { staysWith } from '../lib/conversation-agent.ts';

export type AgentPick = LocalAgentId;

type ConfigOptions = NonNullable<LocalAgentSessionInfo['configOptions']>;

interface Persisted {
  picked: LocalAgentId;
  prefs: Partial<Record<LocalAgentId, Record<string, unknown>>>;
  options: Partial<Record<LocalAgentId, ConfigOptions>>;
}

interface LocalAgentStore extends Persisted {
  hydrated: boolean;
  /** The roster as the app last told it; null = not told yet (or not in the app). */
  roster: RosterAgent[] | null;
  /**
   * Asking an agent for its option list failed (its adapter would not start): the menu says so, with what it said
   * (`text`) and why, when known (`code`: 'outdated', a Codex older than the chat needs).
   */
  optionsError: Partial<Record<LocalAgentId, { text: string; code?: string }>>;
  /** A live session's current values apply to the catalog revision it reported against. */
  reportedRevision: Partial<Record<LocalAgentId, number>>;
  hydrate(): void;
  refresh(): Promise<void>;
  pick(agent: LocalAgentId): void;
  setPref(agent: LocalAgentId, configId: string, value: unknown): void;
  /** The option list a session reported, kept for the menu. */
  noteOptions(agent: LocalAgentId, options: ConfigOptions | null): void;
  /** Ask for options without a prompt. `retry` also refreshes an old catalog when the menu opens. */
  ensureOptions(agent: LocalAgentId, opts?: { retry?: boolean }): Promise<void>;
}

const probing = new Set<LocalAgentId>();
/** Reuse recent catalogs; opening the menu later discovers models released while the app stays open. */
const OPTIONS_MAX_AGE = 5 * 60 * 1000;
const askedThisLaunch = new Map<LocalAgentId, { key: string; at: number }>();

/** A selected model can have different effort/speed options from the agent's default model. */
function probeModel(state: Persisted & { roster?: RosterAgent[] | null }, agent: LocalAgentId): string | undefined {
  const option = (state.roster?.find((a) => a.id === agent)?.catalog?.options ?? state.options[agent])?.find((o) => o.category === 'model');
  const model = option && state.prefs[agent]?.[option.id];
  if (agent === 'cursor' && typeof model === 'string') {
    const legacy = /^([^\[]+)\[([^\]]*)\]$/.exec(model);
    if (legacy) return legacy[1];
  }
  return typeof model === 'string' && option?.options?.some((o) => o.value === model) ? model : undefined;
}

const probeKey = (agent: LocalAgentId, model: string | undefined, roster: RosterAgent | undefined) =>
  JSON.stringify([agent, model, roster?.configurationRevision ?? 0, roster?.path ?? null]);

const KEY = 'openfilm.local-agents.v2';

function load(): Persisted {
  const empty: Persisted = { picked: 'claude', prefs: {}, options: {} };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? window.localStorage.getItem('openfilm.local-agents.v1') ?? 'null') as Partial<Persisted> | null;
    if (!raw) return empty;
    return {
      picked: isAgent(raw.picked) ? raw.picked : 'claude',
      prefs: raw.prefs && typeof raw.prefs === 'object' ? raw.prefs : {},
      options: raw.options && typeof raw.options === 'object' ? raw.options : {},
    };
  } catch {
    return empty;
  }
}

function save(s: Persisted): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ picked: s.picked, prefs: s.prefs, options: s.options }));
  } catch { /* private mode */ }
}

type OwnModel = NonNullable<RosterAgent['byok']>['models'][number];

/** The own key's models, as Settings sets them up (the first one to begin with). */
function byokModels(roster: RosterAgent[] | null): OwnModel[] {
  return roster?.find((a) => a.id === 'byok')?.byok?.models ?? [];
}

/**
 * Which own model a pick is: its id, or, picked before each model was set up on its own, the model's name at the
 * service (that model kept its name there). Null for one no longer set up.
 */
function ownModelPicked(models: OwnModel[], picked: unknown): OwnModel | null {
  const value = String(picked ?? '');
  return models.find((m) => m.id === value) ?? models.find((m) => m.model === value) ?? null;
}

/** A cached catalog or a live agent may still call the same effort "Extra high". Keep its original value. */
function displayOption(option: ConfigOptions[number]): ConfigOptions[number] {
  if (option.category !== 'thought_level' || !option.options) return option;
  return { ...option, options: option.options.map((choice) =>
    choice.value === 'xhigh' || /^extra[ _-]high$/i.test(choice.name) ? { ...choice, name: EFFORT_NAMES.xhigh } : choice) };
}

/**
 * An agent's option list, for the menu. The own key's is its models, and the efforts of the one picked when it offers
 * more than one, from Settings: no session has to start to know them (the app's own agent reports the same `model` and
 * `effort` options, apps/desktop/src/pi-config.mjs). The person's own agents' is the one a session last reported.
 */
export function agentOptions(state: Pick<LocalAgentStore, 'options' | 'roster'> & Partial<Pick<LocalAgentStore, 'prefs' | 'reportedRevision'>>, agent: LocalAgentId): ConfigOptions | undefined {
  const catalog = state.roster?.find((a) => a.id === agent)?.catalog;
  const catalogModel = catalog?.options.find((o) => o.category === 'model');
  if (catalog && catalogModel) {
    if (!catalog.models.length) return [];
    const cached = state.options[agent];
    const reported = state.reportedRevision?.[agent] === (catalog.revision ?? 0);
    const picked = state.prefs?.[agent]?.[catalogModel.id];
    const has = (value: unknown) => catalog.models.some((m) => m.id === value);
    const current = reported ? cached?.find((o) => o.category === 'model')?.currentValue : catalogModel.currentValue;
    const model = has(picked) ? String(picked) : has(current) ? String(current) : catalog.models.find((m) => m.shown)?.id ?? catalog.models[0]!.id;
    const choices = catalog.models.map((m) => ({ value: m.id, name: m.name, hidden: !m.shown }));
    const matching = cached?.find((o) => o.category === 'model')?.currentValue === model ? cached.filter((o) => o.category !== 'model') : [];
    return [{ ...catalogModel, name: catalogModel.name ?? 'Model', currentValue: model, options: choices },
      ...(catalog.byModel[model] ?? matching).map((o) => {
        const value = reported ? matching.find((held) => held.id === o.id)?.currentValue : undefined;
        const valid = value !== undefined && (!o.options?.length || o.options.some((choice) => choice.value === value));
        return displayOption({ ...o, name: o.name ?? o.id, ...(valid ? { currentValue: value } : {}) });
      })];
  }
  if (agent === 'openfilm') {
    const settings = state.roster?.find((a) => a.id === 'openfilm')?.openfilm;
    if (settings) {
      const models = settings.models.filter((m) => m.shown);
      if (!models.length) return undefined;
      const available = models.filter((m) => m.available);
      const model = available.find((m) => m.id === state.prefs?.openfilm?.model) ?? available.find((m) => m.id === settings.model) ?? available[0];
      const options: ConfigOptions = [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model?.id, options: models.map((m) => ({ value: m.id, name: m.name, disabled: !m.available })) }];
      if (model?.levels && model.levels.length > 1) options.push({ id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: model.effort,
        options: model.levels.map((level) => ({ value: level, name: EFFORT_NAMES[level] ?? level })) });
      return options;
    }
  }
  if (agent !== 'byok') {
    let options = state.options[agent];
    if (agent === 'openfilm' && options) {
      const settings = state.roster?.find((a) => a.id === 'openfilm')?.openfilm;
      options = options.map((o) => {
        if (o.category !== 'model') return o;
        const choices = orderedModels(o.options ?? [], settings ?? {}, (m) => m.value);
        return { ...o, options: choices, currentValue: choices.some((c) => c.value === o.currentValue) ? o.currentValue : choices.find((c) => c.value === settings?.model)?.value ?? choices[0]?.value };
      });
    }
    const model = options?.find((o) => o.category === 'model');
    const picked = model && state.prefs?.[agent]?.[model.id];
    // Until the new model answers, none of the previous model's effort/speed/context options belong in its menu.
    if (model && picked != null && picked !== model.currentValue) {
      return options?.filter((o) => o.category === 'model' || o.category === 'mode' || o.category === 'permissions');
    }
    return options?.map(displayOption);
  }
  const models = byokModels(state.roster);
  if (!models.length) return undefined;
  const model = ownModelPicked(models, state.prefs?.byok?.model) ?? models[0]!;
  const options: ConfigOptions = [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model.id, options: models.map((m) => ({ value: m.id, name: m.name })) }];
  if (model.levels.length > 1) {
    options.push({ id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: model.effort,
      options: model.levels.map((l) => ({ value: l, name: EFFORT_NAMES[l] ?? l })) });
  }
  return options;
}

/** Which of an agent's options the menu offers. The app's own agent offers its models and their efforts, and no OpenAI fast mode. */
export function offeredOption(agent: LocalAgentId, _roster: RosterAgent[] | null, option: { id: string; category?: string; name: string }): boolean {
  if (agent !== 'byok') return true;
  return !(/^(fast|fast-mode|speed)$/i.test(option.id) || option.category === 'speed');
}

/**
 * The choices a menu row offers, after the person's model visibility settings. Native Default choices reset effort.
 */
export function offeredChoices<T extends { value: unknown; hidden?: boolean }>(agent: LocalAgentId, option: { id: string; category?: string; options?: T[] }, _chosen: unknown): T[] {
  const all = (option.options ?? []).filter((choice) => !choice.hidden);
  if (agent !== 'claude') return all;
  const choices = all.filter((choice) => choice.value !== 'default');
  return choices;
}

/** The agents the menu lists: the ones switched on in Settings, in the roster's order. */
export function shownAgents(roster: RosterAgent[] | null): RosterAgent[] {
  return (roster ?? []).filter((a) => a.shown);
}

/**
 * The agent the chat uses: the one picked while the chat stays with it (lib/conversation-agent staysWith: ready, or
 * held up on its own side only, as OpenFilm's while its service cannot be reached), else the first shown one that is
 * ready.
 */
export function currentAgent(state: Pick<LocalAgentStore, 'picked' | 'roster'>): LocalAgentId {
  const shown = shownAgents(state.roster);
  const picked = shown.find((a) => a.id === state.picked);
  if (staysWith(picked) || !state.roster) return state.picked;
  return shown.find((a) => a.status === 'ready')?.id ?? picked?.id ?? shown[0]?.id ?? state.picked;
}

let listening = false;
let rosterRevision = 0;

export const useLocalAgents = create<LocalAgentStore>((set, get) => ({
  picked: 'claude',
  prefs: {},
  options: {},
  hydrated: false,
  roster: null,
  optionsError: {},
  reportedRevision: {},
  hydrate() {
    if (get().hydrated) return;
    set({ ...load(), hydrated: true });
    const api = desktopBridge()?.agents;
    if (api && !listening) {
      listening = true;
      api.onChange((roster) => {
        rosterRevision++;
        /* an agent that stopped being ready: what its sessions held goes (it may be another account next time) */
        for (const before of get().roster ?? []) {
          const now = roster.find((a) => a.id === before.id);
          if (before.configurationRevision !== now?.configurationRevision || before.status !== 'ready' && now?.status === 'ready') askedThisLaunch.delete(before.id);
          if (before.configurationRevision !== now?.configurationRevision) forgetLocalAgentSessions(before.id);
          if (before.catalog?.revision !== now?.catalog?.revision) forgetLocalAgentSessions(before.id);
          if (before.status === 'ready' && now?.status !== 'ready') forgetLocalAgentSessions(before.id);
          /* other models (the own key's): its sessions were closed for the next ones to use them */
          else if (JSON.stringify(byokModels([before])) !== JSON.stringify(byokModels(now ? [now] : []))) forgetLocalAgentSessions(before.id);
        }
        set({ roster });
      });
    }
    void get().refresh();
  },
  async refresh() {
    const revision = rosterRevision;
    const roster = await desktopBridge()?.agents?.list().catch(() => null);
    if (roster && revision === rosterRevision) set({ roster });
  },
  pick(picked) {
    set({ picked });
    save(get());
  },
  setPref(agent, configId, value) {
    const model = agentOptions(get(), agent)?.find((o) => o.category === 'model');
    const before = get().prefs[agent] ?? {};
    const changingModel = model?.id === configId && value !== (before[configId] ?? model.currentValue);
    // A new model starts with its own defaults; parameters from a different model are not global agent settings.
    const prefs = { ...get().prefs, [agent]: { ...(changingModel ? {} : before), [configId]: value } };
    set({ prefs });
    save(get());
    if (model?.id === configId) void get().ensureOptions(agent);
  },
  noteOptions(agent, options) {
    if (!options) return;
    let prefs = get().prefs;
    /* Before Cursor's parameterized picker, a model id included effort/speed/context in brackets. Keep that
       selection when replacing the old catalog with the model and its separately configurable parameters. */
    const legacy = agent === 'cursor' && typeof prefs.cursor?.model === 'string' ? /^([^\[]+)\[([^\]]*)\]$/.exec(prefs.cursor.model) : null;
    if (legacy && options.find((o) => o.category === 'model')?.options?.some((o) => o.value === legacy[1])) {
      const values = Object.fromEntries(legacy[2]!.split(',').map((part) => part.split('=').map((s) => s.trim())));
      const picked: Record<string, unknown> = { ...prefs.cursor, model: legacy[1] };
      for (const option of options) {
        const value = option.category === 'thought_level' ? values.reasoning_effort ?? values.effort ?? values.reasoning : values[option.id];
        if (!(option.id in picked) && option.options?.some((o) => o.value === value)) picked[option.id] = value;
      }
      prefs = { ...prefs, cursor: picked };
    }
    set({ prefs, options: { ...get().options, [agent]: options },
      reportedRevision: { ...get().reportedRevision, [agent]: get().roster?.find((a) => a.id === agent)?.catalog?.revision ?? 0 } });
    save(get());
  },
  async ensureOptions(agent, { retry = false } = {}) {
    const catalog = get().roster?.find((a) => a.id === agent)?.catalog;
    if (catalog) {
      const model = probeModel(get(), agent);
      // The main process refreshes all models together; selecting one only changes its background priority.
      void desktopBridge()?.agents?.refreshModels?.(agent, { model, fresh: retry && Boolean(catalog.error) }).catch(() => {});
      return;
    }
    /* the own key's are known from Settings (agentOptions); a failed probe is not tried again on every render, each
       try being a whole session of the agent's */
    if (agent === 'byok' || agent === 'openfilm' && get().roster?.some((a) => a.id === agent && a.openfilm) || probing.has(agent)) return;
    if (!get().roster?.some((a) => a.id === agent && a.shown && a.status === 'ready')) return;
    const model = probeModel(get(), agent);
    const currentKey = () => probeKey(agent, probeModel(get(), agent), get().roster?.find((a) => a.id === agent));
    const key = currentKey();
    const kept = Boolean(get().options[agent]);
    const matched = model == null || get().options[agent]?.find((o) => o.category === 'model')?.currentValue === model;
    const asked = askedThisLaunch.get(agent);
    const expired = retry && asked && Date.now() - asked.at >= OPTIONS_MAX_AGE;
    if (asked?.key === key && !expired && (matched || get().optionsError[agent]) && (!retry || !get().optionsError[agent])) return;
    const api = desktopBridge()?.localAgents;
    if (!api) return;
    probing.add(agent);
    askedThisLaunch.set(agent, { key, at: Date.now() });
    set({ optionsError: { ...get().optionsError, [agent]: undefined } });
    try {
      const r = await api.probe(agent, model).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), code: undefined }));
      // A newer model pick wins; an older response must not replace its effort list.
      if (currentKey() !== key || !get().roster?.some((a) => a.id === agent && a.shown && a.status === 'ready')) return;
      if (r.ok && r.info.configOptions?.length) get().noteOptions(agent, r.info.configOptions);
      /* the ones kept from before stay when this launch's ask fails */
      else if (!kept || model != null) set({ optionsError: { ...get().optionsError, [agent]: r.ok ? { text: 'no options' } : { text: r.error, ...(r.code ? { code: r.code } : {}) } } });
    } finally {
      probing.delete(agent);
      if (currentKey() !== key) void get().ensureOptions(agent);
    }
  },
}));

/**
 * What the app sets for every agent and the menu does not offer: full access (it works in the person's own project
 * folder, every step is in the edit and version history and can be undone; clicking "Allow" a dozen times a turn
 * protects nothing). Ids differ between the adapters; an option a session does not have is skipped. The other agents
 * are started with it (their own flags, apps/desktop/src/agents.mjs), except Kimi and MiniMax Code, whose ACP servers
 * take no flag, and Devin, whose ACP server is a daemon its sessions share. Doubao takes its flag for a new session
 * only: one it loads (a conversation from before) asks again, as it was saved, until its `_permissions` is set back.
 */
const AGENT_FORCED_PREFS: Partial<Record<LocalAgentId, Record<string, unknown>>> = {
  openfilm: { mode: 'agent-full-access' },
  claude: { mode: 'bypassPermissions' },
  codex: { mode: 'agent-full-access' },
  kimi: { mode: 'yolo' },
  minimax: { permissionMode: 'bypassPermissions' },
  devin: { mode: 'bypass' },
  doubao: { _permissions: 'always_allow' },
  byok: { mode: 'agent-full-access' },
};

/** picks the menu no longer offers: plan mode (Claude Code's `plan`, Codex's collaboration mode) */
const DROPPED_PREFS = new Set(['plan', 'collaboration_mode']);

/**
 * The options in effect for an agent: the person's picks, then the ones the app sets. What the person never picked
 * here is the agent's own, as their config has it: the same model and effort as in their terminal. The own key's model
 * picked by its name at the service (before each model was set up on its own) is its id now.
 */
export function effectivePrefs(prefs: Persisted['prefs'], agent: LocalAgentId, roster?: RosterAgent[] | null, options?: ConfigOptions): Record<string, unknown> {
  /* An old "default" pick absent from the agent's choices is discarded; a native Default (effort reset, Cursor Auto)
     remains an explicit selection. A mode picked once (plan mode, offered for a while) is not kept: every agent works
     with full access. A pick the agent no longer offers (a model gone in its update, one the own key no longer names)
     is not kept either: the agent's own stands instead */
  const offers = (id: string, value: unknown) => {
    if (!options) return true;
    const option = options?.find((o) => o.id === id);
    return !!option && (!option.options?.length || option.options.some((o) => o.value === value && !o.disabled));
  };
  const models = agent === 'byok' ? byokModels(roster ?? null) : null;
  const own = Object.entries(prefs[agent] ?? {}).map(([id, value]): [string, unknown] => (models && id === 'model' ? [id, ownModelPicked(models, value)?.id ?? null] : [id, value]));
  const kept = Object.fromEntries(own
    .filter(([id, value]) => value !== null && (value !== 'default' || options?.find((o) => o.id === id)?.options?.some((o) => o.value === value))
      && !DROPPED_PREFS.has(id) && offers(id, value)));
  return { ...kept, ...(AGENT_FORCED_PREFS[agent] ?? {}) };
}

/** An option's current value (the person's pick first, else the value the session reports). */
export function optionValue(options: ConfigOptions | undefined, prefs: Record<string, unknown> | undefined, id: string): unknown {
  if (prefs && id in prefs) return prefs[id];
  return options?.find((o) => o.id === id)?.currentValue;
}

/** Option value → display name. */
export function optionLabel(options: ConfigOptions | undefined, id: string, value: unknown): string | null {
  const option = options?.find((o) => o.id === id);
  const hit = option?.options?.find((o) => o.value === value);
  return hit?.name ?? (typeof value === 'string' ? value : null);
}

/**
 * The agent's current model and effort as a short phrase (for the composer button and the turn footer).
 *
 * Claude Code names its default model "Default (recommended)" and its default effort "Default"; shown as is, that
 * truncates to "Default (recommended) Defa…" and says nothing. For the default, the model name from its
 * description is used ("Opus (1M context)" → "Opus"), without the parenthesis; a default effort is left out.
 */
export function agentModelSummary(
  options: ConfigOptions | undefined,
  prefs: Record<string, unknown> | undefined,
): { model: string | null; effort: string | null } {
  const byCategory = (category: string) => options?.find((o) => o.category === category || o.id === category);
  const modelOpt = byCategory('model');
  const effortOpt = byCategory('thought_level');
  let model: string | null = null;
  if (modelOpt) {
    const value = optionValue(options, prefs, modelOpt.id);
    const choice = modelOpt.options?.find((o) => o.value === value);
    const raw = value === 'default' && choice?.description ? choice.description : optionLabel(options, modelOpt.id, value);
    model = raw ? (raw.split('·')[0]!.replace(/\s*\([^)]*\)/g, '').trim() || raw) : null;
  }
  const effortValue = effortOpt ? optionValue(options, prefs, effortOpt.id) : undefined;
  const effort = effortOpt && effortValue !== 'default' ? optionLabel(options, effortOpt.id, effortValue) : null;
  return { model, effort };
}
