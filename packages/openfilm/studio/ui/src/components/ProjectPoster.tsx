import React from 'react';
import { Video } from 'lucide-react';
import { posterRetryDelay, posterTry } from '@/lib/projects-page';
import { BrandLogo } from './BrandLogo';

/** The Chat sidebar and Projects page share the solid mark. Other browsers use per-project gradients. */
export function ProjectPoster({ project, plain, paused }: { project: { id: string; poster?: string }; plain?: boolean; paused?: boolean }) {
  const [attempt, setAttempt] = React.useState<{ url: string; n: number; failed: boolean } | null>(null);
  const [loadedUrl, setLoadedUrl] = React.useState<string | null>(null);
  const tried = attempt && attempt.url === project.poster ? attempt : { url: project.poster ?? '', n: 0, failed: false };
  const again = tried.failed ? posterRetryDelay(tried.n) : null;
  React.useEffect(() => {
    if (paused || again == null) return undefined;
    const timer = setTimeout(() => setAttempt({ url: tried.url, n: tried.n + 1, failed: false }), again);
    return () => clearTimeout(timer);
  }, [paused, again, tried.url, tried.n]);

  const mark = plain ? (
    <span aria-hidden data-project-placeholder="" className="absolute inset-0 grid place-items-center bg-[var(--bg-titlebar)] text-[var(--text-faint)]">
      <BrandLogo size={14} />
    </span>
  ) : (
    <span aria-hidden className="absolute inset-0 flex items-center justify-center text-[var(--text-faint)]">
      <Video size={22} strokeWidth={1.5} />
    </span>
  );
  const face = plain ? mark : (
    <span aria-hidden className="absolute inset-0 opacity-80" style={{ background: gradientForId(project.id) }} />
  );
  if (!project.poster || (tried.failed && again == null)) return face;

  const src = posterTry(project.poster, tried.n);
  const ready = loadedUrl === src;
  return (
    <>
      {ready ? null : tried.n > 0 || tried.failed ? face : mark}
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false}
        onLoad={() => setLoadedUrl(src)}
        onError={() => setAttempt({ url: tried.url, n: tried.n, failed: true })}
        className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${ready ? 'opacity-100' : 'opacity-0'}`} />
    </>
  );
}

function gradientForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const next = (hue + 48 + (hash % 42)) % 360;
  return `linear-gradient(135deg, hsl(${hue} 58% 34%), hsl(${next} 62% 20%))`;
}
