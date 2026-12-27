import * as React from 'react';
import { MenuSelect, type MenuChoice, type MenuGroup } from '../../MenuSelect';

/** A field of these pages that offers a few choices: Studio's own menu, over the dialogs they open in. */
export function Choose({ choices, groups, onPick, ...field }: { choices?: MenuChoice[]; groups?: MenuGroup[]; onPick: (value: string) => void }
  & Omit<React.ComponentProps<typeof MenuSelect>, 'groups' | 'onPick' | 'size' | 'layer'>) {
  return <MenuSelect size="md" layer={10120} menuWidth="content" {...field} groups={groups ?? [{ choices: choices ?? [] }]} onPick={onPick} />;
}
