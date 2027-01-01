import { Box } from 'lucide-react';
import { modelBrand } from '@/lib/models';
import { ProviderMark } from '../settings/ProviderMark';
import bytedance from '@/assets/makers/bytedance.svg';
import heygen from '@/assets/makers/heygen.svg';
import kling from '@/assets/makers/klingai.svg';
import luma from '@/assets/makers/luma-labs.svg';
import stability from '@/assets/makers/stability-ai.svg';
import flux from '@/assets/models/flux.svg';
import gemini from '@/assets/models/gemini.svg';
import hailuo from '@/assets/models/hailuo.svg';
import muse from '@/assets/models/muse.svg';
import nanobanana from '@/assets/models/nanobanana.svg';
import sync from '@/assets/models/sync.svg';
import wan from '@/assets/models/wan.svg';

// Monochrome marks from Lobe Icons (MIT), Wan's from wan.video. Use the same ink as the service marks.
const logos: Readonly<Record<string, string>> = { bytedance, heygen, kling, luma, stability, flux, gemini, hailuo, muse, nanobanana, sync, wan };

export function ModelMark({ modelKey, size }: { modelKey: string; size: number }) {
  const brand = modelBrand(modelKey);
  if (!brand) return <Box size={size} className="shrink-0" aria-hidden />;
  const logo = logos[brand];
  if (!logo) return <ProviderMark id={brand} size={size} />;
  const mask = `url("${logo}") center / contain no-repeat`;
  return <span aria-hidden data-model-brand={brand} className="inline-block shrink-0 text-[var(--text)]"
    style={{ width: size, height: size, backgroundColor: 'currentColor', mask, WebkitMask: mask }} />;
}
