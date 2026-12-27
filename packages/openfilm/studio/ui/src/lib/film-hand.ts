/**
 * A thing of the Library held over the film that is open, before and after it goes in: tried on the picture, put in,
 * found again in the film and taken out. Whatever workbench shows the film answers (shell/frame `Wiring.hand`; the film
 * library's use-film-hand, for Cut and for Chat's player alike); the Library beside the film asks.
 */
import type { LibraryItem } from './library';
import type { MediaSources, WorkspaceResource } from './workspace-resources';

/** What a thing is to a film: each kind has one place it goes and one way of being tried. */
export type HandKind = 'filter' | 'effect' | 'sticker' | 'text' | 'captions' | 'transition' | 'music' | 'sound' | 'template' | 'picture' | 'recording';

/** What a thing in hand is known by: tried again, or with other words, it is the same one. */
export const handKey = (thing: HandThing): string => (thing.of === 'item' ? `item:${thing.item.id}` : `file:${thing.saved ? 'saved' : 'own'}:${thing.path}`);

/** A thing in hand: one of the Library's ready-made ones, or a file (of the Library, or of the project already). */
export type HandThing =
  | { of: 'item'; item: LibraryItem; name: string; /** a line of text's own words, typed over it */ words?: string }
  | {
    of: 'file'; path: string; name: string; kind: 'video' | 'image' | 'audio' | 'page' | /** no film takes it: only looked at */ 'other';
    /** it lies in the Library, not in the project yet */
    saved: boolean;
    /** kept on another disk: the project points at it there, nothing is copied */
    linked?: boolean;
    /** a sound: what it is to the film; not said, as its name says. Something seen: what the person keeps it among */
    role?: 'music' | 'sfx' | 'voice' | 'sticker' | 'text' | 'effect' | 'transition';
    durationMs?: number; w?: number; h?: number;
    /** the part of it taken, ms of the file */
    range?: { inMs: number; outMs: number };
    /** a picture of it, shown while it is tried */
    still?: string;
    /** the file as the Library's list, or the project's, has it: an editor's own viewer of files shows it so */
    file?: WorkspaceResource;
    /** where it is read from to be looked at: whatever it is, it is looked at by itself then, and not in the film */
    sources?: MediaSources;
  };

/**
 * Where a thing would go, or went. Times in ms of the film; shots counted from 1.
 *   film      over all of it
 *   shot      as long as the n-th shot is seen
 *   joint     where the n-th shot meets the next; `before` and `after`: moments the two are seen alone
 *   captions  every caption
 *   time      from that moment, for as long as it lasts
 *   after     between the n-th shot and what follows, which moves along
 *   over      over the n-th shot, whose sound goes on
 *   start     the film begins with it
 */
export type HandWhere =
  | { on: 'film' | 'captions' | 'time' | 'start'; from: number; to: number }
  | { on: 'shot' | 'after' | 'over'; n: number; from: number; to: number }
  | { on: 'joint'; n: number; from: number; to: number; before: number; after: number }
  | { on: 'none'; why: HandNo };
/** Why it has no place: the film is empty, has no two shots meeting, no captions; the track is locked; the shots are too short; it could not be got, or is not for films; the film cannot be changed just now. */
export type HandNo = 'empty' | 'no-joint' | 'no-captions' | 'locked' | 'short' | 'not-here' | 'not-now';

/** Something on its way out of the Library in the person's hand, to be let go of on the film. */
export interface HandCarried {
  /** seen on the picture as it would be there; null: it is not (several at once, one still to be fetched) */
  thing: HandThing | null;
  /** what is said of letting it go here: where it would go, or why it has no place; null: it is not tried */
  say: (where: HandWhere | null) => string;
  /** let go of on the film */
  put: () => void;
  /** the film put it in itself, where it was let go of (its timeline) */
  taken: () => void;
}

/** A thing of the Library a film uses. */
export interface FilmUse {
  key: string;
  kind: Exclude<HandKind, 'template' | 'picture' | 'captions'>;
  /** its clips; none for a transition the shots make themselves */
  ids: readonly string[];
  /** its file, in the project */
  src?: string;
  from: number;
  to: number;
  /** over the whole film */
  whole?: true;
  /** the shot it is on; of a transition, the first of the two it is between */
  n?: number;
  /** the thing itself, when the Library has it */
  item?: LibraryItem;
  /** a transition the shots make themselves: which */
  crossing?: string;
  /** a line of text's words */
  words?: string;
}

/** A shot of the film: the n-th picture under everything laid over it. */
export interface FilmShot { id: string; n: number; from: number; to: number }

export interface FilmHand {
  /** the project whose film it is */
  projectId: string;
  /** the film is read and can be changed */
  ready: boolean;
  /** its picture's size */
  stage: { w: number; h: number };
  lengthMs: number;
  shots: readonly FilmShot[];
  /** how many captions there are */
  captions: number;
  uses: readonly FilmUse[];
  /** every file of the project it plays */
  srcs: readonly string[];
  /** what is tried on the picture now, and where it would go */
  tried: HandThing | null;
  where: HandWhere | null;
  /** getting what is tried ready (not on this computer yet), or putting it in */
  busy: boolean;
  /** where what was put in last went, for as long as that is shown */
  placed: HandWhere | null;
  /** the film is playing, with what is tried in it */
  playing: boolean;
  /** Try a thing in the picture, the film's file as it is (null: let go of it). */
  tryOut: (thing: HandThing | null) => void;
  /** What the person carries over from the Library, which the picture takes; null: nothing any more. */
  carry: (carried: HandCarried | null) => void;
  /** Where a thing would go now. */
  whereOf: (thing: HandThing) => HandWhere;
  /** Put in: where it went, or why it could not. */
  put: (thing: HandThing) => Promise<HandPut>;
  takeOut: (use: FilmUse) => Promise<string | null>;
  /** The film at a moment. */
  show: (ms: number) => void;
  /** Play it from where it stands, or stop it. */
  toggle: () => void;
  /** A picture's address of the film at a moment, about that wide. */
  frame: (ms: number, width: number) => string | null;
  /** Take the film's last step back, whoever made it. */
  undo: () => void;
  /** What that step is known by (null: there is none): whether it is still the one that was made from here. */
  last: () => unknown;
}
/** Where it went, or why it could not: a HandNo, or what the project said. */
export type HandPut = { where: HandWhere } | { error: string };
