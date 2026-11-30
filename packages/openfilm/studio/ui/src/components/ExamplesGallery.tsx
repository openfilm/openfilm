/** Who published an example, as the Community's lists say it (`Publisher`); a film's own page is library/FilmPage. */
import { makerName } from '@/lib/library';

/** Who published an example. */
export function Publisher({ owner, className = '' }: { owner?: string; className?: string }) {
  if (!owner) return null;
  return (
    <div data-example-publisher="" className={`flex min-w-0 items-center gap-1 ${className}`}>
      <span className="truncate">{makerName(owner)}</span>
    </div>
  );
}
