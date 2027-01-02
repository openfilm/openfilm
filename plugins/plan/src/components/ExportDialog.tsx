/**
 * The export dialog (`panels.export`): three groups — the interactive page (chosen by
 * default), the pictures (PNG at 2x, SVG), and the formats for agents and other tools (the Markdown plan, the
 * Mermaid flowchart, the JSON) — then the include-prompts and current-plan-only checkboxes, and Cancel / Export.
 * Export renders in the page and downloads through a Blob; the PNG is the SVG rasterised on a canvas at twice its
 * size. When the page can name the project, a second button writes the file into the project folder through the
 * plugin's `plan.export` action instead.
 *
 * Every board is drawn from layout.mjs, computed here per plan (the layout result in, render out).
 */
import * as React from 'react';
import { Braces, Check, Download, FileText, Image as ImageIcon, Route, Table2 } from 'lucide-react';
import { actions, toast } from 'openfilm/studio';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { toMarkdown } from '../../markdown.mjs';
import { renderHtml } from '../../render-html.mjs';
import { renderSvg } from '../../render-svg.mjs';
import { layout } from '../../layout.mjs';
import { DialogHead, DialogShell } from './TemplatePicker';
import type { Plan, PlanFile } from '../lib/types';
import type { Words } from '../lib/store-api';

type Format = 'html' | 'png' | 'svg' | 'md' | 'mermaid' | 'json';

const FORMAT_OF_GROUP: { group: 'interactive' | 'image' | 'agents'; keys: Format[] }[] = [
  { group: 'interactive', keys: ['html'] },
  { group: 'image', keys: ['png', 'svg'] },
  { group: 'agents', keys: ['md', 'mermaid', 'json'] },
];

const ICONS: Record<Format, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  html: FileText,
  png: ImageIcon,
  svg: Braces,
  md: Table2,
  mermaid: Route,
  json: Braces,
};

/** A file name from the plan's title. */
const slug = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'plan';

/** The project id when the page can name one (the workbench element carries it); null elsewhere. */
const projectId = (): string | null =>
  document.querySelector<HTMLElement>('[project-id]')?.getAttribute('project-id') ?? null;

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** layout.mjs's `layout(plan)` answer, exactly as the renderers take it. */
type LayoutResult = NonNullable<NonNullable<Parameters<typeof renderSvg>[2]>['layout']>;

/** The SVG rasterised at twice its size, downloaded as a PNG. */
async function downloadPng(file: PlanFile, plan: Plan, opts: { layout: LayoutResult; theme: 'light' | 'dark'; words: Words }, name: string): Promise<void> {
  const svg = renderSvg(file, plan, opts);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, no) => {
      img.onload = () => ok();
      img.onerror = () => no(new Error('the SVG did not draw'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = opts.layout.width * 2;
    canvas.height = opts.layout.height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('no PNG');
    downloadBlob(blob, name);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One checkbox of the dialog's options. */
function CheckRow({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} role="checkbox" aria-checked={checked}
      className="flex h-8 items-center gap-2 rounded-[8px] px-1.5 text-[13px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
      <span className={`grid h-[15px] w-[15px] place-items-center rounded-[4px] ${checked ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'ring-1 ring-inset ring-[var(--border-strong)]'}`}>
        {checked ? <Check size={11} strokeWidth={2.5} /> : null}
      </span>
      {label}
    </button>
  );
}

/** One format row: icon, name, the hint at its end; the chosen one pressed. */
function FormatRow({ icon: Icon, label, hint, picked, onPick }: {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  label: string;
  hint?: string;
  picked: boolean;
  onPick: () => void;
}) {
  return (
    <button type="button" onClick={onPick} role="radio" aria-checked={picked}
      className={`flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] transition ${picked ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
      <Icon size={15} strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className="text-[11px] text-[var(--text-faint)]">{hint}</span> : null}
    </button>
  );
}

/** The export dialog, drawn when `panels.export` is set. */
export function ExportDialog() {
    const words = useWords();
  const open = usePlanStore((s) => s.panels.export);
  const [fmt, setFmt] = React.useState<Format>('html');
  const [prompts, setPrompts] = React.useState(true);
  const [currentOnly, setCurrentOnly] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const file = usePlanStore((s) => s.file);
  const shown = usePlanStore((s) => s.plan);
  if (!open || !file || !shown) return null;
  const theme: 'light' | 'dark' = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const plans = currentOnly ? [shown] : file.plans;
  const pid = projectId();
  const ext: Record<Format, string> = { html: 'html', png: 'png', svg: 'svg', md: 'md', mermaid: 'mmd', json: 'json' };
  const run = async () => {
    setBusy(true);
    try {
      for (const plan of plans) {
        const lay = layout(plan);
        const name = slug(plan.title);
        switch (fmt) {
          case 'html':
            downloadBlob(new Blob([renderHtml(file, plan, { layout: lay, words, theme })], { type: 'text/html;charset=utf-8' }), `${name}.html`);
            break;
          case 'svg':
            downloadBlob(new Blob([renderSvg(file, plan, { layout: lay, theme, words })], { type: 'image/svg+xml;charset=utf-8' }), `${name}.svg`);
            break;
          case 'png':
            await downloadPng(file, plan, { layout: lay, theme, words }, `${name}.png`);
            break;
          case 'md':
            downloadBlob(new Blob([toMarkdown(file, plan, { words, prompts }).md], { type: 'text/markdown;charset=utf-8' }), `${name}.md`);
            break;
          case 'mermaid':
            downloadBlob(new Blob([toMarkdown(file, plan, { words, prompts }).mermaid], { type: 'text/plain;charset=utf-8' }), `${name}-mermaid.${ext.mermaid}`);
            break;
          case 'json':
            downloadBlob(new Blob([JSON.stringify(currentOnly ? plan : file, null, 2)], { type: 'application/json;charset=utf-8' }), `${name}.${ext.json}`);
            break;
        }
      }
      toast(words('export.done'));
      planStore.close('export');
    } catch (e) {
      toast(e instanceof Error && /SVG|canvas|PNG/.test(e.message) ? words('export.pngFailed') : words('export.actionFailed'), { error: true });
    } finally {
      setBusy(false);
    }
  };
  const saveToFolder = async () => {
    if (!pid || !['html', 'svg', 'md', 'json'].includes(fmt)) return;
    const name = `${slug(shown.title)}.${ext[fmt]}`;
    try {
      const answer = await actions.run(pid, 'plan.export', { format: fmt, prompts, out: name });
      if (answer.ok) { toast(words('export.done')); planStore.close('export'); }
      else toast(words('export.actionFailed'), { error: true });
    } catch {
      toast(words('export.actionFailed'), { error: true });
    }
  };
  return (
    <DialogShell width={460} maxHeight="70dvh" label={words('export.title')} onClose={() => planStore.close('export')}>
      <DialogHead icon={<Download size={16} strokeWidth={1.75} />} title={words('export.title')} sub={words('export.desc')}
        onClose={() => planStore.close('export')} closeLabel={words('common.close')} />
      <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
          {FORMAT_OF_GROUP.map(({ group, keys }) => (
            <div key={group} role="radiogroup" aria-label={words(`export.group.${group}`)}>
              <div className="px-2.5 pb-1 pt-2.5 text-[11.5px] font-semibold text-[var(--text-faint)]">{words(`export.group.${group}`)}</div>
              {keys.map((key) => (
                <FormatRow key={key} icon={ICONS[key]} label={words(`export.${key}`)} hint={words(`export.${key}Hint`) || undefined}
                  picked={fmt === key} onPick={() => setFmt(key)} />
              ))}
            </div>
          ))}
          <div className="mt-1 border-t border-[var(--border)] pt-1">
            <CheckRow checked={prompts} label={words('export.includePrompts')} onToggle={() => setPrompts((v) => !v)} />
            <CheckRow checked={currentOnly} label={words('export.currentOnly')} onToggle={() => setCurrentOnly((v) => !v)} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-2">
          {pid && ['html', 'svg', 'md', 'json'].includes(fmt) ? (
            <button type="button" onClick={saveToFolder} disabled={busy}
              className="h-7 rounded-lg px-2.5 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50">
              {words('export.saveTo')}
            </button>
          ) : null}
          <span className="flex-1" />
          <button type="button" onClick={() => planStore.close('export')}
            className="h-7 rounded-lg px-3 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {words('common.cancel')}
          </button>
          <button type="button" onClick={run} disabled={busy}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 text-[12px] font-medium text-[var(--on-primary)] transition hover:brightness-110 disabled:opacity-50">
            <Download size={13} strokeWidth={1.75} />
            {words('export.do')}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}

export default ExportDialog;
