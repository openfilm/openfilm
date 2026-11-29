/**
 * The loudness a film is delivered at: the export's choice (LUFS, true peaks under -1 dBTP; null: as mixed), as mixed
 * until the person picks a target. The preview turns the film's sound by the same amount and catches its peaks the
 * same way (plugins/film/src/player/player `setDelivery`), so what is heard while editing is what the export gives.
 *
 * As mixed, each sound is as loud as its file at its clip's volume: on the timeline as in the library, as CapCut,
 * Premiere and Resolve play and export a timeline. A target is the person's own pick: with -14 by default (before
 * 0.5.0), a voice recorded quietly was heard some 20 dB louder on the timeline than in the library, its room noise
 * with it.
 *
 * Kept with the export's settings (components/export/ExportCenter, `openfilm.exportCenter.v1`); a change is told to
 * this window at once, and to Studio's other windows through the storage event.
 */
export const DELIVERY_LOUDNESS: number | null = null;
const STORE_KEY = 'openfilm.exportCenter.v1';
const EVENT = 'openfilm:delivery-loudness';

/** The export's video settings as kept, for its loudness (none kept: the default). */
export function deliveryLoudness(): number | null {
  try {
    const video = (JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { video?: { loudness?: unknown; loudnessChosen?: unknown } } | null)?.video;
    return keptLoudness(video?.loudness, video?.loudnessChosen === true);
  } catch { return DELIVERY_LOUDNESS; }
}

/**
 * A kept loudness as it is meant: a target the person picked. Anything else is as mixed: none kept, or a number kept
 * without being picked (the -14 every export kept as its default before 0.5.0).
 */
export function keptLoudness(loudness: unknown, chosen: boolean): number | null {
  return chosen && typeof loudness === 'number' && Number.isFinite(loudness) ? loudness : DELIVERY_LOUDNESS;
}

/** Tell the preview the delivery loudness changed (the export's settings were saved). */
export function announceDeliveryLoudness() {
  window.dispatchEvent(new Event(EVENT));
}

/** Hear of the delivery loudness changing, here or in another window. */
export function onDeliveryLoudness(fn: (lufs: number | null) => void): () => void {
  const told = () => fn(deliveryLoudness());
  const stored = (e: StorageEvent) => { if (e.key === STORE_KEY) told(); };
  window.addEventListener(EVENT, told);
  window.addEventListener('storage', stored);
  return () => { window.removeEventListener(EVENT, told); window.removeEventListener('storage', stored); };
}

/**
 * How far the preview turns the mix (dB) to be heard at the delivery loudness: none when it is delivered as mixed, or
 * the mix has not been measured (or is silent). Held within ±24 dB.
 */
export function deliveryGainDb(target: number | null, mixed: number | null | undefined): number {
  if (target == null || mixed == null || !Number.isFinite(mixed)) return 0;
  return Math.max(-24, Math.min(24, target - mixed));
}
