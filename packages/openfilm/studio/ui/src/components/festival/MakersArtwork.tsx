import s from './MakersArtwork.module.css';

export function MakersArtwork({ src, compact = false }: { src: string; compact?: boolean }) {
  return <span className={s.surface} data-compact={compact || undefined} aria-hidden="true">
    <img src={src} loading={compact ? 'lazy' : 'eager'} alt="" draggable={false} />
  </span>;
}
