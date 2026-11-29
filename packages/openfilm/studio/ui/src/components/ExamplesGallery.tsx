/** Who published an example, as the Community's lists say it (`Publisher`); a film's own page is library/FilmPage. */
import { BadgeCheck } from 'lucide-react';
import { byOpenFilm, makerName } from '@/lib/library';

/** Who published an example: OpenFilm with its tick, else the publisher's GitHub name. */
export function Publisher({ owner, className = '' }: { owner?: string; className?: string }) {
  if (!owner) return null;
  return (
    <div data-example-publisher="" className={`flex min-w-0 items-center gap-1 ${className}`}>
      <span className="truncate">{makerName(owner)}</span>
      {byOpenFilm(owner) ? <BadgeCheck size={12} strokeWidth={2} aria-label="OpenFilm" className="shrink-0" /> : null}
    </div>
  );
}
