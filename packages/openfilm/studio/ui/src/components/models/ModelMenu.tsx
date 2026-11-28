/**
 * The model tag and its menu, the same on every place that makes media (the canvas's nodes, the editor's AI generation,
 * Settings → Services): the model, and how it is paid ("Seedance 2.5 · Credits", "Veo 3.1 · 🔑 Your key").
 *
 * The menu lists the kind's models, one line each (lib/models): OpenFilm's recommended first, then the rest. A line
 * that cannot run now is greyed and says what it needs; choosing it asks for that (`onConnect`). A line that can run
 * two ways (the person's key and their credits) can be switched to the other; one that is not the kind's default can be
 * made it (`onSetDefault`). A place that can follow the default has that line first (`follow`).
 *
 *   <ModelTag verb="video" state={providers.state} pick={node.pick} follow onPick={…} onConnect={…} />
 *   <ModelMenu …same… />   inside a popover of the caller's own
 */
import React from 'react';
import { Check, ChevronDown, KeyRound, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { Popover } from '@/components/Popover';
import { ProviderMark } from '@/components/settings/ProviderMark';
import type { ProvidersState } from '@/lib/providers';
import { madeWithOf, makerName, modelsOf, otherWayOf, pickOf, resolvePick, wayOf, type CatalogModel, type Pick, type Way } from '@/lib/models';

export interface ModelMenuProps {
  /** the kind of media (`openfilm get`'s verb) */
  verb: string;
  state: ProvidersState | null;
  /** what the place picked; null: it follows what the kind is made with now */
  pick: Pick | null;
  /** offer following the kind's default (a node, a pane); Settings, which sets the default, does not */
  follow?: boolean;
  /** a model picked (`way`: its way picked too: the other way of a model that runs two), or null: follow the default */
  onPick: (pick: Pick | null, way?: boolean) => void;
  /** a model that cannot run now was chosen: connect what it needs */
  onConnect: (entry: CatalogModel) => void;
  /** make a model what the kind is made with (Settings → Services' default) */
  onSetDefault?: (entry: CatalogModel, way: Way | null) => void;
  /** open Settings → Services */
  onManage?: () => void;
  /** find more: the Community's Services */
  onMore?: () => void;
  /** only the models a place can use (a node's tool that needs a mask) */
  filter?: (entry: CatalogModel) => boolean;
  /** a line to make nothing (music and sound effects in Settings), with its words */
  none?: { label: string; on: boolean; pick: () => void };
}

/** How a way is paid, in words ("Credits", "Your key", "Free"), or what a model that cannot run needs. */
export function paysWords(t: (path: string) => string, way: Way | null, entry: CatalogModel): string {
  if (way) return t(`models.pays.${way.pays}`);
  /* what it needs, the simplest first: signing in to OpenFilm (credits), else a key of the person's own */
  return entry.ways.some((w) => w.pays === 'credits') ? t('models.needsSignIn') : entry.ways.some((w) => w.pays === 'key') ? t('models.needsKey') : t('models.unavailable');
}

function PaysMark({ way }: { way: Way | null }) {
  return way?.pays === 'key' ? <KeyRound size={11} strokeWidth={2} aria-hidden className="shrink-0" /> : null;
}

/** The menu's lines; the caller puts it in its own popover. */
export function ModelMenu({ verb, state, pick, follow, onPick, onConnect, onSetDefault, onManage, onMore, filter, none }: ModelMenuProps) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const all = modelsOf(state, verb).filter((e) => !filter || filter(e));
  const q = query.trim().toLowerCase();
  const shown = q ? all.filter((e) => `${e.name} ${makerName(state, e.maker)}`.toLowerCase().includes(q)) : all;
  const current = resolvePick(state, verb, pick);
  const now = madeWithOf(state, verb);
  const defaultKey = now && !('off' in now) ? now.key : null;
  const fallback = follow ? resolvePick(state, verb, null) : null;

  const line = (entry: CatalogModel) => {
    const way = current && current.entry.key === entry.key && !current.following ? current.way : wayOf(entry);
    /* a place that follows the default picks nothing until it names one; Settings' line is the default itself */
    const selected = !none?.on && Boolean(current && current.entry.key === entry.key && (!follow || !current.following));
    const other = otherWayOf(entry, way);
    const choose = () => (way ? onPick(pickOf(entry, way), false) : onConnect(entry));
    return (
      <div key={entry.key} role="option" aria-selected={selected} tabIndex={0} data-model={entry.key} data-two-line=""
        onClick={choose} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } }}
        className={`of-menu-item group cursor-default ${way ? '' : 'text-[var(--menu-muted)]'}`}>
        <span className="of-menu-icon"><ProviderMark id={entry.maker} size={15} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{entry.name}</span>
          <span className="of-menu-sub truncate">{makerName(state, entry.maker)}{entry.recommended ? ` · ${t('models.recommended')}` : ''}</span>
        </span>
        {/* the line's own actions, while it is pointed at */}
        {way && onSetDefault && defaultKey !== entry.key ? (
          <button type="button" data-set-default="" onClick={(e) => { e.stopPropagation(); onSetDefault(entry, way); }}
            className="hidden shrink-0 rounded-[5px] bg-[var(--menu-hover)] px-1.5 py-0.5 text-[11px] text-[var(--menu-text)] group-hover:inline-block group-focus-within:inline-block">
            {t('models.setDefault')}
          </button>
        ) : null}
        {other ? (
          <button type="button" data-other-way={other.via} onClick={(e) => { e.stopPropagation(); onPick(pickOf(entry, other), true); }}
            className="hidden shrink-0 rounded-[5px] bg-[var(--menu-hover)] px-1.5 py-0.5 text-[11px] text-[var(--menu-text)] group-hover:inline-block group-focus-within:inline-block">
            {t(other.pays === 'credits' ? 'models.useCredits' : 'models.useKey')}
          </button>
        ) : null}
        <span className="of-menu-hint flex items-center gap-1"><PaysMark way={way} />{paysWords(t, way, entry)}</span>
        {selected ? <Check aria-hidden /> : null}
      </div>
    );
  };

  return (
    <div className="flex max-h-[min(460px,var(--popover-max-h,460px))] w-[340px] flex-col" role="listbox" aria-label={t('models.title')}>
      {all.length > 6 ? (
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
              {fallback ? <span className="of-menu-sub truncate">{fallback.entry.name} · {paysWords(t, fallback.way, fallback.entry)}</span> : null}
            </span>
            {!pick ? <Check aria-hidden /> : null}
          </div>
        ) : null}
        {shown.length && !q ? <div className="of-menu-header">{t('models.all')}</div> : null}
        {shown.map(line)}
        {none && !q ? (
          <div role="option" aria-selected={none.on} tabIndex={0} onClick={none.pick} onKeyDown={(e) => { if (e.key === 'Enter') none.pick(); }}
            className="of-menu-item cursor-default text-[var(--menu-muted)]">
            <span className="min-w-0 flex-1 truncate">{none.label}</span>
            {none.on ? <Check aria-hidden /> : null}
          </div>
        ) : null}
        {!shown.length ? <div className="of-menu-header">{t('models.empty')}</div> : null}
      </div>
      {onManage || onMore ? (
        <div className="flex border-t border-[var(--menu-border,var(--border))] p-[var(--menu-pad)]">
          {onManage ? <button type="button" onClick={onManage} className="of-menu-item min-w-0 flex-1 text-[var(--menu-muted)]">{t('models.manage')}</button> : null}
          {onMore ? <button type="button" onClick={onMore} data-models-more="" className="of-menu-item w-auto shrink-0 justify-end text-[var(--menu-muted)]">{t('models.more')}</button> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The tag: the model a place makes with and how it is paid, opening the menu. `compact`: the canvas's and the
 * editor's size; else Settings'.
 */
export function ModelTag(props: ModelMenuProps & { label?: string; compact?: boolean; disabled?: boolean; layer?: number }) {
  const t = useT();
  const { verb, state, pick, compact, disabled, layer, label, none } = props;
  const [open, setOpen] = React.useState(false);
  const shown = resolvePick(state, verb, pick);
  const close = <A extends unknown[]>(fn: ((...args: A) => void) | undefined) => (fn ? (...args: A) => { setOpen(false); fn(...args); } : undefined);
  const trigger = (
    <button type="button" aria-label={label ?? t('models.title')} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} data-model-tag={verb}
      className={compact
        ? 'inline-flex h-7 max-w-full items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] px-2 text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-60'
        : `flex h-10 w-[300px] items-center gap-2.5 rounded-[9px] border px-3 text-left text-[14.5px] text-[var(--text)] transition disabled:opacity-60 ${open ? 'border-[var(--text-muted)]' : 'border-[var(--border)] hover:border-[var(--border-strong)]'}`}>
      {shown && !none?.on ? <ProviderMark id={shown.entry.maker} size={compact ? 13 : 15} /> : null}
      <span className={`min-w-0 flex-1 truncate ${shown && !none?.on ? '' : 'text-[var(--text-muted)]'}`}>
        {none?.on ? none.label : shown ? shown.entry.name : t('models.choose')}
      </span>
      {shown && !none?.on ? (
        <span className={`flex shrink-0 items-center gap-1 ${shown.way ? 'text-[var(--text-muted)]' : 'text-[var(--warn,var(--text-muted))]'}`}>
          <PaysMark way={shown.way} />{paysWords(t, shown.way, shown.entry)}
        </span>
      ) : null}
      <ChevronDown size={compact ? 12 : 15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
    </button>
  );
  return (
    <Popover open={open} onOpenChange={setOpen} placement="auto" align="start" layer={layer ?? 10060} trigger={trigger}>
      <div className="of-menu p-0">
        <ModelMenu {...props} onPick={close(props.onPick)!} onConnect={close(props.onConnect)!} onSetDefault={close(props.onSetDefault)} onManage={close(props.onManage)} onMore={close(props.onMore)}
          none={none ? { ...none, pick: () => { setOpen(false); none.pick(); } } : undefined} />
      </div>
    </Popover>
  );
}
