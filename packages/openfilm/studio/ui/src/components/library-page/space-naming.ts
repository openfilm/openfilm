/** A file library's name: what it is called here, whether another one has that name, and giving it a new one. */
import * as React from 'react';
import { useSpaceText } from '@/i18n/library-files';
import { changeSpace, useFileSpaces } from '@/lib/file-spaces';
import type { FileSpace } from '@/lib/file-space-scope';

const alike = (name: string) => name.trim().normalize().toLowerCase();

export function useSpaceNaming() {
  const { scope } = useFileSpaces();
  const t = useSpaceText();
  /* the new name is shown at once, while it is being written down */
  const [given, setGiven] = React.useState<{ id: string; name: string } | null>(null);
  const [error, setError] = React.useState('');
  const nameOf = (space: FileSpace) => (given?.id === space.id ? given.name : space.name || t('primary'));
  /** Another library has this name (`own`: the one being named, none for a new one). */
  const taken = (name: string, own?: string) => (scope.spaces.some(space => space.id !== own && alike(nameOf(space)) === alike(name)) ? t('duplicate') : null);
  /** Why the server did not take a name. */
  const refusal = (e: unknown) => t(e instanceof Error && e.message === '400' ? 'invalid' : e instanceof Error && e.message === '409' ? 'duplicate' : 'failed');
  const rename = async (id: string, name: string) => {
    setError('');
    setGiven({ id, name });
    try { await changeSpace({ action: 'rename', id, name: name.normalize() }); }
    catch (e) { setError(refusal(e)); }
    finally { setGiven(null); }
  };
  return { nameOf, taken, refusal, rename, renaming: given !== null, error, setError };
}
