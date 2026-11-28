/**
 * The app's chat (openfilm/studio `chat`), told of the film's things as the film library makes them references
 * (openfilm/film `filmReference`): what the edit points at is said as a `FilmRef` here, its boxes in the stage's pixels
 * (`stage`, the film's now). Each is undefined where the app has no chat (a browser).
 */
import { chat } from 'openfilm/studio';
import { filmReference, filmSelection, type FilmRef } from '@openfilm/film/page';

type Stage = () => { w: number; h: number } | null;

export function filmChat(stage: Stage) {
  return {
    get refer() {
      const refer = chat.refer;
      return refer && ((ref: FilmRef) => refer(filmReference(ref, stage())));
    },
    get hover() {
      const hover = chat.hover;
      return hover && ((ref: FilmRef | null) => hover(ref ? filmReference(ref, stage()) : null));
    },
    get select() {
      const select = chat.select;
      return select && ((projectId: string, selection: Omit<Parameters<typeof filmSelection>[1], 'stage'>) => select(filmSelection(projectId, { ...selection, stage: stage() })));
    },
  };
}
