/**
 * The card's right-click menu: hand the task to the agent, copy its prompt, mark it, change
 * its type, wire it, link it, go back to the project as it was then; a task in review can be sent back, and any task
 * can be removed (after asking). The brief card gets a shorter menu: copy it in full, or edit it. Everything is read
 * from the store; the panel `context` carries `{ id, x, y }` — the card and where the pointer was.
 */
import { useState } from 'react';
import { ArrowUp, Check, CirclePlay, Copy, GitBranch, History, Link2, SquarePen, Tags, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'openfilm/studio';
import { ConfirmDialog, ContextMenu, type ContextMenuEntry } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import type { Task } from '../lib/types';

/** The node id the brief card is known by (layout and the detail panel use the same). */
const BRIEF_ID = 'brief';

/** The store hands the task over (`handTo(task)` puts the task's package in the chat's input). */
function handTo(task: Task): void {
  planStore.handTo(task);
}

/** The text copy takes: the task's prompt, or the brief in full (its five parts, one paragraph each, empty ones out). */
function copyableText(task: Task | null, brief: { style: string; pace: string; tech: string; plan: string; notes: string }): string {
  if (task) return task.prompt ?? '';
  return [brief.style, brief.pace, brief.tech, brief.plan, brief.notes].map((s) => s.trim()).filter((s) => s !== '').join('\n\n');
}

async function copyText(text: string, say: () => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    say();
  } catch {
    /* no clipboard (not a secure context): nothing said, the menu is gone anyway */
  }
}

export function PlanContextMenu() {
  const plan = usePlanStore((s) => s.plan);
  const words = useWords();
  /* the remove asks first; kept here so the dialog outlives the menu (closing the menu closes the panel) */
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const at = usePlanStore((s) => s.panels.context);

  /* menu entries; null = the card went away (another session removed it) or there is no board: draw nothing */
  let items: ContextMenuEntry[] | null = null;
  if (at && plan) {
    const isBrief = at.id === BRIEF_ID;
    const task = isBrief ? null : (plan.tasks.find((t) => t.id === at.id) ?? null);
    if (isBrief) {
      items = [
        {
          id: 'brief-copy',
          label: words('menu.briefCopy'),
          icon: <Copy />,
          onSelect: () => void copyText(copyableText(null, plan.brief), () => toast(words('common.copied'))),
        },
        { id: 'brief-edit', label: words('menu.briefEdit'), icon: <SquarePen />, onSelect: () => planStore.open('detail', { id: BRIEF_ID }) },
      ];
    } else if (task) {
      const setStatus = (to: Task['status']) => {
        void planStore.apply([{ op: 'set', id: task.id, field: 'status', from: task.status, to }]);
      };
      items = [
        {
          id: 'hand',
          label: words('menu.handTo'),
          icon: <ArrowUp />,
          shortcut: '↵',
          onSelect: () => handTo(task),
        },
        {
          id: 'copy-prompt',
          label: words('menu.copyPrompt'),
          icon: <Copy />,
          shortcut: 'Ctrl ⇧ C',
          disabled: !(task.prompt ?? '').trim(),
          hint: words('menu.noPrompt'),
          onSelect: () => void copyText(task.prompt ?? '', () => toast(words('common.copied'))),
        },
        { id: 'mark-doing', label: words('menu.markDoing'), icon: <CirclePlay />, shortcut: 'I', onSelect: () => setStatus('doing') },
        { id: 'mark-done', label: words('menu.markDone'), icon: <Check />, shortcut: 'O', onSelect: () => setStatus('done') },
        { id: 'sep-1', separator: true },
        {
          id: 'retype',
          label: words('menu.retype'),
          icon: <Tags />,
          shortcut: '▸',
          onSelect: () => planStore.open('category', { id: task.id, x: at.x, y: at.y }),
        },
        { id: 'deps', label: words('menu.addDep'), icon: <GitBranch />, shortcut: 'L', onSelect: () => planStore.open('deps', { id: task.id }) },
        { id: 'links', label: words('menu.link'), icon: <Link2 />, onSelect: () => planStore.open('links', { id: task.id }) },
        { id: 'history', label: words('menu.history'), icon: <History />, onSelect: () => planStore.open('history', { task: task.id }) },
        { id: 'sep-2', separator: true },
        ...(task.status === 'review'
          ? [{ id: 'reject', label: words('menu.reject'), icon: <Undo2 />, danger: true, onSelect: () => planStore.open('reject', { id: task.id }) }]
          : []),
        {
          id: 'remove',
          label: words('common.delete'),
          icon: <Trash2 />,
          shortcut: '⌫',
          danger: true,
          onSelect: () => setRemoving({ id: task.id, title: task.title }),
        },
      ];
    }
  }

  return (
    <>
      {at && items ? <ContextMenu x={at.x} y={at.y} items={items} onClose={() => planStore.close('context')} /> : null}
      <ConfirmDialog
        open={removing !== null}
        danger
        title={words('menu.removeTitle')}
        description={removing ? words('menu.removeAsk').replace('{task}', removing.title) : ''}
        confirmLabel={words('common.delete')}
        cancelLabel={words('common.cancel')}
        onConfirm={() => {
          const id = removing?.id;
          setRemoving(null);
          if (id) void planStore.apply([{ op: 'removeTask', id }]);
        }}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}
