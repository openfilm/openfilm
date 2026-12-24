/**
 * What is shown of a card, the same on it, in its dialog and wherever else it stands: a template's own cover, which
 * plays its preview; else the drawn sample of what will be made (sample/Sample).
 */
import * as React from 'react';
import { itemByCid, posterUrl, previewUrl, useLibraryIndex } from '@/lib/library';
import type { Scene } from '@/lib/scenes';
import { Sample, type SampleProps } from './sample/Sample';
import styles from './SceneCard.module.css';

/** A cover with the film of it over it while `playing`. */
export function Cover({ poster, film, playing, children }: { poster?: string | undefined; film: string | null; playing: boolean; children?: React.ReactNode }) {
  const [moves, setMoves] = React.useState(false);
  React.useEffect(() => { if (!playing) setMoves(false); }, [playing]);
  return (
    <span className={styles.cover}>
      {children ?? (poster ? <img src={poster} alt="" draggable={false} loading="lazy" decoding="async" /> : null)}
      {playing && film ? <video src={film} muted loop playsInline autoPlay data-moves={moves || undefined} onPlaying={() => setMoves(true)} /> : null}
    </span>
  );
}

export function Shown({ scene, ...sample }: Omit<SampleProps, 'shows'> & { scene: Scene }) {
  useLibraryIndex();
  if (!scene.template) return <Sample shows={scene.shows} {...sample} />;
  const item = itemByCid(`template/${scene.template}`);
  return item ? <Cover poster={posterUrl(item)} film={previewUrl(item)} playing={sample.playing ?? false} /> : null;
}
