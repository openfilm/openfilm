/**
 * The ways to start a film, in the projects' page (the desktop sidebar's, components/SidePage):
 *
 *   `NewProjectButton`  the page's main button, at the end of its bar: its words make a blank film at once, the chevron
 *                       beside them opens the other ways (on the canvas, a folder of this computer, a repository, an
 *                       example film, which is the Community's: the examples are browsed and opened there, never here).
 *   `ProjectStarts`     while there is no project yet, in place of the list: the same ways, each a card to press.
 */
import * as React from 'react';
import { ArrowUpRight, ChevronDown, Clapperboard, FolderOpen, Github, Plus, Shapes } from 'lucide-react';
import { useT } from '@/i18n';
import { openPlugins } from '@/lib/plugins-window';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import styles from './ProjectStarts.module.css';

export interface ProjectStartWays {
  busy: boolean;
  onNew: () => void; onCanvas: () => void; onFolder: () => void; onGitHub: () => void;
}

/** The example films, in the Community (where each has its page: watched, copied into a project, pointed at). */
export const openExampleFilms = () => openPlugins({ line: 'examples' });

export function NewProjectButton({ busy, onNew, onCanvas, onFolder, onGitHub }: ProjectStartWays) {
  const t = useT();
  const more = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const icon = { size: 16, strokeWidth: 1.6 } as const;
  const items: ContextMenuEntry[] = [
    { id: 'blank', label: t('desktopNavigation.startBlank'), icon: <Clapperboard {...icon} />, disabled: busy, onSelect: onNew },
    { id: 'canvas', label: t('desktopNavigation.startCanvas'), icon: <Shapes {...icon} />, disabled: busy, onSelect: onCanvas },
    { id: 'sep-open', separator: true },
    { id: 'folder', label: t('projects.openFolderShort'), icon: <FolderOpen {...icon} />, onSelect: onFolder },
    { id: 'github', label: t('projects.githubShort'), icon: <Github {...icon} />, onSelect: onGitHub },
    { id: 'sep-example', separator: true },
    { id: 'example', label: t('desktopNavigation.startExample'), icon: <ArrowUpRight {...icon} />, onSelect: openExampleFilms },
  ];
  return <>
    <span className="side-page-split" data-projects-new="">
      <button type="button" disabled={busy} data-start="new" onClick={onNew}><Plus size={14} strokeWidth={2.2} aria-hidden />{t('projects.newProject')}</button>
      <button ref={more} type="button" aria-haspopup="menu" aria-expanded={Boolean(menu)} aria-label={t('desktopNavigation.startTitle')} title={t('desktopNavigation.startTitle')}
        onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 6 }); }}>
        <ChevronDown size={14} strokeWidth={2} aria-hidden />
      </button>
    </span>
    {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" trigger={more} items={items} onClose={() => setMenu(null)} /> : null}
  </>;
}

export function ProjectStarts({ busy, onNew, onCanvas, onFolder, onGitHub }: ProjectStartWays) {
  const t = useT();
  const mark = { size: 22, strokeWidth: 1.5, 'aria-hidden': true } as const;
  const way = (id: string, icon: React.ReactNode, label: string, run: () => void, making = false) => (
    <button key={id} type="button" className={styles.way} data-start={id} disabled={making && busy} onClick={run}>
      <span className={styles.mark}>{icon}</span>
      <span className={styles.label}>{label}</span>
    </button>
  );
  return (
    <section className={styles.starts} aria-label={t('desktopNavigation.startTitle')} data-project-starts="">
      <h2>{t('projectBrowser.empty')}</h2>
      <div className={styles.row}>
        {way('new', <Clapperboard {...mark} />, t('desktopNavigation.startBlank'), onNew, true)}
        {way('canvas', <Shapes {...mark} />, t('desktopNavigation.startCanvas'), onCanvas, true)}
        {way('folder', <FolderOpen {...mark} />, t('projects.openFolderShort'), onFolder)}
        {way('github', <Github {...mark} />, t('projects.githubShort'), onGitHub)}
      </div>
      <button type="button" className={styles.examples} data-start="example" onClick={openExampleFilms}>
        {t('desktopNavigation.startExample')}<ArrowUpRight size={14} strokeWidth={1.8} aria-hidden />
      </button>
    </section>
  );
}
