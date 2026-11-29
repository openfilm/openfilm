/**
 * The cover as the platforms show it (the design's "Platform preview"): a phone with the platform's own feed around a
 * place the cover is laid in (the design's own canvas, moved and scaled there: nothing is drawn again), the buttons and
 * words the platform puts over it, and where they cover it (dashed). A wide cover also at the size a computer's side
 * list shows it. Only looked at: nothing here is in the cover.
 */
import React from 'react';
import { Bookmark, Heart, House, MessageCircle, Play, Plus, Search, Share2, UserRound } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { type CoverShape } from '@openfilm/film/page';
import { coverClock, CoverSafeArea } from './CoverChrome';

export type CoverPlatformId = 'youtube' | 'bilibili' | 'douyin' | 'tiktok' | 'xhs' | 'douyinProfile' | 'generic';
/** The platforms each shape is shown by, the first the one shown first. */
export const PLATFORMS: Record<CoverShape['id'], readonly CoverPlatformId[]> = {
  landscape: ['youtube', 'bilibili'],
  vertical: ['douyin', 'tiktok'],
  portrait: ['xhs', 'douyinProfile'],
  square: ['generic'],
};

/** A phone as drawn at its own size, before it is scaled to the room. */
const PHONE = { w: 300, h: 640 };
/** A computer's side list of next videos (YouTube's), at its real size. */
const SIDE_THUMB = { w: 168, h: 94 };

const Bar = ({ w, h = 7, className = '' }: { w: number | string; h?: number; className?: string }) => (
  <span aria-hidden className={`block shrink-0 rounded-full bg-white/12 ${className}`} style={{ width: w, height: h }} />
);
const Gray = ({ className = '', style }: { className?: string; style?: React.CSSProperties }) => <span aria-hidden className={`block rounded-[6px] bg-white/[.07] ${className}`} style={style} />;

/**
 * The platforms' preview, in the design's middle. `slotRef` is the place the cover is laid in (the caller lays its
 * canvas over it); `thumb` the cover drawn small, for the places at their real size.
 */
export function CoverPlatform({ shape, stage, platform, onPlatform, title, seconds, thumb, slotRef }: {
  shape: CoverShape;
  stage: { w: number; h: number };
  platform: CoverPlatformId;
  onPlatform: (id: CoverPlatformId) => void;
  title: string;
  /** the film's length, for the time a feed says on it */
  seconds: number;
  thumb: string | null;
  slotRef: (el: HTMLElement | null) => void;
}) {
  const t = useT();
  const room = React.useRef<HTMLDivElement>(null);
  const [k, setK] = React.useState(1);
  const side = platform === 'youtube';
  React.useEffect(() => {
    const el = room.current;
    if (!el) return undefined;
    const fit = () => setK(Math.min(1.15, Math.max(0.5, Math.min((el.clientHeight - 8) / PHONE.h, (el.clientWidth - (side ? 260 : 0)) / PHONE.w))));
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [side]);
  const ratio = `${stage.w} / ${stage.h}`;
  const slot = (className = '') => <span ref={slotRef} data-cover-platform-slot="" className={`relative block w-full bg-black ${className}`} style={{ aspectRatio: ratio }} />;
  return (
    <div data-cover-platform-view={platform} className="absolute inset-0 flex flex-col">
      <div className="flex h-11 shrink-0 items-center gap-3 px-6">
        <div role="tablist" aria-label={t('plugin.cut.covers.platform')} className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-field)] p-0.5">
          {PLATFORMS[shape.id].map((id) => (
            <button key={id} type="button" role="tab" aria-selected={platform === id} data-cover-platform-tab={id} onClick={() => onPlatform(id)}
              className={`h-7 rounded-md px-3 text-[12px] transition ${platform === id ? 'bg-[var(--bg-pressed)] font-semibold text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
              {t(`plugin.cut.covers.pf_${id}`)}
            </button>
          ))}
        </div>
        <span className="text-[11.5px] tabular-nums text-[var(--text-faint)]">{shape.ratio} {t(`plugin.cut.covers.shape_${shape.id}`)}</span>
      </div>
      <div ref={room} className="flex min-h-0 flex-1 items-center justify-center gap-10 px-6 pb-4">
        <div className="shrink-0" style={{ width: PHONE.w * k, height: PHONE.h * k }}>
          <div className="relative origin-top-left overflow-hidden rounded-[34px] bg-[#0f0f0f] text-white shadow-[0_0_0_7px_#1c1c1e,0_0_0_8px_rgba(255,255,255,.12),0_24px_60px_rgba(0,0,0,.5)]"
            style={{ width: PHONE.w, height: PHONE.h, transform: `scale(${k})` }}>
            <Status dark={platform !== 'xhs' && platform !== 'douyinProfile' && platform !== 'generic'} light={platform === 'xhs' || platform === 'douyinProfile' || platform === 'generic'} />
            {platform === 'youtube' ? <YouTube slot={slot} title={title} />
              : platform === 'bilibili' ? <Bilibili slot={slot} title={title} />
              : platform === 'douyin' || platform === 'tiktok' ? <ShortVideo slot={slot} title={title} />
              : platform === 'xhs' ? <Xiaohongshu slot={slot} title={title} />
              : platform === 'douyinProfile' ? <Profile slot={slot} />
              : <Grid slot={slot} />}
          </div>
        </div>
        {side ? (
          <div className="flex w-[232px] shrink-0 flex-col gap-3" data-cover-platform-side="">
            <span className="text-[11px] text-[var(--text-faint)]">{t('plugin.cut.covers.platformSide').replace('{w}', String(SIDE_THUMB.w)).replace('{h}', String(SIDE_THUMB.h))}</span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex gap-2">
                <span className="relative block shrink-0 overflow-hidden rounded-[8px] bg-white/[.07]" style={{ width: SIDE_THUMB.w, height: SIDE_THUMB.h }}>
                  {i === 1 && thumb ? <img src={thumb} alt="" draggable={false} className="h-full w-full object-cover" /> : null}
                  {i === 1 ? <span className="absolute bottom-1 right-1 rounded-[4px] bg-black/80 px-1 text-[10.5px] font-medium tabular-nums leading-[16px] text-white">{coverClock(seconds)}</span> : null}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
                  {i === 1 ? <span className="line-clamp-2 text-[12px] font-medium leading-[16px] text-[var(--text)]">{title}</span> : <><Bar w="92%" /><Bar w="60%" /></>}
                  <Bar w="46%" h={6} />
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** What a platform puts over the cover where it is laid (the caller draws it over its canvas there), and where it covers it. */
export function CoverPlatformOverlay({ platform, stage, seconds, title }: { platform: CoverPlatformId; stage: { w: number; h: number }; seconds: number; title: string }) {
  const time = coverClock(seconds);
  if (platform === 'youtube') {
    return (
      <>
        <CoverSafeArea stage={stage} labels={false} />
        <span className="absolute bottom-[4%] right-[2.4%] z-[6] rounded-[4px] bg-black/80 px-1 text-[11px] font-medium tabular-nums leading-[17px] text-white">{time}</span>
      </>
    );
  }
  if (platform === 'bilibili') {
    return (
      <span className="absolute inset-x-0 bottom-0 z-[6] flex h-[26%] items-end justify-between bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 text-[9.5px] tabular-nums text-white">
        <span className="flex items-center gap-0.5"><Play size={8} fill="currentColor" />1.2万</span><span>{time}</span>
      </span>
    );
  }
  if (platform === 'douyin' || platform === 'tiktok') {
    return (
      <>
        <CoverSafeArea stage={stage} labels={false} />
        <span className="absolute inset-x-0 top-[2.2%] z-[6] flex items-center justify-center gap-4"><Bar w={34} h={8} className="bg-white/45" /><Bar w={34} h={8} className="bg-white" /></span>
        <span className="absolute bottom-[21%] right-[2.5%] z-[6] flex flex-col items-center gap-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,.6)]">
          <span className="relative h-9 w-9 rounded-full border-2 border-white bg-white/25"><span className="absolute -bottom-2 left-1/2 flex h-4 w-4 -translate-x-1/2 items-center justify-center rounded-full bg-[#fe2c55]"><Plus size={10} strokeWidth={3} /></span></span>
          <Heart size={26} fill="currentColor" /><MessageCircle size={25} fill="currentColor" /><Bookmark size={24} fill="currentColor" /><Share2 size={24} />
        </span>
        <span className="absolute bottom-[3.5%] left-[3.5%] right-[22%] z-[6] flex flex-col gap-1.5 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,.6)]">
          <Bar w={70} h={9} className="bg-white/80" />
          <span className="line-clamp-2 text-[12.5px] leading-[17px]">{title}</span>
        </span>
      </>
    );
  }
  if (platform === 'douyinProfile') {
    return <span className="absolute bottom-1 left-1.5 z-[6] flex items-center gap-0.5 text-[10px] font-medium tabular-nums text-white drop-shadow-[0_1px_2px_rgba(0,0,0,.7)]"><Play size={9} />1.2w</span>;
  }
  return null;
}

/** The phone's top line: the time, and the signal and the battery. */
function Status({ dark, light }: { dark: boolean; light: boolean }) {
  return (
    <div className={`relative z-[1] flex h-[26px] items-center justify-between px-6 pt-1 text-[11px] font-semibold ${light ? 'bg-white text-black' : dark ? 'text-white' : ''}`}>
      <span>9:41</span>
      <span className="flex items-center gap-1"><span className="h-[8px] w-[14px] rounded-[2px] bg-current opacity-80" /><span className="h-[9px] w-[18px] rounded-[3px] border border-current p-[1px]"><span className="block h-full w-3/4 rounded-[1px] bg-current" /></span></span>
    </div>
  );
}

type Slot = (className?: string) => React.ReactNode;

function YouTube({ slot, title }: { slot: Slot; title: string }) {
  return (
    <div className="flex flex-col">
      <div className="flex h-11 items-center gap-1.5 px-3">
        <span className="flex h-[18px] w-[26px] items-center justify-center rounded-[5px] bg-[#ff0033]"><Play size={10} fill="white" stroke="white" /></span>
        <span className="text-[15px] font-bold tracking-tight">YouTube</span>
        <span className="ml-auto flex items-center gap-4 text-white/85"><Search size={17} /><UserRound size={17} /></span>
      </div>
      <div className="flex h-9 items-center gap-2 px-3"><Bar w={42} h={24} className="rounded-[7px] bg-white" /><Bar w={56} h={24} className="rounded-[7px]" /><Bar w={48} h={24} className="rounded-[7px]" /><Bar w={60} h={24} className="rounded-[7px]" /></div>
      {slot()}
      <div className="flex gap-2.5 px-3 pb-4 pt-2.5">
        <span className="h-8 w-8 shrink-0 rounded-full bg-white/15" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="line-clamp-2 text-[13px] font-medium leading-[17px]">{title}</span>
          <Bar w="58%" h={6} />
        </span>
      </div>
      <Gray className="mx-0 rounded-none" style={{ aspectRatio: '16 / 9' }} />
    </div>
  );
}

function Bilibili({ slot, title }: { slot: Slot; title: string }) {
  return (
    <div className="flex flex-col">
      <div className="flex h-11 items-center gap-2 px-3">
        <span className="h-7 w-7 shrink-0 rounded-full bg-white/15" />
        <span className="flex h-8 flex-1 items-center gap-1.5 rounded-full bg-white/10 px-3 text-white/45"><Search size={13} /><Bar w={70} h={6} /></span>
      </div>
      <div className="flex h-8 items-center gap-3 px-3"><Bar w={26} /><span className="flex flex-col items-center gap-1"><Bar w={26} className="bg-[#fb7299]" /><span className="h-[2px] w-4 rounded bg-[#fb7299]" /></span><Bar w={26} /><Bar w={26} /><Bar w={26} /></div>
      <div className="grid grid-cols-2 gap-2 px-2 pt-1">
        <div className="flex flex-col overflow-hidden rounded-[6px] bg-white/[.06]">
          {slot()}
          <span className="line-clamp-2 px-1.5 pt-1.5 text-[11px] leading-[14px]">{title}</span>
          <span className="px-1.5 pb-2 pt-1.5"><Bar w="55%" h={5} /></span>
        </div>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col overflow-hidden rounded-[6px] bg-white/[.06]">
            <Gray className="rounded-none" style={{ aspectRatio: '16 / 9' }} />
            <span className="flex flex-col gap-1 px-1.5 pb-2 pt-1.5"><Bar w="90%" h={6} /><Bar w="50%" h={5} /></span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ShortVideo({ slot }: { slot: Slot; title: string }) {
  return (
    <div className="absolute inset-0 flex flex-col">
      {/* full screen under the status line, the app's tabs under it */}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <span className="absolute inset-x-0 top-0">{slot()}</span>
      </div>
      <div className="flex h-[50px] shrink-0 items-center justify-around bg-black px-3 text-white/80">
        <House size={18} /><Bar w={22} h={7} /><span className="flex h-6 w-9 items-center justify-center rounded-[7px] bg-white text-black"><Plus size={14} strokeWidth={3} /></span><Bar w={22} h={7} /><UserRound size={18} />
      </div>
    </div>
  );
}

function Xiaohongshu({ slot, title }: { slot: Slot; title: string }) {
  return (
    <div className="flex h-full flex-col bg-[#f5f5f5] text-[#222]">
      <div className="flex h-11 items-center justify-center gap-5 bg-white px-3"><Bar w={26} className="bg-black/15" /><span className="flex flex-col items-center gap-1"><Bar w={28} className="bg-black/70" /><span className="h-[2px] w-4 rounded bg-[#ff2442]" /></span><Bar w={26} className="bg-black/15" /></div>
      <div className="grid grid-cols-2 gap-1.5 p-1.5">
        <div className="flex flex-col gap-1.5">
          <div className="overflow-hidden rounded-[6px] bg-white">
            {slot()}
            <span className="line-clamp-2 px-2 pt-1.5 text-[11.5px] font-medium leading-[15px]">{title}</span>
            <span className="flex items-center gap-1 px-2 pb-2 pt-1.5"><span className="h-3.5 w-3.5 rounded-full bg-black/15" /><Bar w={34} h={5} className="bg-black/12" /><span className="ml-auto flex items-center gap-0.5 text-[9.5px] text-black/45"><Heart size={9} />328</span></span>
          </div>
          <Gray className="bg-black/[.06]" style={{ height: 150 }} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Gray className="bg-black/[.06]" style={{ height: 120 }} />
          <Gray className="bg-black/[.06]" style={{ height: 190 }} />
        </div>
      </div>
    </div>
  );
}

function Profile({ slot }: { slot: Slot }) {
  return (
    <div className="flex h-full flex-col bg-white text-[#222]">
      <div className="flex flex-col items-start gap-2 px-4 pb-3 pt-4">
        <span className="h-14 w-14 rounded-full bg-black/12" />
        <Bar w={90} h={9} className="bg-black/70" />
        <span className="flex gap-4"><Bar w={40} h={6} className="bg-black/20" /><Bar w={40} h={6} className="bg-black/20" /><Bar w={40} h={6} className="bg-black/20" /></span>
        <span className="flex w-full gap-2 pt-1"><Bar w="50%" h={26} className="rounded-[5px] bg-[#fe2c55]" /><Bar w="50%" h={26} className="rounded-[5px] bg-black/8" /></span>
      </div>
      <div className="flex h-9 items-center justify-around border-b border-black/5"><span className="flex flex-col items-center gap-1"><Bar w={28} className="bg-black/70" /><span className="h-[2px] w-5 rounded bg-black/70" /></span><Bar w={28} className="bg-black/20" /><Bar w={28} className="bg-black/20" /></div>
      <div className="grid grid-cols-3 gap-[2px]">
        <span className="relative">{slot()}</span>
        {Array.from({ length: 5 }, (_, i) => <Gray key={i} className="rounded-none bg-black/[.07]" style={{ aspectRatio: '3 / 4' }} />)}
      </div>
    </div>
  );
}

function Grid({ slot }: { slot: Slot }) {
  return (
    <div className="flex h-full flex-col bg-white text-[#222]">
      <div className="flex h-11 items-center gap-2 px-4"><Bar w={90} h={9} className="bg-black/70" /></div>
      <div className="grid grid-cols-3 gap-[2px]">
        <span className="relative">{slot()}</span>
        {Array.from({ length: 8 }, (_, i) => <Gray key={i} className="rounded-none bg-black/[.07]" style={{ aspectRatio: '1 / 1' }} />)}
      </div>
    </div>
  );
}
