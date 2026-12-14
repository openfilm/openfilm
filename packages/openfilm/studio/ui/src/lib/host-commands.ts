/**
 * Routes host commands (`desktop:open-link`, `desktop:open-settings`, and browser/workbench actions) to whichever
 * surface is currently in front: an active project's frame, or `DesktopHome` when no project is open. Keeping one
 * listener registered on `studioHost.onCommand` ensures `takeLink()` and `onOpenLink()` also run on the Home view.
 */
import { studioHost, type CommunityItem, type StudioCommand, type StudioHost } from './host.ts';
import { pageFront } from './page-front.ts';

/** Target passed to `openPlugins` for a `show-examples` host command. */
export function communityTarget(open: CommunityItem | undefined): { line?: string; page?: string; sub?: string } {
  if (open?.kind === 'skill') return { page: open.name };
  if (open?.kind === 'discover') return { line: 'kind:skills' };
  if (open?.kind === 'community') return { line: open.tab };
  /* the window's own list of them, where the desktop app's Library is not (the shell opens that: openYourSkills) */
  if (open?.kind === 'your-skills') return { line: 'tools', sub: 'skills' };
  if (open?.kind === 'plugins') return {};
  return { line: 'examples', ...(open?.kind === 'example' ? { page: `example:${open.id}` } : {}) };
}

/** Create an isolated command router, parameterized for tests. */
export function createCommandHub({
  host,
  front,
}: {
  host: () => Pick<StudioHost, 'onCommand'> | null | undefined;
  front: { get(): string | null };
}) {
  const handlers = new Map<string, (command: StudioCommand) => void>();
  let taken = false;
  return function takeHostCommands(key: string, handle: (command: StudioCommand) => void): () => void {
    handlers.set(key, handle);
    const currentHost = host();
    if (!taken && currentHost?.onCommand) {
      taken = true;
      currentHost.onCommand((command) => {
        const active = front.get();
        (active != null ? handlers.get(active) : handlers.get('') ?? [...handlers.values()].at(-1))?.(command);
      });
    }
    return () => {
      if (handlers.get(key) === handle) handlers.delete(key);
    };
  };
}

/** Register a host-command handler for a project id (or `''` for `DesktopHome`) and return an unregister callback. */
export const takeHostCommands = createCommandHub({
  host: () => studioHost,
  front: pageFront,
});
