/**
 * A film's player heard at the loudness the film is delivered at (lib/delivery-loudness), wherever it is played: the
 * edit's viewer and Screening alike. As mixed (each sound as loud as its file at its clip's volume, as the library plays
 * it) until the person picks a target at export; then the mix measured as it is (again once its sounds, or a file of
 * theirs, change; a moment after the last change), turned by the difference. As mixed, nothing is measured.
 */
import React from 'react';
import { filmApi } from '../index.ts';
import type { FilmInfo } from '../player/Preview.tsx';
import type { Player } from '../player/player.ts';
import { deliveryGainDb, deliveryLoudness, onDeliveryLoudness } from './delivery-loudness.ts';

/** How long after the last change of its sounds the mix is measured, ms. */
const SETTLE_MS = 800;

/** `info`: the film as its picture tells it, null while it does not; `versionOf`: which version of a sound's file is on disk. */
export function useDeliveryLoudness(player: { readonly current: Player | null }, projectId: string, info: Pick<FilmInfo, 'sounds' | 'duration'> | null,
  versionOf: (src: string) => number | undefined): void {
  const [target, setTarget] = React.useState(deliveryLoudness);
  React.useEffect(() => onDeliveryLoudness(setTarget), []);
  const mix = React.useMemo(() => (info?.sounds.length
    ? JSON.stringify([info.duration, info.sounds.map((s) => [s.src, s.stream, s.at, s.from, s.to, s.volume, s.speed, s.curve, s.reverse, s.fade, s.levels, s.chain, s.preservesPitch, versionOf(s.src)])])
    : ''), [info, versionOf]);
  const [measured, setMeasured] = React.useState<number | null>(null);
  const wanted = target != null;
  React.useEffect(() => {
    if (!mix || !info || !wanted) return undefined;
    let live = true;
    const { sounds, duration } = info;
    const wait = window.setTimeout(() => {
      void filmApi.mixLoudness(projectId, sounds, duration).then((r) => { if (live) setMeasured(r.lufs); }, () => {});
    }, SETTLE_MS);
    return () => { live = false; window.clearTimeout(wait); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, mix, wanted]);
  /* while a change is measured, the last measure stands: the sound does not jump to as-mixed and back */
  React.useEffect(() => { player.current?.setDelivery(deliveryGainDb(target, mix ? measured : null)); }, [player, target, measured, mix]);
}
