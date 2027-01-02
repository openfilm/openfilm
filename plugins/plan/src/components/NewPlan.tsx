/**
 * The two dialogs the empty state and the switcher open: the blank plan (a name, then a
 * board with the default stages and an empty brief), and the one-sentence plan (a sentence handed to the chat agent,
 * which builds the plan with `openfilm plan apply`; the whole board at once, or one step at a time with a question
 * each). The agent's answer lands in the chat; on the board its tasks arrive through the inbox, and the dialog says
 * so honestly instead of pretending to generate.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Check, Sparkles } from 'lucide-react';
import { chat } from 'openfilm/studio';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';
import { DEFAULT_STAGES } from '../lib/cats';
import { planStore, usePlanStore, useWords } from '../lib/store';
import type { Plan } from '../lib/types';

/** An id for a plan or task made here, in the page (a copy, a blank plan): the same shape plan-core.mjs makes —
 * `prefix` + `-` + six base32 characters (a-z2-7). `b % 32` skews by well under one part in a billion; fine for ids. */
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
export function newLocalId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += BASE32[b % 32] ?? 'a';
  return `${prefix}-${out}`;
}

/** A word with `{var}` places filled (the words leave them; useT does not fill, useWords may): safe either way. */
function fill(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const [name, value] of Object.entries(vars)) out = out.replace(`{${name}}`, value);
  return out;
}

/** Esc closes while open. */
function useEscape(active: boolean, onEscape: () => void): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);
}

/** A checkbox in the mock's style: a square that turns green with a tick (the mock's .opt .box). */
function Box({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onToggle}
      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] hover:bg-[var(--bg-hover)]"
      style={{ color: 'var(--menu-text)' }}
    >
      <span
        className="grid h-[15px] w-[15px] shrink-0 place-items-center rounded-[4px]"
        style={on ? { background: 'var(--ok)', color: '#fff' } : { boxShadow: 'inset 0 0 0 1.5px var(--border-strong)', color: 'transparent' }}
      >
        <Check size={11} strokeWidth={3} />
      </span>
      <span>{label}</span>
    </button>
  );
}

/** The shade both dialogs sit in (ConfirmDialog's shell: centered, dimmed, a click outside closes). */
function Shade({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-[var(--dialog-shade)] p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="w-full max-w-[560px]"
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** One-sentence generate: a sentence, whole board or step by step, handed to the chat agent. */
function OneSentence() {
  const words = useWords();
  const [sentence, setSentence] = useState('');
  /* whole board on by default; the two boxes are the one question's two answers */
  const [whole, setWhole] = useState(true);
  const [sent, setSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  useEscape(true, () => planStore.close('oneSentence'));

  const ask = chat.ask;
  const close = () => planStore.close('oneSentence');
  const text = sentence.trim();
  const canSend = ask !== undefined && text !== '';

  const generate = () => {
    if (!ask || text === '') return;
    const template = whole ? words('newPlan.askWhole') : words('newPlan.askStep');
    ask({ text: fill(template, { sentence: text }), refs: [] });
    setSent(true);
  };

  return (
    <Shade label={words('newPlan.oneSentenceTitle')} onClose={close}>
      <div className="of-menu p-2">
        {sent ? (
          <div className="flex items-center gap-2 px-2 py-3">
            <Sparkles size={16} className="shrink-0 text-[var(--accent)]" />
            <span className="min-w-0 flex-1 text-[12.5px]" style={{ color: 'var(--menu-muted)' }}>
              {words('newPlan.sent')}
            </span>
            <CardButton weight="quiet" onClick={close}>
              {words('common.ok')}
            </CardButton>
          </div>
        ) : (
          <>
            {/* the ask row: a teal spark, the sentence, a round send (the mock's .gen-ask) */}
            <div className="flex h-11 items-center gap-2.5 rounded-[10px] px-3" style={{ background: 'var(--bg-hover)' }}>
              <Sparkles size={18} className="shrink-0 text-[var(--accent)]" />
              <input
                ref={input}
                value={sentence}
                onChange={(event) => setSentence(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) generate();
                }}
                placeholder={words('newPlan.sentencePlaceholder')}
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                style={{ color: 'var(--menu-text)' }}
              />
              <button
                type="button"
                aria-label={words('newPlan.send')}
                title={ask === undefined ? words('newPlan.needsChat') : undefined}
                disabled={!canSend}
                onClick={generate}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] disabled:opacity-40"
                style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
              >
                <ArrowUp size={16} strokeWidth={2.5} />
              </button>
            </div>
            <div className="flex flex-wrap gap-1 pt-1">
              <Box on={whole} label={words('newPlan.wholeBoard')} onToggle={() => setWhole(true)} />
              <Box on={!whole} label={words('newPlan.stepByStep')} onToggle={() => setWhole(false)} />
            </div>
            <CardActions>
              <CardButton weight="quiet" onClick={close}>
                {words('common.cancel')}
              </CardButton>
              <CardButton weight="primary" disabled={!canSend} title={ask === undefined ? words('newPlan.needsChat') : undefined} onClick={generate}>
                {words('newPlan.generate')}
              </CardButton>
            </CardActions>
          </>
        )}
      </div>
    </Shade>
  );
}

/** Blank plan: a name, the default stages, an empty brief; the store shows it when it lands. */
function BlankPlan() {
  const words = useWords();
  const [title, setTitle] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  useEscape(true, () => planStore.close('newPlan'));

  const close = () => planStore.close('newPlan');
  const create = () => {
    const name = title.trim() !== '' ? title.trim() : words('newPlan.untitled');
    const plan: Plan = {
      id: newLocalId('p'),
      title: name,
      stages: DEFAULT_STAGES.map((key) => words(`stage.${key}`)),
      brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
      tasks: [],
    };
    void planStore.addPlan(plan);
    planStore.close('newPlan');
  };

  return (
    <Shade label={words('newPlan.blankTitle')} onClose={close}>
      <Card title={words('newPlan.blankTitle')} onClose={close}>
        <input
          ref={input}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) create();
          }}
          placeholder={words('newPlan.namePlaceholder')}
          className="mt-2 h-8 w-full rounded-lg px-2 text-[13px] outline-none"
          style={{ background: 'var(--bg-hover)', color: 'var(--text)' }}
        />
        <CardActions>
          <CardButton weight="quiet" onClick={close}>
            {words('common.cancel')}
          </CardButton>
          <CardButton weight="primary" onClick={create}>
            {words('newPlan.create')}
          </CardButton>
        </CardActions>
      </Card>
    </Shade>
  );
}

/** Both dialogs; each draws only while its panel is open (Workbench mounts this once). */
export function NewPlanDialogs() {
  const panels = usePlanStore((s) => s.panels);
  if (typeof document === 'undefined') return null;
  return (
    <>
      {panels.oneSentence ? <OneSentence /> : null}
      {panels.newPlan ? <BlankPlan /> : null}
    </>
  );
}
