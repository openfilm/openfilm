/** What the card of tools and the window of all of them both go by: whether a tool is here, and where the voices were left. */
import { kept } from '@/lib/sidebar-state';
import type { HostAskKey } from '@/lib/host';
import type { Thing } from '../things';
import { skillOf } from './do';

/** On this computer: one of the Community's not got yet is not. */
export const isHere = (thing: Thing): boolean => skillOf(thing)?.installed !== false;

/** The language the voices are listed in; '': the one this app is in. */
export const voiceTongue = kept<string>('openfilm.voice-language', (raw) => raw ?? '', (said) => said);

/** How a card by the place to write is asked for (Composer): by its button, or by what is typed there. */
export interface Asking {
  open: boolean;
  /** what is looked for: typed after the `/` or the `@`, or in the card */
  asked: string;
  /** the button opened it, so it is typed in the card itself */
  own: boolean;
  onAsked: (words: string) => void;
  keys: React.Ref<{ key: (key: HostAskKey) => boolean }>;
  /** the button's press: opened, or closed again */
  onPress: () => void;
  /** closed with what was typed for it left as words */
  onClose: (why: 'escape' | 'away') => void;
  /** closed, what was typed for it taken out */
  onTaken: () => void;
}
