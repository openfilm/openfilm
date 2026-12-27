/** A space owns a subtree, not a replacement Saved root. Paths in existing projects never change. */
export interface FileSpace { id: string; name: string; dir: string; location: string }
export interface SpaceIndex { active: string; spaces: readonly FileSpace[] }

/** The menu shows the containing folder. The exact location is available on hover and in Finder. */
export function spaceLocation({ location, dir }: FileSpace) {
  return dir ? location.slice(0, -dir.length - 1) : location;
}

export function spaceScope(index: SpaceIndex) {
  const active = index.spaces.find(({ id }) => id === index.active);
  if (!active) throw new Error('Missing active file space');
  const reserved = new Set(index.spaces.map(space => space.dir.toLowerCase()).filter(Boolean));
  const dir = active.dir;
  const root = dir ? 'saved/' + dir : 'saved';
  const contains = (path: string): boolean => {
    if (dir) return path === dir || path.startsWith(dir + '/');
    const slash = path.indexOf('/');
    return !reserved.size || !reserved.has((slash === -1 ? path : path.slice(0, slash)).toLowerCase());
  };
  const includes = (path: string): boolean => path.startsWith('saved/') && contains(path.slice(6));
  return { active, spaces: index.spaces, root, contains, includes };
}
export type SpaceScope = ReturnType<typeof spaceScope>;
