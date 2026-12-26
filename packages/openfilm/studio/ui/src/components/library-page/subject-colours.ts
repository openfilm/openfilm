import { lookup } from '@/i18n';
import { say, sayError } from '@/lib/library-undo';
import { fillIn } from './words';

/** A color to be written elsewhere. */
export const copyColour = (hex: string): Promise<void> => navigator.clipboard.writeText(hex.toUpperCase()).then(() => { say(fillIn(lookup('libraryPage.copied'), { words: hex.toUpperCase() })); }, () => sayError(lookup('libraryPage.failed')));
