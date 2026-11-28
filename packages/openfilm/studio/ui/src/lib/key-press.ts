/**
 * A key press as the editor reads it (`KeyPress`, what a KeyboardEvent has of it) and the letter it types (`letterOf`).
 * Which key does what is lib/keymap's.
 *
 * Plain letters are read by the letter they type, so they follow the keyboard's layout; on a layout without Latin
 * letters (Korean, Russian…) by where the key is on a US keyboard.
 */

export interface KeyPress {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** The letter a key types (lower case), or where it is on a US keyboard when it types none. */
export function letterOf(e: Pick<KeyPress, 'key' | 'code'>): string {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (/^[a-z]$/.test(key)) return key;
  const code = /^Key([A-Z])$/.exec(e.code ?? '')?.[1];
  return code ? code.toLowerCase() : key;
}
