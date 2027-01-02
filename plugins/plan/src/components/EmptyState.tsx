/**
 * The empty state: the board with nothing on it, a card centred on the dot background — a teal icon, the
 * title, two lines of what a plan is, four ways to begin (a template, one sentence, a Markdown import, a blank plan),
 * and a last line saying an external agent can create one too. The frame only; the template and import dialogs, and
 * the one-sentence generation, are other components', opened through the store.
 */
import { FileUp, LayoutTemplate, Plus, Sparkles, Target, Users } from 'lucide-react';
import { TEMPLATES } from '../../templates.mjs';
import { blankPlan, planStore } from '../lib/store';
import { useWords } from '../lib/words';

const btn =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium whitespace-nowrap';
const btnPrimary = `${btn} bg-[var(--primary)] text-[var(--on-primary)]`;
const btnSecondary = `${btn} shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-pressed)]`;
const btnQuiet = `${btn} text-[var(--text-muted)] hover:bg-[var(--bg-pressed)]`;

export function EmptyState() {
  const words = useWords();
  return (
    <div
      className="absolute inset-0 flex items-center justify-center px-6"
      style={{
        backgroundImage: 'radial-gradient(var(--plan-dot, color-mix(in srgb, var(--text-faint) 45%, transparent)) 0.8px, transparent 0.9px)',
        backgroundSize: '20px 20px',
      }}
    >
      <div className="flex max-w-[620px] flex-col items-center text-center">
        <span className="mb-3.5 grid h-12 w-12 place-items-center rounded-[14px] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Target size={26} strokeWidth={1.8} />
        </span>
        <h3 className="m-0 mb-2 text-[19px] font-[650] leading-[1.3]">{words('common.none')}</h3>
        <p className="m-0 text-[13px] leading-[1.65] text-[var(--text-muted)]">{words('shell.empty.line1')}</p>
        <p className="m-0 mb-[18px] text-[13px] leading-[1.65] text-[var(--text-muted)]">{words('shell.empty.line2')}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" className={btnPrimary} onClick={() => planStore.open('template')}>
            <LayoutTemplate size={15} />
            {words('shell.empty.template', { n: TEMPLATES.length })}
          </button>
          <button type="button" className={btnSecondary} onClick={() => planStore.open('oneSentence')}>
            <Sparkles size={15} />
            {words('shell.empty.oneSentence')}
          </button>
          <button type="button" className={btnSecondary} onClick={() => planStore.open('import')}>
            <FileUp size={15} />
            {words('shell.empty.import')}
          </button>
          <button type="button" className={btnQuiet} onClick={() => void planStore.addPlan(blankPlan(words))}>
            <Plus size={15} />
            {words('shell.empty.blank')}
          </button>
        </div>
        <div className="mt-[18px] inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-faint)]">
          <Users size={14} className="shrink-0" />
          <span>
            {words('shell.empty.externalBefore')}{' '}
            <code className="rounded bg-[var(--bg-pressed)] px-1 py-px font-mono text-[11px]">openfilm plan apply</code>{' '}
            {words('shell.empty.externalAfter')}
          </span>
        </div>
      </div>
    </div>
  );
}
