import React from 'react';
import { ContextMenu, type ContextMenuEntry } from 'openfilm/studio-ui/components/ContextMenu.tsx';
import { Toast, useToast } from 'openfilm/studio-ui/components/Toast.tsx';
import { linkOfCommand } from 'openfilm/studio-ui/lib/links.ts';
import type { PromptReference } from '@openfilm/shared';
import { useT } from '@/i18n';
import { desktopBridge } from '@/lib/desktop-bridge';
import { escTaken } from '@/lib/esc-stop';
import { app, type Project, type Reference } from '../app-bridge';

export type ConversationTarget =
  | { kind: 'link'; href: string }
  | { kind: 'file'; path: string; label: string; open?: () => void; preview?: false }
  | { kind: 'file'; path: string; label: string; open: () => void; preview: true }
  | { kind: 'reference'; reference: Reference; open?: () => void }
  | { kind: 'skill'; pill: PromptReference; open?: () => void };

type AttachTarget = Exclude<ConversationTarget, { kind: 'link' }>;
type OpenMenu = (trigger: HTMLElement, target: ConversationTarget, at?: { x: number; y: number }) => void;

export const ConversationMenuContext = React.createContext<OpenMenu | null>(null);

/** Files from the change list and @ pills are literal paths, with no link fragment. */
function openConversationFile(path: string) {
  const link = linkOfCommand({ type: 'show-file', path });
  if (link) app?.openInStudio?.(link);
}

export function conversationMenuTrigger(open: OpenMenu | null, target: ConversationTarget | null, keyboardActivation = false) {
  if (!open || !target) return undefined;
  return {
    'aria-haspopup': 'menu' as const,
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      open(event.currentTarget, target, event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined);
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')
        && !(keyboardActivation && (event.key === 'Enter' || event.key === ' '))) return;
      event.preventDefault();
      event.stopPropagation();
      open(event.currentTarget, target);
    },
  };
}

export function ConversationMenuProvider({ project, onAttach, children }: {
  project: Pick<Project, 'id' | 'path'>;
  onAttach: (target: AttachTarget) => void;
  children: React.ReactNode;
}) {
  const t = useT();
  const toast = useToast();
  const [menu, setMenu] = React.useState<{ x: number; y: number; trigger: HTMLElement; items: ContextMenuEntry[] } | null>(null);
  const close = (escape?: KeyboardEvent) => {
    if (escape) escTaken(escape);
    if (document.activeElement?.closest('[role="menu"]')) menu?.trigger.focus({ preventScroll: true });
    setMenu(null);
  };
  const open = React.useCallback<OpenMenu>((trigger, target, point) => {
    const item = (id: string, onSelect: () => void): ContextMenuEntry => ({ id, label: t(`conversationMenu.${id}`), onSelect });
    const copy = (id: string, text: string): ContextMenuEntry => item(id, () => {
      const failed = () => toast.showError(t('conversationMenu.copyFailed'));
      if (!navigator.clipboard) { failed(); return; }
      void navigator.clipboard.writeText(text).catch(failed);
    });
    let items: ContextMenuEntry[];
    if (target.kind === 'file' && target.preview) {
      const platform = desktopBridge()?.platform;
      const action = async (what: 'copy' | 'reveal') => {
        try { if (await app?.chatFile(target.path, what)) return; } catch { /* unavailable */ }
        toast.showError(t(what === 'copy' ? 'conversationMenu.copyFailed' : 'conversationMenu.revealFailed'));
      };
      const attach = async () => {
        if (await app?.chatFile(target.path, 'check').catch(() => false) === true) onAttach(target);
        else toast.showError(t('assets.previewFailed'));
      };
      items = [item('openBrowser', target.open), item('copyFilePath', () => action('copy')),
        item(platform === 'darwin' ? 'revealFinder' : 'revealFolder', () => action('reveal')),
        item('attach', attach)];
    } else if (target.kind === 'link') {
      let url: URL;
      try { url = new URL(target.href, location.href); } catch { return; }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
      items = [item('openLink', () => window.open(url.href, '_blank', 'noopener,noreferrer')), copy('copyLink', url.href)];
    } else {
      items = [item('attach', () => onAttach(target))];
      if (target.kind === 'file') {
        const platform = desktopBridge()?.platform;
        const absolute = platform === 'win32'
          ? `${project.path.replace(/[\\/]+$/, '')}\\${target.path.replace(/\//g, '\\')}`
          : `${project.path.replace(/\/+$/, '')}/${target.path}`;
        items.push({ id: 'copy', label: t('conversationMenu.copy'), submenu: [
          copy('copyPath', target.path), copy('copyAbsolutePath', absolute),
        ] });
        items.push({ id: 'actions', separator: true });
        items.push(item('openStudio', target.open ?? (() => openConversationFile(target.path))));
        const reveal = () => {
          const failed = () => toast.showError(t('conversationMenu.revealFailed'));
          void fetch(`/api/projects/${encodeURIComponent(project.id)}/reveal`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: target.path }),
          }).then((res) => { if (!res.ok) failed(); }, failed);
        };
        items.push(item(platform === 'darwin' ? 'revealFinder' : 'revealFile', reveal));
      } else if (target.kind === 'reference') {
        items.push(target.reference.link ? copy('copyReference', target.reference.link) : copy('copyName', target.reference.label));
        if (target.open) items.push({ id: 'actions', separator: true }, item('showReference', target.open));
      } else {
        items.push(copy('copyName', target.pill.label));
        if (target.open) items.push({ id: 'actions', separator: true }, item('openSkill', target.open));
      }
    }
    const bounds = trigger.getBoundingClientRect();
    setMenu({ ...(point ?? { x: bounds.left, y: bounds.bottom }), trigger, items });
  }, [onAttach, project.id, project.path, t, toast.showError]);

  return (
    <ConversationMenuContext.Provider value={open}>
      {children}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={close} /> : null}
      <Toast toast={toast.current} />
    </ConversationMenuContext.Provider>
  );
}
