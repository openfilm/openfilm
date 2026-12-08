/**
 * Under the agent's reply: what the turn changed in the project's files (lib/file-changes), as a coding agent's app
 * lists them (River, 2026-12-04, with a screenshot of one: styled as it, without its "view changes" at the bottom). A head
 * says how many files, with the way to take them back at its right (`onUndo`, an earlier turn's; the last turn's is
 * in its reply's footer) or that they were (`undone`); under it a row per file, no line between: its kind, its name
 * (green: new; struck: deleted), its folder, its lines added and removed, and on a click its changed lines. The first
 * few rows show; the rest open from the last row. No total of lines. Settings → Developer turns it off.
 */
import React from 'react';
import { File, FileAudio, FileCode, FileImage, FileJson, FileText, FileVideo } from 'lucide-react';
import { useT } from '@/i18n';
import type { FileChange, FileHunk } from '@/lib/file-changes';
import { ConversationMenuContext, conversationMenuTrigger } from './ConversationMenu';
import { StickToBottomContext } from './useStickToBottom';

/** rows shown before "N more files" */
const ROWS_SHOWN = 4;

const ICONS: Array<[RegExp, typeof File]> = [
  [/\.(html?|css|[cm]?js|jsx|tsx?|py|sh)$/i, FileCode],
  [/\.json$/i, FileJson],
  [/\.(md|txt|srt|vtt|csv|ya?ml|toml|xml)$/i, FileText],
  [/\.(png|jpe?g|gif|webp|avif|svg)$/i, FileImage],
  [/\.(mp3|m4a|wav|aac|ogg|flac|opus)$/i, FileAudio],
  [/\.(mp4|mov|webm|mkv|m4v)$/i, FileVideo],
];
const iconOf = (path: string) => ICONS.find(([test]) => test.test(path))?.[1] ?? File;

/* the card's sides, its head's and its rows' alike (measured on the reference: 18px at its scale) */
const SIDES = 'px-[18px]';

export function FileChangesList({ changes, onUndo, undone = false }: { changes: FileChange[]; onUndo?: () => void; undone?: boolean }) {
  const t = useT();
  const thread = React.useContext(StickToBottomContext);
  const [all, setAll] = React.useState(false);
  const shown = all ? changes : changes.slice(0, ROWS_SHOWN);
  const hidden = changes.length - shown.length;
  /* opening a row or the rest makes the reply taller: the thread stays where it is, as it does for the work summary */
  const keepPlace = () => thread?.skipNextPin();
  const title = t(changes.length === 1 ? 'fileChanges.filesOne' : 'fileChanges.files').replace('{n}', String(changes.length));

  return (
    <div data-file-changes="" className="min-w-0 overflow-hidden rounded-[10px] border border-[var(--border)] text-[13px]">
      <div className={`flex h-9 min-w-0 items-center gap-3 border-b border-[var(--border-strong)] ${SIDES}`}>
        <span className="min-w-0 truncate text-[var(--text)]">{title}</span>
        {undone ? <span className="ml-auto shrink-0 text-[var(--text-muted)]">{t('fileChanges.undone')}</span>
          : onUndo ? (
            <button type="button" onClick={onUndo}
              className="ml-auto shrink-0 rounded text-[var(--text-muted)] outline-none transition-colors hover:text-[var(--text)] focus-visible:shadow-[0_0_0_1.5px_var(--accent)]">
              {t('undo.button')}
            </button>
          ) : null}
      </div>
      <div className="py-1.5">
        {shown.map((change) => <FileRow key={change.path} change={change} onToggle={keepPlace} />)}
        {hidden > 0 || changes.length > ROWS_SHOWN ? (
          <button
            type="button"
            onClick={() => { keepPlace(); setAll((value) => !value); }}
            className={`flex h-7 w-full items-center ${SIDES} text-left text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]`}
          >
            {hidden > 0 ? t('fileChanges.more').replace('{n}', String(hidden)) : t('fileChanges.fewer')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function FileRow({ change, onToggle }: { change: FileChange; onToggle: () => void }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const Icon = iconOf(change.path);
  const slash = change.path.lastIndexOf('/');
  const name = change.path.slice(slash + 1);
  const folder = slash > 0 ? change.path.slice(0, slash) : '';
  const lines = Boolean(change.added || change.removed);
  const canOpen = Boolean(change.hunks?.length);
  const openMenu = React.useContext(ConversationMenuContext);
  const menu = conversationMenuTrigger(openMenu, { kind: 'file', path: change.path, label: name }, !canOpen);
  const named = change.change === 'added' ? 'text-[var(--ok)]' : change.change === 'removed' ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text)]';
  const row = (
    <>
      <Icon size={14} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
      <span className="min-w-0 truncate" title={change.path}>
        <span className={named}>{name}</span>
        {folder ? <span className="ml-2 text-[var(--text-muted)]">{folder}</span> : null}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1 pl-3 tabular-nums">
        {change.added ? <span className="text-[var(--ok)]">+{change.added}</span> : null}
        {change.removed ? <span className="text-[var(--err)]">−{change.removed}</span> : null}
        {/* a file without lines (a picture, a sound) changed in place: said, as new and deleted ones say it by their name */}
        {!lines && change.change === 'changed' ? <span className="text-[var(--text-muted)]">{t('fileChanges.changed')}</span> : null}
      </span>
    </>
  );
  const shell = `flex h-7 w-full min-w-0 items-center gap-2 ${SIDES} text-left`;
  return (
    <div className="min-w-0">
      {canOpen ? (
        <button type="button" aria-expanded={open} onClick={() => { onToggle(); setOpen((value) => !value); }} {...menu}
          className={`${shell} transition-colors hover:bg-[var(--bg-hover)] ${open ? 'bg-[var(--bg-hover)]' : ''}`}>
          {row}
        </button>
      ) : <div className={shell} role={menu ? 'button' : undefined} tabIndex={menu ? 0 : undefined} {...menu}>{row}</div>}
      {open && change.hunks ? <Hunks hunks={change.hunks} cut={change.cut === true} /> : null}
    </div>
  );
}

/* the changed lines as git shows them: each hunk's place, then its lines, removed (−) and added (+) */
function Hunks({ hunks, cut }: { hunks: FileHunk[]; cut: boolean }) {
  const t = useT();
  return (
    <div className="my-1 max-h-[360px] min-w-0 overflow-auto border-y border-[var(--border)] font-mono text-[11.5px] leading-[18px]">
      {hunks.map((hunk, i) => (
        <React.Fragment key={i}>
          <div className="w-max min-w-full whitespace-pre px-3 text-[var(--text-faint)] opacity-80">
            @@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
          </div>
          {hunk.lines.map((line, j) => {
            const sign = line[0];
            return (
              <div key={j} className={`flex w-max min-w-full whitespace-pre pr-3 ${sign === '-' ? 'bg-[var(--err)]/15 text-[var(--err)]' : sign === '+' ? 'bg-[var(--ok)]/15 text-[var(--ok)]' : 'text-[var(--text-faint)]'}`}>
                <span aria-hidden className="w-6 shrink-0 select-none text-center opacity-80">{sign === '-' ? '−' : sign === '+' ? '+' : ''}</span>
                <span>{line.slice(1)}</span>
              </div>
            );
          })}
        </React.Fragment>
      ))}
      {cut ? <div className="px-3 py-1 font-sans text-[12px] text-[var(--text-faint)]">{t('fileChanges.cut')}</div> : null}
    </div>
  );
}
