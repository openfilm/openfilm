import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Copy, Files, FolderOpen, Link2 } from 'lucide-react';
import { useT } from '@/i18n';
import type { ImportMode } from '../media-import-menu';
import type { ContextMenuItem } from '../ContextMenu';
import './FileImport.css';

type Preference = ImportMode | 'ask';
type Answer = (choice: ImportMode | null) => void;
const key = 'openfilm.library.import-mode';
const changed = 'openfilm-library-import-mode';
let fallback: Preference = 'copy';
function readMode(): Preference {
  try {
    const value = localStorage.getItem(key);
    return value === 'ask' || value === 'link' ? value : 'copy';
  } catch { return fallback; }
}
function setMode(mode: Preference) {
  fallback = mode;
  try { localStorage.setItem(key, mode); } catch { /* This window only. */ }
  window.dispatchEvent(new Event(changed));
}
function subscribe(update: () => void) {
  const sync = (e: StorageEvent) => { if (!e.key || e.key === key) update(); };
  window.addEventListener('storage', sync);
  window.addEventListener(changed, update);
  return () => {
    window.removeEventListener('storage', sync);
    window.removeEventListener(changed, update);
  };
}

/** Decide once per batch, after a successful pick or drop, before writing or creating progress cards. */
export function useFileImport(active: boolean) {
  const mode = React.useSyncExternalStore(subscribe, readMode);
  const [batch, setBatch] = React.useState<string[] | null>(null);
  const answer = React.useRef<Answer | null>(null);
  React.useEffect(() => {
    if (!active) setBatch(null);
    return () => { answer.current?.(null); answer.current = null; };
  }, [active]);
  const decide = async (names: string[]): Promise<ImportMode | null> => {
    if (!active || !names.length || answer.current) return null;
    if (mode !== 'ask') return mode;
    return new Promise(resolve => { answer.current = resolve; setBatch(names); });
  };
  const finish: Answer = choice => {
    answer.current?.(choice);
    answer.current = null;
    setBatch(null);
  };
  return { mode, setMode, decide, dialog: active && batch && <ImportQuestion names={batch} finish={finish} /> };
}

function ImportQuestion({ names, finish }: { names: string[]; finish: Answer }) {
  const t = useT();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const label = React.useId();
  React.useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="file-import-question" aria-labelledby={label}
    onCancel={e => { e.preventDefault(); finish(null); }}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); finish(null); } }}>
    <h2 id={label}>{t('desktopNavigation.libImportQuestion')}</h2>
    <p dir="auto">{names.length === 1 ? names[0] : t('desktopNavigation.libImportBatch').replace('{n}', names.length.toLocaleString())}</p>
    {(['copy', 'link'] as const).map(option => <button key={option} type="button" data-import-confirm={option} onClick={() => finish(option)}>
      {option === 'copy' ? <Copy size={18} /> : <Link2 size={19} />}
      <span>{t(option === 'copy' ? 'desktopNavigation.libCopyMode' : 'desktopNavigation.libLinkMode')}
        <small>{t(option === 'copy' ? 'desktopNavigation.libCopyHint' : 'desktopNavigation.libLinkHint')}</small>
      </span>
      <ChevronRight size={15} />
    </button>)}
    <button type="button" className="file-import-cancel" onClick={() => finish(null)}>{t('confirm.cancel')}</button>
  </dialog>, document.body);
}

export interface FileImportProps {
  mode: Preference;
  setMode: (mode: Preference) => void;
  pick: (folder: boolean) => void;
}

export function fileImportItems(t: (key: string) => string, pick: FileImportProps['pick']): ContextMenuItem[] {
  return [
    { id: 'import-files', icon: <Files size={16} />, label: t('desktopNavigation.libChooseFiles'), onSelect: () => pick(false) },
    { id: 'import-folder', icon: <FolderOpen size={16} />, label: t('desktopNavigation.libChooseFolder'), onSelect: () => pick(true) },
  ];
}

export function FileImportSources({ pick, menu = false }: Pick<FileImportProps, 'pick'> & { menu?: boolean }) {
  const t = useT();
  return fileImportItems(t, pick).map(({ id, icon, label, onSelect }) => (
    <button type="button" key={id} data-import-source={id === 'import-files' ? 'files' : 'folder'}
      className={menu ? 'of-menu-item' : undefined} role={menu ? 'menuitem' : undefined} tabIndex={menu ? -1 : undefined}
      onClick={onSelect}>
      {menu ? <span className="of-menu-icon">{icon}</span> : icon}
      {label}
    </button>
  ));
}

export function FileImportSettings({ mode, setMode }: Pick<FileImportProps, 'mode' | 'setMode'>) {
  const t = useT();
  const options = [
    { id: 'copy', label: t('desktopNavigation.libCopyShort'), hint: t('desktopNavigation.libCopyHint') },
    { id: 'link', label: t('desktopNavigation.libLinkShort'), hint: t('desktopNavigation.libLinkHint') },
    { id: 'ask', label: t('desktopNavigation.libAskMode'), hint: t('desktopNavigation.libAskHint') },
  ] as const;
  return <>
    <div className="of-menu-header" aria-hidden="true">{t('desktopNavigation.libImportWays')}</div>
    {options.map(({ id, label, hint }) => <button type="button" key={id} data-import-mode={id} className="of-menu-item"
      role="menuitemradio" aria-checked={mode === id} title={hint} tabIndex={-1} onClick={() => setMode(id)}>
      <span className="flex-1">{label}</span>
      {mode === id && <Check aria-hidden />}
    </button>)}
  </>;
}

export function LibraryFileEmpty({ nested, pick }: Pick<FileImportProps, 'pick'> & { nested: boolean }) {
  const t = useT();
  return <div data-library-empty="">
    <div className="file-art" aria-hidden="true">
      <div className="file-film"><i /><i /><i /></div>
    </div>
    <h2>{t(nested ? 'media.emptyFolder' : 'desktopNavigation.libLibraryEmpty')}</h2>
    <p>{t(nested ? 'desktopNavigation.libLibraryEmpty' : 'desktopNavigation.libDropHint')}</p>
    <div className="file-import-choices">
      <div className="file-import-sources"><FileImportSources pick={pick} /></div>
    </div>
  </div>;
}
