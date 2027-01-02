/**
 * The composer's buttons, the same wherever a message is written: a project's composer (App.tsx), Chat's home
 * (HomeComposer), and the chat where no project is open (HomeChat). Between them stands the agent's (ModelPopover).
 */
import React from 'react';
import { Folder, Paperclip, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { Popover } from '@/components/Popover';
import { Tooltip } from '@/components/Tooltip';

/* the plan workbench in the chat (the plan plugin, the desktop's side), named here too so a composer that mounts the
   plan's controls takes them from the same place as its other buttons: the mode switch under the words, the run bar
   and the goal-mode capsule over the card. Both draw nothing where no project is open. */
export { PlanModeSwitch } from './PlanModeSwitch';
export { RunBar } from './RunBar';

const FILES_KEY = /mac/i.test(navigator.platform) ? '⌘ U' : 'Ctrl+U';

/** Whether the button is what one sees there: not hidden, nor under a page or a dialog shown over it. */
function inFront(button: HTMLElement | null): boolean {
  if (!button) return false;
  const { left, top, width, height } = button.getBoundingClientRect();
  return width > 0 && button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

/**
 * What is brought into a message: files, or a folder. Whether one comes as a file or by its address is told by what it is
 * (lib/held-files addModeOf), and not asked. The same menu everywhere, right at its button.
 */
export function AddMenu({ placement = 'top', onFiles, onFolder }: {
  placement?: 'top' | 'auto';
  onFiles: (files: File[], picked: boolean) => void;
  onFolder?: () => void;
}) {
  const t = useT();
  const [open, show] = React.useState(false);
  const pick = () => { show(false); picked.current?.click(); };
  const button = React.useRef<HTMLButtonElement>(null);
  const picked = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      /* the editor has taken it already while the caret is in the message (its underline, of no use in plain text) */
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'u' || !inFront(button.current)) return;
      event.preventDefault();
      pick();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const item = (icon: React.ReactNode, text: string, run: () => void, hint?: React.ReactNode) => (
    <button type="button" role="menuitem" onClick={run} className="of-menu-item">
      <span className="of-menu-icon">{icon}</span><span className="min-w-0 flex-1 truncate">{text}</span>
      {hint ? <span className="of-menu-hint">{hint}</span> : null}
    </button>
  );
  return (
    <>
      <Popover open={open} onOpenChange={show} placement={placement} align="start" anchorRef={button} bare
        trigger={(
          <Tooltip label={open ? undefined : t('project.addMenu')}>
            <button ref={button} type="button" data-composer-add="" aria-haspopup="menu" aria-expanded={open} onClick={() => show(!open)} aria-label={t('project.addMenu')}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${open ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
              <Plus size={18} strokeWidth={1.75} />
            </button>
          </Tooltip>
        )}>
        {/* the popup menu (Studio's globals.css .of-menu) */}
        <div role="menu" aria-label={t('project.addMenu')} className="of-menu flex w-max min-w-[224px] max-w-[320px] flex-col">
          {item(<Paperclip aria-hidden />, t('project.addAttachment'), pick, FILES_KEY)}
          {onFolder && item(<Folder aria-hidden />, t('project.addFolder'), () => { show(false); onFolder(); })}
        </div>
      </Popover>
      <input ref={picked} type="file" multiple hidden onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        /* the same file picked again is a change too */
        event.target.value = '';
        if (files.length) onFiles(files, true);
      }} />
    </>
  );
}

/** What a button at the composer's end looks like: the one that sends (or goes on), the one that stops, any other beside them. */
const ACTION = {
  send: 'bg-[var(--text)] text-[var(--bg-panel)] hover:opacity-85 active:scale-95 disabled:bg-[var(--bg-field)] disabled:text-[var(--text-faint)] disabled:hover:opacity-100 disabled:active:scale-100',
  stop: 'bg-[var(--bg-pressed)] text-[var(--text)] hover:brightness-110 active:scale-95',
  plain: 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:text-[var(--text-faint)] disabled:hover:bg-transparent',
};

/** A button at the composer's end: sends the message (or, in a conversation, stops or goes on with the turn). */
export function ComposerAction({ label, shortcut, look = 'plain', children, ...button }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className' | 'aria-label'> & {
  label: string; shortcut?: string | undefined; look?: keyof typeof ACTION; children: React.ReactNode;
}) {
  // Send and Stop share a button. Change both colors with the icon, animating only hover and press feedback.
  const feedback = look === 'plain' ? 'transition-colors' : 'transition-[opacity,scale,filter]';
  return (
    <Tooltip label={label} {...(shortcut ? { shortcut } : {})}>
      <button {...button} type="button" aria-label={label}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] ${feedback} duration-150 disabled:cursor-not-allowed ${ACTION[look]}`}>
        {children}
      </button>
    </Tooltip>
  );
}
