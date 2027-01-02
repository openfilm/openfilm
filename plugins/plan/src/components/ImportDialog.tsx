/**
 * The import dialog (`panels.import`, 1100×530): opened without text (the empty state, the
 * picker's row) it first asks for a .md file or pasted Markdown; with text it reads the table back (`parseMarkdown`),
 * lays the rows against the board (`diffImport`) and shows the comparison — the four count chips (new / update /
 * same / decide), then the five-column table (ref / task / as in the Markdown / on the board / what happens), new
 * rows pale teal, conflict rows pale amber with the decision left to the person (a status the file and the board
 * disagree on: two radios; a status the file wrote that means nothing: a menu plus a skip). The button applies the
 * decided steps through `planStore.apply` — addTask for the new rows, set with `from` for every change — and closes.
 *
 * The panel may be opened with the Markdown as its value (`planStore.open('import', text)`), which skips the picker step.
 */
import * as React from 'react';
import { Check, FileUp, Pencil, Plus, ShieldCheck, TriangleAlert } from 'lucide-react';
import { MenuSelect } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { parseMarkdown, diffImport, resolveDeps } from '../../markdown.mjs';
import { DialogHead, DialogShell, newTaskId } from './TemplatePicker';
import { STATUSES } from '../lib/cats';
import type { Op, Status, Task } from '../lib/types';

/** A row as the import read it. */
interface Incoming {
  ref?: string;
  title: string;
  cat?: string;
  sub?: string;
  status: string;
  deps: string[];
  owner?: Task['owner'];
  prompt?: string;
  acceptance?: string[];
}

type Decision = 'file' | 'board' | 'skip' | { status: Status };

const isKnown = (s: string): s is Status => (STATUSES as readonly string[]).includes(s);

/** A field the diff names, in words for the update cell. */
const FIELD_KEYS: Record<string, string> = {
  title: 'title',
  cat: 'cat',
  sub: 'cat',
  owner: 'owner',
  prompt: 'prompt',
  acceptance: 'acceptance',
  deps: 'deps',
};

export function ImportDialog() {
  const words = useWords();
  const raw = usePlanStore((s) => s.panels.import) as boolean | string;
  const open = !!raw;
  const [text, setText] = React.useState('');
  const [source, setSource] = React.useState('');
  const [decisions, setDecisions] = React.useState<Record<number, Decision>>({});
  const [busy, setBusy] = React.useState(false);
  const parsed = React.useMemo(() => (open && text.trim() ? parseMarkdown(text) : null), [open, text]);
  const plan = usePlanStore((s) => s.plan);
  const rows = React.useMemo(() => (parsed && plan ? diffImport(parsed, plan) : null), [parsed, plan]);

  React.useEffect(() => {
    if (typeof raw === 'string' && raw) {
      setText(raw);
      setSource('');
    }
  }, [raw]);

  if (!open) return null;

  /** The board task a row is up against: by its number (externalRef, then id), else by its title. */
  const taskOf = (inc: Incoming): Task | null => {
    if (!plan) return null;
    if (inc.ref) {
      const byRef = plan.tasks.find((t) => t.externalRef === inc.ref || t.id === inc.ref);
      if (byRef) return byRef;
    }
    return plan.tasks.find((t) => t.title.trim() === inc.title.trim()) ?? null;
  };

  const decide = (i: number, d: Decision) => setDecisions((prev) => ({ ...prev, [i]: d }));

  const onFile = async (file: File | undefined | null) => {
    if (!file) return;
    const txt = await file.text();
    setSource(file.name);
    setText(txt);
    setDecisions({});
  };

  const close = () => {
    setText('');
    setSource('');
    setDecisions({});
    planStore.close('import');
  };

  /** The steps the dialog would take, per the decisions. */
  const ops = (): Op[] => {
    if (!rows || !plan) return [];
    const out: Op[] = [];
    rows.forEach((row, i) => {
      const inc = row.incoming as Incoming;
      const task = taskOf(inc);
      if (row.kind === 'new' && row.task) {
        const deps = resolveDeps(inc.deps ?? [], plan).ids;
        out.push({ op: 'addTask', task: { ...(row.task as Task), id: newTaskId(), deps } });
        return;
      }
      if (row.kind === 'update' && row.task && task) {
        const merged = row.task as Task;
        if (merged.title !== task.title) out.push({ op: 'set', id: task.id, field: 'title', from: task.title, to: merged.title });
        if (inc.prompt != null && merged.prompt !== (task.prompt ?? '')) {
          out.push({ op: 'set', id: task.id, field: 'prompt', from: task.prompt ?? '', to: merged.prompt ?? '' });
        }
        if (inc.acceptance?.length && JSON.stringify(merged.acceptance ?? []) !== JSON.stringify(task.acceptance ?? [])) {
          out.push({ op: 'set', id: task.id, field: 'acceptance', from: task.acceptance ?? [], to: merged.acceptance ?? [] });
        }
        if (inc.owner && merged.owner !== task.owner) out.push({ op: 'set', id: task.id, field: 'owner', from: task.owner, to: merged.owner });
        if (inc.cat && inc.cat !== task.cat) out.push({ op: 'set', id: task.id, field: 'cat', from: task.cat, to: inc.cat });
        if (inc.sub && inc.sub !== task.sub) out.push({ op: 'set', id: task.id, field: 'sub', from: task.sub, to: inc.sub });
        return;
      }
      if (row.kind === 'conflict' && task) {
        const d = decisions[i] ?? (isKnown(inc.status) ? 'board' : { status: 'done' as Status });
        if (d === 'file' && isKnown(inc.status)) {
          out.push({ op: 'set', id: task.id, field: 'status', from: task.status, to: inc.status });
        } else if (typeof d === 'object') {
          out.push({ op: 'set', id: task.id, field: 'status', from: task.status, to: d.status });
        }
      }
    });
    return out;
  };

  const take = async () => {
    const steps = ops();
    if (!steps.length) return;
    setBusy(true);
    try {
      await planStore.apply(steps);
      close();
    } finally {
      setBusy(false);
    }
  };

  const counts = rows
    ? {
        new: rows.filter((r) => r.kind === 'new').length,
        update: rows.filter((r) => r.kind === 'update').length,
        same: rows.filter((r) => r.kind === 'same').length,
        decide: rows.filter((r) => r.kind === 'conflict').length,
      }
    : null;
  // non-null views for the comparison view: without a plan to diff against (rows null) the table is simply empty
  const diff = rows ?? [];
  const tally = counts ?? { new: 0, update: 0, same: 0, decide: 0 };
  const steps = counts ? ops() : [];
  const statusWord = (s: string) => (isKnown(s) ? words(`status.${s}`) : s);

  const chip = (cls: string, icon: React.ReactNode, label: string) => (
    <span className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold ${cls}`}>{icon}{label}</span>
  );

  const radio = (on: boolean, label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} role="radio" aria-checked={on}
      className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text)] transition hover:text-[var(--text)]">
      <span className={`grid h-[14px] w-[14px] place-items-center rounded-full ${on ? 'bg-[var(--accent)]' : 'ring-1 ring-inset ring-[var(--border-strong)]'}`}>
        {on ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--on-accent)]" /> : null}
      </span>
      {label}
    </button>
  );

  const tag = (cls: string, icon: React.ReactNode, label: string) => (
    <span className={`inline-flex h-[22px] items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold ${cls}`}>{icon}{label}</span>
  );

  return (
    <DialogShell width={1100} height={530} label={words('import.title')} onClose={close}>
      <DialogHead icon={<FileUp size={16} strokeWidth={1.75} />} title={words('import.title')}
        sub={parsed ? words('import.fileLoaded', { name: source || words('import.paste'), n: text.split('\n').length }) : undefined}
        onClose={close} closeLabel={words('common.close')} />
      {!parsed ? (
        <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">
          <label
            className="mt-1 grid h-28 shrink-0 cursor-pointer place-items-center rounded-[10px] border border-dashed border-[var(--border-strong)] text-[13px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files?.[0]); }}
          >
            <span className="flex items-center gap-2"><FileUp size={16} strokeWidth={1.75} />{words('import.pick')}</span>
            <input type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" className="hidden"
              onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setSource(''); }}
            placeholder={words('import.paste')}
            aria-label={words('import.paste')}
            className="mt-3 min-h-0 flex-1 resize-none rounded-[9px] bg-[var(--bg-field)] p-3 font-[ui-monospace,Consolas,monospace] text-[12.5px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <div className="flex shrink-0 items-center justify-end gap-2 pt-3">
            <button type="button" onClick={close}
              className="h-7 rounded-lg px-3 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              {words('common.cancel')}
            </button>
            <button type="button" disabled={!text.trim()} onClick={() => setDecisions({})}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 text-[12px] font-medium text-[var(--on-primary)] transition hover:brightness-110 disabled:opacity-50">
              <FileUp size={13} strokeWidth={1.75} />
              {words('import.read')}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">
          {parsed.plan.tasks.length === 0 ? (
            <div className="grid flex-1 place-items-center">
              <div className="text-center">
                <p className="text-[13px] text-[var(--text-faint)]">{words('import.emptyFile')}</p>
                <button type="button" onClick={() => { setText(''); setSource(''); }}
                  className="mt-3 h-7 rounded-lg px-3 text-[12px] font-medium text-[var(--accent)] ring-1 ring-inset ring-[var(--border-strong)] transition hover:bg-[var(--bg-hover)]">
                  {words('import.again')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-1.5 pb-2 pt-0.5">
                {chip('bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] text-[var(--accent)]', <Plus size={12} strokeWidth={2} />, words('import.chips.new', { n: tally.new }))}
                {chip('bg-[var(--bg-field)] text-[var(--text-muted)]', <Pencil size={12} strokeWidth={2} />, words('import.chips.update', { n: tally.update }))}
                {chip('bg-[var(--bg-field)] text-[var(--text-muted)]', <Check size={12} strokeWidth={2} />, words('import.chips.same', { n: tally.same }))}
                {tally.decide
                  ? chip('bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] text-[var(--warn)]', <TriangleAlert size={12} strokeWidth={2} />, words('import.chips.decide', { n: tally.decide }))
                  : null}
                <span className="flex-1" />
                <span className="text-[11.5px] text-[var(--text-faint)]">{words('import.matchHint')}</span>
              </div>
              {parsed.errors.length ? (
                <div className="mb-2 shrink-0 rounded-[8px] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-1.5 text-[12px] text-[var(--warn)]">
                  {parsed.errors.slice(0, 4).map((e, i) => <div key={i} className="truncate">{e}</div>)}
                </div>
              ) : null}
              <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      {(['ref', 'task', 'md', 'board', 'action'] as const).map((c) => (
                        <th key={c} className="border-b border-[var(--border)] px-2.5 pb-1.5 pt-1 text-left text-[11.5px] font-semibold text-[var(--text-faint)]">
                          {words(`import.col.${c}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {diff.map((row, i) => {
                      const inc = row.incoming as Incoming;
                      const task = taskOf(inc);
                      const rowBg =
                        row.kind === 'new' ? 'bg-[color-mix(in_srgb,var(--accent)_6%,transparent)]'
                        : row.kind === 'conflict' ? 'bg-[color-mix(in_srgb,var(--warn)_10%,transparent)]'
                        : '';
                      return (
                        <tr key={`${row.ref}-${i}`} className={rowBg}>
                          <td className="border-b border-[var(--border)] px-2.5 py-2 font-[ui-monospace,Consolas,monospace] text-[11.5px] text-[var(--text-faint)]">{row.ref || '—'}</td>
                          <td className="border-b border-[var(--border)] px-2.5 py-2 text-[var(--text)]">{inc.title}</td>
                          <td className="border-b border-[var(--border)] px-2.5 py-2 text-[var(--text-muted)]">
                            {row.kind === 'new' ? (
                              <span>
                                {words('import.act.new')} · {words(`cat.${inc.cat ?? 'plan'}`)}
                                {inc.deps.length ? ` · ${words('import.actField.deps')} ${inc.deps.join(' ')}` : ''}
                              </span>
                            ) : row.kind === 'update' && (row as { reasons?: string[] }).reasons?.length ? (
                              <span>
                                {words('import.act.update')} · {(row as { reasons?: string[] }).reasons!
                                  .map((f) => words(`import.actField.${FIELD_KEYS[f] ?? f}`))
                                  .filter((w, k, a) => a.indexOf(w) === k)
                                  .join(' · ')}
                              </span>
                            ) : row.kind === 'conflict' && !isKnown(inc.status) ? (
                              <span>
                                {inc.status}
                                <span className="ml-2 text-[11px] text-[var(--warn)]">{words('import.unknownStatus')}</span>
                              </span>
                            ) : (
                              statusWord(inc.status)
                            )}
                          </td>
                          <td className="border-b border-[var(--border)] px-2.5 py-2 text-[var(--text-muted)]">{task ? statusWord(task.status) : '—'}</td>
                          <td className="border-b border-[var(--border)] px-2.5 py-2">
                            {row.kind === 'new' ? (
                              tag('bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] text-[var(--accent)]', <Plus size={11} strokeWidth={2} />, words('import.act.new'))
                            ) : row.kind === 'same' ? (
                              <span className="text-[12px] text-[var(--text-faint)]">{words('import.act.same')}</span>
                            ) : row.kind === 'update' ? (
                              tag('bg-[var(--bg-field)] text-[var(--text-muted)]', <Pencil size={11} strokeWidth={2} />, words('import.act.update'))
                            ) : isKnown(inc.status) ? (
                              <span className="flex items-center gap-3">
                                {radio(decisions[i] === 'file', words('import.act.useFile'), () => decide(i, 'file'))}
                                {radio(decisions[i] !== 'file', words('import.act.keepBoard'), () => decide(i, 'board'))}
                              </span>
                            ) : (
                              <span className="flex items-center gap-3">
                                <MenuSelect
                                  label={words('import.col.action')}
                                  size="sm"
                                  block={false}
                                  value={String(typeof decisions[i] === 'object' ? (decisions[i] as { status: Status }).status : 'done')}
                                  groups={[{ choices: STATUSES.map((s) => ({ value: s, label: words(`status.${s}`) })) }]}
                                  onPick={(v) => decide(i, { status: v as Status })}
                                />
                                {radio(decisions[i] === 'skip', words('import.act.skip'), () => decide(i, decisions[i] === 'skip' ? { status: 'done' } : 'skip'))}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] pt-2.5">
                <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-faint)]">
                  <ShieldCheck size={13} strokeWidth={1.75} />
                  {words('import.footerCheck')}
                </span>
                <span className="flex-1" />
                <button type="button" onClick={close}
                  className="h-7 rounded-lg px-3 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                  {words('common.cancel')}
                </button>
                <button type="button" onClick={take} disabled={busy || !steps.length}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 text-[12px] font-medium text-[var(--on-primary)] transition hover:brightness-110 disabled:opacity-50">
                  <FileUp size={13} strokeWidth={1.75} />
                  {!steps.length ? words('import.none') : steps.length === 1 ? words('import.applyOne') : words('import.apply', { n: steps.length })}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </DialogShell>
  );
}

export default ImportDialog;
