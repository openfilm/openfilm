/**
 * The time of year Chat's home is dressed for (components/chat-home): its scene, the words over it and the shelf of
 * what people make then (lib/scene-cards). By this computer's own day. season.test.ts runs it.
 */
export type Season = 'christmas' | 'new-year';

/** `day`'s season: Christmas from the first of December, the New Year from the day after it until Epiphany. */
export function seasonOf(day: Date): Season | null {
  const at = (day.getMonth() + 1) * 100 + day.getDate();
  if (at >= 1201 && at <= 1226) return 'christmas';
  return at >= 1227 || at <= 106 ? 'new-year' : null;
}
