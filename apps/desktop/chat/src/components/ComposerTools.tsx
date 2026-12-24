/**
 * The composer's buttons, the same wherever a message is written: a project's composer (App.tsx), Chat's home
 * (HomeComposer), and the chat where no project is open (HomeChat). Between them stands the agent's (ModelPopover).
 */
import React from 'react';
import { AtSign, BookOpenText, Folder, Paperclip, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { Popover } from '@/components/Popover';
import { Tooltip } from '@/components/Tooltip';

const FILES_KEY = /mac/i.test(navigator.platform) ? '⌘ U' : 'Ctrl+U';

/** Whether the button is what one sees there: not hidden, nor under a page or a dialog shown over it. */
function inFront(button: HTMLElement | null): boolean {
  if (!button) return false;
  const { left, top, width, height } = button.getBoundingClientRect();
  return width > 0 && button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

/**
 * The + at the composer's start: what can be put in the message, each with the key that does the same. What has no
 * `on…` here is not offered (nothing to point at with no project open). ⌘U (Ctrl+U) picks files with the menu closed.
 */
export function AddMenu({ placement = 'top', onReference, onFiles, onFolder, onSkill }: {
  placement?: 'top' | 'auto';
  /** what is in the project, as `@` */
  onReference?: () => void;
  onFiles: (files: File[]) => void;
  onFolder?: () => void;
  /** a skill, as `/` */
  onSkill: () => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  const picked = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      /* the editor has taken it already while the caret is in the message (its underline, of no use in plain text) */
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'u' || !inFront(button.current)) return;
      event.preventDefault();
      picked.current?.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const item = (icon: React.ReactNode, text: string, run: () => void, keys?: string) => (
    <button type="button" role="menuitem" onClick={() => { setOpen(false); run(); }} className="of-menu-item">
      <span className="of-menu-icon">{icon}</span><span className="min-w-0 flex-1 truncate">{text}</span>
      {keys ? <span className="of-menu-hint">{keys}</span> : null}
    </button>
  );
  return (
    <>
      <Popover open={open} onOpenChange={setOpen} placement={placement} align="start" anchorRef={button} bare
        trigger={(
          <Tooltip label={open ? undefined : t('project.addMenu')}>
            <button ref={button} type="button" data-composer-add="" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={t('project.addMenu')}
              className={`-my-0.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${open ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
              <Plus size={16} strokeWidth={1.75} />
            </button>
          </Tooltip>
        )}>
        {/* the popup menu (Studio's globals.css .of-menu) */}
        <div role="menu" aria-label={t('project.addMenu')} className="of-menu flex w-max min-w-[224px] max-w-[320px] flex-col">
          <div className="of-menu-header">{t('project.referenceHere')}</div>
          {onReference ? item(<AtSign aria-hidden />, t('project.addReference'), onReference, '@') : null}
          {item(<Paperclip aria-hidden />, t('project.addAttachment'), () => picked.current?.click(), FILES_KEY)}
          {onFolder ? item(<Folder aria-hidden />, t('project.addFolder'), onFolder) : null}
          <div role="separator" className="of-menu-sep" />
          {item(<BookOpenText aria-hidden />, t('project.addSkillRef'), onSkill, '/')}
        </div>
      </Popover>
      <input ref={picked} type="file" multiple hidden onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        /* the same file picked again is a change too */
        event.target.value = '';
        if (files.length) onFiles(files);
      }} />
    </>
  );
}

/** The button at the composer's end: sends the message (or, in a conversation, stops or goes on with the turn). */
export function ComposerAction({ label, shortcut, children, ...button }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className' | 'aria-label'> & {
  label: string; shortcut?: string | undefined; children: React.ReactNode;
}) {
  return (
    <Tooltip label={label} {...(shortcut ? { shortcut } : {})}>
      <button {...button} type="button" aria-label={label}
        className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:text-[var(--text-faint)] disabled:hover:bg-transparent">
        {children}
      </button>
    </Tooltip>
  );
}
