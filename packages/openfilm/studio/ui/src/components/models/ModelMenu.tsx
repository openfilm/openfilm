/**
 * The model tag and its menu, the same on every place that makes media (the canvas's nodes, the editor's AI generation,
 * Settings → Services): the model and its brand. The service headings keep their own marks.
 *
 * The menu lists the kind's models by service, as Settings always has (lib/models `menuGroupsOf`): the connected
 * services first (OpenFilm's own leading), each its name over its models, then every service not connected (OpenAI,
 * Google and ElevenLabs first), whose models are shown as what connecting brings: choosing one opens that service's
 * card to connect it (`onConnect`), and it can be chosen once connected. A place that can follow the default has that
 * line first (`follow`); one that is not the kind's default can be made it (`onSetDefault`).
 *
 *   <ModelTag verb="video" state={providers.state} pick={node.pick} follow onPick={…} onConnect={…} />
 *   <ModelMenu …same… />   inside a popover of the caller's own
 */
import React from 'react';
import { Check, ChevronDown, ChevronsUpDown, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { Popover } from '@/components/Popover';
import { ProviderMark } from '@/components/settings/ProviderMark';
import { settingsPick } from '@/components/settings/ui';
import type { ProvidersState } from '@/lib/providers';
import { keyOf, menuGroupsOf, shownPickOf, type MenuModel, type Pick } from '@/lib/models';
import { ModelMark } from './ModelMark';

export interface ModelMenuProps {
  /** the kind of media (`openfilm media get`'s verb) */
  verb: string;
  state: ProvidersState | null;
  /** what the place picked; null: it follows what the kind is made with now */
  pick: Pick | null;
  /** offer following the kind's default (a node, a pane); Settings, which sets the default, does not */
  follow?: boolean;
  onPick: (pick: Pick | null) => void;
  /** a service not connected was chosen (its name or one of its models): connect it */
  onConnect: (provider: string) => void;
  /** make a model what the kind is made with (Settings → Services' default) */
  onSetDefault?: (pick: Pick) => void;
  /** open Settings → Services */
  onManage?: () => void;
  /** only the models a place can use (a sticker's: transparent) */
  filter?: (model: MenuModel) => boolean;
  /** a line to make nothing (music and sound effects in Settings), with its words */
  none?: { label: string; on: boolean; pick: () => void };
}

/** The menu's lines; the caller puts it in its own popover. */
export function ModelMenu({ verb, state, pick, follow, onPick, onConnect, onSetDefault, onManage, filter, none }: ModelMenuProps) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const q = query.trim().toLowerCase();
  const groups = menuGroupsOf(state, verb, filter);
  const matches = (group: { name: string }, m: MenuModel) => !q || `${m.name} ${group.name}`.toLowerCase().includes(q);
  const connected = groups.connected.map((g) => ({ ...g, models: g.models.filter((m) => matches(g, m)) })).filter((g) => g.models.length);
  const waiting = groups.waiting.map((g) => ({ ...g, models: g.models.filter((m) => matches(g, m)) })).filter((g) => g.models.length);
  const current = shownPickOf(state, verb, pick);
  const fallback = follow ? shownPickOf(state, verb, null) : null;
  const now = state?.defaults?.[verb];
  const isDefault = (via: string, model: string) => Boolean(now && !('off' in now) && now.via === via && (now.model || '') === model);
  /* a place that follows the default picks nothing until it names one; Settings' line is the default itself */
  const selected = (via: string, model: string) => !none?.on && Boolean(current && current.via === via && current.model === model && (!follow || pick));
  const many = groups.connected.concat(groups.waiting).reduce((n, g) => n + g.models.length, 0) > 8;

  /* a model's line, its name in line with its service's (the icon's box and the gap before it) */
  const indent = 'pl-[calc(var(--menu-row-px)+var(--menu-icon-box)+var(--menu-gap))]';
  const line = (via: string, m: MenuModel, on: boolean) => {
    const chosen = selected(via, m.id);
    const choose = () => (on ? onPick(m.id ? { via, model: m.id } : { via }) : onConnect(via));
    return (
      <div key={`${via}|${m.id}`} role="option" aria-selected={chosen} tabIndex={on ? 0 : -1} data-model={`${via}|${m.id}`}
        onClick={choose} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } }}
        className={`of-menu-item group cursor-default ${indent} ${on ? '' : 'text-[var(--menu-muted)]'}`}>
        <span className="min-w-0 flex-1 truncate">{m.name}</span>
        {on && onSetDefault && !isDefault(via, m.id) ? (
          <button type="button" data-set-default="" onClick={(e) => { e.stopPropagation(); onSetDefault(m.id ? { via, model: m.id } : { via }); }}
            className="hidden shrink-0 rounded-[5px] bg-[var(--menu-hover)] px-1.5 py-0.5 text-[11px] text-[var(--menu-text)] group-hover:inline-block group-focus-within:inline-block">
            {t('models.setDefault')}
          </button>
        ) : null}
        {chosen ? <Check aria-hidden /> : null}
      </div>
    );
  };
  /* a service's name over its models; one not connected says so, and its name connects it */
  const heading = (id: string, name: string, on: boolean) => {
    const inner = (
      <>
        <span className="of-menu-icon"><ProviderMark id={id} size={15} /></span>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {on ? null : <span className="of-menu-hint group-hover:text-[var(--menu-text)]">{t('settings.providers.connect')}</span>}
      </>
    );
    return on ? <div className="of-menu-header min-h-[var(--menu-row-h)] gap-[var(--menu-gap)]">{inner}</div> : (
      <button type="button" data-connect={id} onClick={() => onConnect(id)}
        className="of-menu-item group text-[length:var(--menu-font-small)] text-[var(--menu-muted)]">{inner}</button>
    );
  };

  return (
    <div className="flex max-h-[min(460px,var(--popover-max-h,460px))] w-[340px] flex-col" role="listbox" aria-label={t('models.title')}>
      {many ? (
        <label className="flex items-center gap-2 border-b border-[var(--menu-border,var(--border))] px-3 py-2 text-[var(--menu-muted)]">
          <Search size={14} aria-hidden />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('models.search')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--menu-text)] outline-none placeholder:text-[var(--menu-muted)]" />
        </label>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-[var(--menu-pad)]">
        {follow && !q ? (
          <div role="option" aria-selected={!pick} tabIndex={0} data-two-line="" data-follow=""
            onClick={() => onPick(null)} onKeyDown={(e) => { if (e.key === 'Enter') onPick(null); }} className="of-menu-item cursor-default">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{t('models.followDefault')}</span>
              {fallback ? <span className="of-menu-sub truncate">{fallback.name} · {fallback.service}</span> : null}
            </span>
            {!pick ? <Check aria-hidden /> : null}
          </div>
        ) : null}
        {connected.map((g) => (
          <div key={g.id} role="group" aria-label={g.name} className="pb-1">
            {heading(g.id, g.name, true)}
            {g.models.map((m) => line(g.id, m, true))}
          </div>
        ))}
        {none && !q ? (
          <div role="option" aria-selected={none.on} tabIndex={0} onClick={none.pick} onKeyDown={(e) => { if (e.key === 'Enter') none.pick(); }}
            className={`of-menu-item cursor-default ${indent} text-[var(--menu-muted)]`}>
            <span className="min-w-0 flex-1 truncate">{none.label}</span>
            {none.on ? <Check aria-hidden /> : null}
          </div>
        ) : null}
        {waiting.length ? (
          <div>
            {connected.length ? <div aria-hidden className="of-menu-sep" /> : null}
            <div className="of-menu-header">{t('settings.models.notConnected')}</div>
            {waiting.map((g) => (
              <div key={g.id} role="group" aria-label={`${g.name}: ${t('settings.providers.connect')}`} className="pb-1">
                {heading(g.id, g.name, false)}
                {g.models.map((m) => line(g.id, m, false))}
              </div>
            ))}
          </div>
        ) : null}
        {!connected.length && !waiting.length ? <div className="of-menu-header">{t('models.empty')}</div> : null}
      </div>
      {onManage ? (
        <div className="flex border-t border-[var(--menu-border,var(--border))] p-[var(--menu-pad)]">
          <button type="button" onClick={onManage} className="of-menu-item min-w-0 flex-1 text-[var(--menu-muted)]">{t('models.manage')}</button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The tag: the model a place makes with and its brand, opening the menu. `compact`: the canvas's and
 * the editor's size; `bare`: at a row's end in Settings, no box round it.
 */
export function ModelTag(props: ModelMenuProps & { label?: string; compact?: boolean; bare?: boolean; disabled?: boolean; layer?: number; shortName?: (name: string) => string }) {
  const t = useT();
  const { verb, state, pick, compact, bare, disabled, layer, label, none, shortName } = props;
  const [open, setOpen] = React.useState(false);
  const shown = none?.on ? null : shownPickOf(state, verb, pick);
  const close = <A extends unknown[]>(fn: ((...args: A) => void) | undefined) => (fn ? (...args: A) => { setOpen(false); fn(...args); } : undefined);
  const trigger = (
    <button type="button" aria-label={label ?? t('models.title')} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} data-model-tag={verb}
      className={compact
        ? 'inline-flex h-7 max-w-full items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] px-2 text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-60'
        : bare ? settingsPick(open) : `flex h-8 w-[240px] items-center gap-2 rounded-[8px] px-2.5 text-left text-[13px] text-[var(--text)] transition disabled:opacity-60 ${open ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--bg-field)] hover:bg-[var(--bg-pressed)]'}`}>
      {shown ? <ModelMark modelKey={keyOf(shown.via, shown.model)} size={compact ? 13 : 15} /> : null}
      <span title={shortName ? shown?.name : undefined} className={`min-w-0 flex-1 truncate ${shown ? '' : 'text-[var(--text-muted)]'}`}>
        {none?.on ? none.label : shown ? shortName?.(shown.name) ?? shown.name : t('models.choose')}
      </span>
      {bare ? <ChevronsUpDown size={13} className="shrink-0 text-[var(--text-faint)]" aria-hidden /> : <ChevronDown size={compact ? 12 : 15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />}
    </button>
  );
  return (
    <Popover open={open} onOpenChange={setOpen} placement="auto" align="end" layer={layer ?? 10060} trigger={trigger}>
      <div className="of-menu p-0">
        <ModelMenu {...props} onPick={close(props.onPick)!} onConnect={close(props.onConnect)!} onSetDefault={close(props.onSetDefault)} onManage={close(props.onManage)}
          none={none ? { ...none, pick: () => { setOpen(false); none.pick(); } } : undefined} />
      </div>
    </Popover>
  );
}
