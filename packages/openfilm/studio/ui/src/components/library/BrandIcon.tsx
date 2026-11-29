/**
 * A company's app icon in the Community, as an app's icon is drawn (components/AppIcon): its mark (lib/provider-marks)
 * on its brand's colour, in the rounded square every icon shares, with a hairline round it. A service provider's row and
 * a model's (its maker's: "OpenAI/Whisper Small") show one, so every kind of plugin is listed with an icon of the same
 * shape (Figma's plugin rows). One with no mark drawn here: its logo (lib/maker-logos) on a white tile, as OpenAI's
 * and Google's are; only a company OpenFilm has neither for is its initial, on a quiet grey.
 */
import type { CSSProperties } from 'react';
import { logoOf } from '@/lib/maker-logos';
import { MARKS } from '@/lib/provider-marks';

/** Each company's colours, from its own brand: the tile, and the mark on it. */
const BRAND: Record<string, { bg: string; fg: string }> = {
  openai: { bg: '#ffffff', fg: '#0d0d0d' },
  google: { bg: '#ffffff', fg: '#4285f4' },
  elevenlabs: { bg: '#0d0d0d', fg: '#ffffff' },
  dashscope: { bg: '#ff6a00', fg: '#ffffff' },
  brave: { bg: '#fb542b', fg: '#ffffff' },
  cartesia: { bg: '#111111', fg: '#ffffff' },
  fal: { bg: '#111111', fg: '#ffffff' },
  groq: { bg: '#f55036', fg: '#ffffff' },
  inworld: { bg: '#111111', fg: '#ffffff' },
  keenable: { bg: '#ffffff', fg: '#111111' },
  azure: { bg: '#0078d4', fg: '#ffffff' },
  openrouter: { bg: '#6467f2', fg: '#ffffff' },
  pexels: { bg: '#05a081', fg: '#ffffff' },
  pixabay: { bg: '#00ab6c', fg: '#ffffff' },
  tavily: { bg: '#ffffff', fg: '#111111' },
  mimo: { bg: '#ff6900', fg: '#ffffff' },
  volcengine: { bg: '#1664ff', fg: '#ffffff' },
  doubao: { bg: '#1664ff', fg: '#ffffff' },
  deepseek: { bg: '#4d6bfe', fg: '#ffffff' },
  qwen: { bg: '#615ced', fg: '#ffffff' },
  kimi: { bg: '#111111', fg: '#ffffff' },
  minimax: { bg: '#e73562', fg: '#ffffff' },
  meta: { bg: '#0866ff', fg: '#ffffff' },
  claude: { bg: '#d97757', fg: '#ffffff' },
  local: { bg: '#2c2c30', fg: '#ffffff' },
};

/** A model's maker, as its catalog names it, to the company whose mark it is. */
const MAKER_MARK: Record<string, string> = {
  openai: 'openai', google: 'google', 'google deepmind': 'google', meta: 'meta', alibaba: 'dashscope', qwen: 'qwen',
  bytedance: 'volcengine', deepseek: 'deepseek', 'moonshot ai': 'kimi', minimax: 'minimax', anthropic: 'claude',
  elevenlabs: 'elevenlabs', xiaomi: 'mimo',
};
export const makerMarkOf = (maker: string): string => MAKER_MARK[maker.trim().toLowerCase()] ?? maker.trim().toLowerCase();

/** The rounded square every icon is drawn in (as components/AppIcon's). */
const shape = (size: number): CSSProperties => ({ borderRadius: Math.round(size * 0.3), cornerShape: 'squircle' } as CSSProperties);

export function BrandIcon({ id, name, size = 48, round = false, logo }: {
  /** the company's mark (a provider's id, or makerMarkOf a model's maker) */
  id: string;
  /** its name: its logo's (lib/maker-logos) when it has no mark, else the initial shown */
  name: string;
  size?: number;
  /** a person's picture is round: the small one in a row's line (a model's maker) */
  round?: boolean;
  /** the logo to draw when it has no mark, when its name is not the company's (a model's row: its maker's) */
  logo?: { src: string; fill: boolean } | null;
}) {
  const mark = MARKS[id];
  const picture = mark ? null : logo ?? logoOf(name);
  const brand = picture ? { bg: '#ffffff', fg: '#111111' } : BRAND[id] ?? { bg: 'linear-gradient(180deg, #4a4a50 0%, #2c2c31 100%)', fg: '#ffffff' };
  const form = round ? { borderRadius: '50%' } : shape(size);
  const ink = Math.round(size * (round ? 0.62 : 0.54));
  /* a logo sits a little larger than a mark (its own edges are part of it); a photo's square fills the tile */
  const drawn = Math.round(size * (round ? 0.66 : 0.7));
  return (
    <span aria-hidden data-brand-icon={id} className="relative inline-flex shrink-0 items-center justify-center overflow-hidden"
      style={{ width: size, height: size, background: brand.bg, color: brand.fg, ...form }}>
      {mark ? (
        <svg width={ink} height={ink} viewBox={mark.viewBox} fill="currentColor" fillRule="evenodd" className="block">
          {mark.parts ? mark.parts.map((part) => <path key={part.d} d={part.d} fillOpacity={part.opacity} />) : <path d={mark.d} />}
        </svg>
      ) : picture ? (
        <img src={picture.src} alt="" draggable={false} className="block select-none"
          style={picture.fill ? { width: '100%', height: '100%', objectFit: 'cover' } : { width: drawn, height: drawn, objectFit: 'contain' }} />
      ) : (
        <span style={{ fontSize: Math.round(size * 0.46), fontWeight: 700, lineHeight: 1 }}>{(name.trim()[0] ?? '?').toUpperCase()}</span>
      )}
      {/* a hairline round it, so a white or black tile keeps its edge on either page */}
      <span className="pointer-events-none absolute inset-0" style={{ ...form, boxShadow: 'inset 0 0 0 0.5px rgb(127 127 127 / 0.35)' }} />
    </span>
  );
}
