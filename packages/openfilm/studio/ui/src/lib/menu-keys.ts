/**
 * An open menu answers the letters written at its lines' right, as the Claude app's menus and macOS's do: the line
 * whose shortcut is that one character runs (P pins, R renames). A key with ⌘, Ctrl or ⌥ is the app's, not the menu's,
 * and so is a shortcut longer than one character (⌘C, ⇧E): those are only written there, to be learned.
 */
export interface KeyedLine {
  shortcut?: string;
  disabled?: boolean;
}

export function keyedLine<T extends KeyedLine>(
  lines: readonly T[],
  event: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; isComposing?: boolean },
): T | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return null;
  if ([...event.key].length !== 1 || event.key === ' ') return null;
  const key = event.key.toLocaleUpperCase();
  return lines.find((line) => !line.disabled && line.shortcut !== undefined && [...line.shortcut].length === 1
    && line.shortcut.toLocaleUpperCase() === key) ?? null;
}
