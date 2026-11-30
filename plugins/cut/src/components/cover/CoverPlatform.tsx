/**
 * The cover as the platforms show it (the design's "Platform preview"), on a phone or in a computer's browser: each
 * platform's own page drawn around the cover as it is now drawn (the cover's picture, not the design's canvas, so it
 * sits wherever and however large the platform puts it, cropped as the platform crops it), with what the platform puts
 * over it (its buttons, the length, the counts). What else is on the page stands in for other people's videos: soft
 * colors and grey lines, nothing made up to read. Only looked at: nothing here is in the cover.
 */
import React from 'react';
import {
  Bell, Bookmark, CircleUserRound, Clapperboard, Compass, Ellipsis, Forward, Heart, House, ListVideo, Lock, Menu, MessageCircle, MessageSquare, Mic, Monitor,
  Music, Play, Plus, Search, Send, ShoppingBag, Signal, Smartphone, Star, Tv, UserPlus, UserRound, Users, Video, Wifi, BatteryFull, LayoutGrid,
} from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { type CoverShape } from '@openfilm/film/page';

export type CoverPlatformId = 'youtube' | 'bilibili' | 'douyin' | 'tiktok' | 'xhs' | 'douyinProfile' | 'generic';
/** Where the platform is looked at: its app on a phone, or its site in a computer's browser. */
export type CoverDevice = 'phone' | 'web';
/** The platforms each shape is shown by, the first the one shown first. */
export const PLATFORMS: Record<CoverShape['id'], readonly CoverPlatformId[]> = {
  landscape: ['youtube', 'bilibili'],
  vertical: ['douyin', 'tiktok'],
  portrait: ['xhs', 'douyinProfile'],
  square: ['generic'],
};

/** A phone (a 6.1-inch one, in its points) and a computer's browser window, as drawn before they are scaled to the room. */
const PHONE = { w: 375, h: 812 };
const WEB = { w: 1120, h: 740 };

/** What a platform's page is drawn with: the cover, the film's name and length, counts as the language writes them, words. */
type P = { cover: string | null; title: string; seconds: number; count: (n: number) => string; w: (key: string) => string };

const clock = (s: number) => {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s - m * 60)).padStart(2, '0')}`;
};

export function CoverPlatform({ shape, platform, onPlatform, device, onDevice, title, seconds, cover }: {
  shape: CoverShape;
  platform: CoverPlatformId;
  onPlatform: (id: CoverPlatformId) => void;
  device: CoverDevice;
  onDevice: (device: CoverDevice) => void;
  title: string;
  /** the film's length, as the platforms say it on the cover */
  seconds: number;
  /** the cover as it is drawn now (null: not yet) */
  cover: string | null;
}) {
  const t = useT();
  const language = useLanguage();
  const room = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const el = room.current;
    if (!el) return undefined;
    const fit = () => setBox((had) => (had.w === el.clientWidth && had.h === el.clientHeight ? had : { w: el.clientWidth, h: el.clientHeight }));
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  /* the cover drawn again after a change is shown once it has come; until then the one before */
  const shown = useLoaded(cover);
  const size = device === 'phone' ? PHONE : WEB;
  /* as large as the room allows, the phone's edge and shadow inside it */
  const k = box.w > 24 && box.h > 24 ? Math.min(1, (box.w - 24) / size.w, (box.h - 24) / size.h) : 0;
  const count = React.useMemo(() => {
    const f = new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 });
    return (n: number) => f.format(n);
  }, [language]);
  const p: P = { cover: shown, title: title || t('plugin.cut.covers.title'), seconds, count, w: (key) => t(`plugin.cut.covers.${key}`) };
  const View = VIEWS[platform][device];
  return (
    <div data-cover-platform-view={platform} data-cover-device={device}
      className="absolute inset-0 z-[20] flex flex-col bg-[color-mix(in_srgb,var(--bg-viewer,#191919)_88%,#000)]">
      <div className="flex h-14 shrink-0 items-center justify-center gap-3 px-6">
        <Segmented label={t('plugin.cut.covers.platform')} data="platform-tab" value={platform} onChange={onPlatform}
          items={PLATFORMS[shape.id].map((id) => ({ id, label: t(`plugin.cut.covers.pf_${id}`) }))} />
        <Segmented label={t('plugin.cut.covers.device')} data="device" value={device} onChange={onDevice}
          items={[{ id: 'phone', label: t('plugin.cut.covers.device_phone'), icon: <Smartphone size={14} /> }, { id: 'web', label: t('plugin.cut.covers.device_web'), icon: <Monitor size={14} /> }]} />
        {cover && shown !== cover ? <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--text-faint)] border-t-transparent" /> : null}
      </div>
      <div ref={room} className="relative mx-6 mb-6 min-h-0 flex-1">
        {k > 0 ? (
          <div className="absolute left-1/2 top-1/2" style={{ width: size.w * k, height: size.h * k, transform: 'translate(-50%, -50%)' }}>
            <div className="origin-top-left select-none" style={{ width: size.w, height: size.h, transform: `scale(${k})` }}>
              <View p={p} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The newest of the pictures given that has come (null until one has). */
function useLoaded(src: string | null): string | null {
  const [ready, setReady] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!src) return undefined;
    let live = true;
    const img = new Image();
    img.onload = () => { if (live) setReady(src); };
    img.onerror = () => { if (live) setReady((had) => had ?? src); };
    img.src = src;
    return () => { live = false; };
  }, [src]);
  return ready;
}

function Segmented<T extends string>({ label, data, items, value, onChange }: {
  label: string; data: string; items: readonly { id: T; label: string; icon?: React.ReactNode }[]; value: T; onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex items-center gap-0.5 rounded-[10px] bg-[var(--bg-field)] p-[3px]">
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={value === it.id} onClick={() => onChange(it.id)}
          {...({ [`data-cover-${data}`]: it.id } as Record<string, string>)}
          className={`flex h-[30px] items-center gap-1.5 rounded-[7px] px-3 text-[12.5px] transition ${value === it.id
            ? 'bg-[var(--bg-raised)] font-medium text-[var(--text)] shadow-[0_1px_2px_rgb(0_0_0/.22),0_0_0_0.5px_var(--border-strong)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
          {it.icon}{it.label}
        </button>
      ))}
    </div>
  );
}

/* ── what the pages are drawn with ── */

/** The cover, where the platform puts it, cropped to the place as the platform crops it. */
function Pic({ src, fill = false, className = '', style, children }: { src: string | null; fill?: boolean; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  return (
    <span data-cover-platform-cover="" className={`${fill ? 'absolute inset-0' : 'relative block shrink-0'} overflow-hidden bg-[#202020] ${className}`} style={style}>
      {src ? <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" /> : null}
      {children}
    </span>
  );
}

/* other people's videos: soft colors, each its own */
const TONES = [18, 200, 280, 140, 330, 40, 230, 100, 300, 170] as const;
function Other({ i, light = false, fill = false, className = '', style, children }: {
  i: number; light?: boolean; fill?: boolean; className?: string; style?: React.CSSProperties; children?: React.ReactNode;
}) {
  const h = TONES[i % TONES.length]!;
  const background = light
    ? `linear-gradient(150deg, hsl(${h} 42% 88%), hsl(${(h + 40) % 360} 38% 78%))`
    : `linear-gradient(150deg, hsl(${h} 30% 30%), hsl(${(h + 40) % 360} 34% 16%))`;
  return <span aria-hidden className={`${fill ? 'absolute inset-0' : 'relative block shrink-0'} overflow-hidden ${className}`} style={{ background, ...style }}>{children}</span>;
}

/** A line of someone else's words, grey. */
function Line({ w, h = 8, light = false, className = '' }: { w: number | string; h?: number; light?: boolean; className?: string }) {
  return <span aria-hidden className={`block shrink-0 rounded-full ${light ? 'bg-black/[.09]' : 'bg-white/[.14]'} ${className}`} style={{ width: w, height: h }} />;
}

const AVATARS = ['linear-gradient(135deg,#ffb35c,#ff5f6d)', 'linear-gradient(135deg,#7f8cff,#4b55c9)', 'linear-gradient(135deg,#5ee7c5,#2c9c86)', 'linear-gradient(135deg,#f78fb3,#b3587a)', 'linear-gradient(135deg,#b5b5b5,#6e6e6e)'];
function Avatar({ size, i = 0, className = '' }: { size: number; i?: number; className?: string }) {
  return <span aria-hidden className={`block shrink-0 rounded-full ${className}`} style={{ width: size, height: size, background: AVATARS[i % AVATARS.length] }} />;
}

/** The film's length, at a video's corner. */
function Length({ s, className = 'bottom-1.5 right-1.5 text-[12px]' }: { s: number; className?: string }) {
  return <span className={`absolute rounded-[4px] bg-black/80 px-1 font-medium leading-[18px] tabular-nums text-white ${className}`}>{clock(s)}</span>;
}

/** A phone: its screen's corners, the island and the line at its foot over what it shows. */
function Phone({ dark, children }: { dark: boolean; children: React.ReactNode }) {
  return (
    <div data-cover-phone="" className={`relative h-full w-full overflow-hidden rounded-[54px] ${dark ? 'bg-black text-white' : 'bg-white text-[#111]'}`}
      style={{ boxShadow: '0 0 0 10px #0b0b0c, 0 0 0 11px rgb(255 255 255 / .16), 0 30px 80px rgb(0 0 0 / .55)' }}>
      {children}
      <span aria-hidden className="absolute left-1/2 top-[11px] z-[40] h-[34px] w-[120px] -translate-x-1/2 rounded-full bg-black" />
      <span aria-hidden className={`absolute bottom-[8px] left-1/2 z-[40] h-[5px] w-[134px] -translate-x-1/2 rounded-full ${dark ? 'bg-white' : 'bg-black'}`} />
    </div>
  );
}

/** The phone's top line: the time, the signal and the battery, round the island. */
function Status({ dark }: { dark: boolean }) {
  return (
    <div className={`relative z-[30] flex h-[54px] shrink-0 items-center justify-between px-[30px] pt-[6px] text-[16px] font-semibold ${dark ? 'text-white' : 'text-black'}`}>
      <span className="w-[54px] text-center tabular-nums">9:41</span>
      <span className="flex items-center gap-[5px]"><Signal size={16} strokeWidth={2.8} /><Wifi size={16} strokeWidth={2.8} /><BatteryFull size={24} strokeWidth={1.7} /></span>
    </div>
  );
}

/** An app's row of places at the phone's foot. */
function TabBar({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <div className={`absolute inset-x-0 bottom-0 z-[20] flex h-[83px] items-start justify-around px-1 pt-[7px] ${className}`}>{children}</div>;
}
function Tab({ icon, label, on = false, dark, big = false }: { icon?: React.ReactNode; label?: string; on?: boolean; dark: boolean; big?: boolean }) {
  return (
    <span className={`flex w-[68px] flex-col items-center gap-[3px] ${big ? 'pt-[6px] text-[16px]' : 'text-[10.5px]'} ${on ? `font-semibold ${dark ? 'text-white' : 'text-black'}` : dark ? 'text-white/60' : 'text-black/50'}`}>
      {icon}{label ? <span className="leading-none">{label}</span> : null}
    </span>
  );
}

/** A computer's browser window round a site: its buttons and the site's address. */
function Browser({ url, dark, children }: { url: string; dark: boolean; children: React.ReactNode }) {
  return (
    <div data-cover-browser="" className="flex h-full w-full flex-col overflow-hidden rounded-[12px]"
      style={{ boxShadow: '0 0 0 1px rgb(255 255 255 / .12), 0 30px 80px rgb(0 0 0 / .55)' }}>
      <div className="flex h-[40px] shrink-0 items-center gap-3 bg-[#2b2c30] px-4">
        <span className="flex w-[52px] gap-[7px]" aria-hidden>
          <span className="h-3 w-3 rounded-full bg-[#ff5f57]" /><span className="h-3 w-3 rounded-full bg-[#febc2e]" /><span className="h-3 w-3 rounded-full bg-[#28c840]" />
        </span>
        <span className="mx-auto flex h-[26px] w-[520px] items-center justify-center gap-1.5 rounded-[8px] bg-[#1d1e21] text-[12.5px] text-white/70"><Lock size={11} />{url}</span>
        <span className="w-[52px]" />
      </div>
      <div className={`relative min-h-0 flex-1 overflow-hidden ${dark ? 'bg-[#0f0f0f] text-white' : 'bg-white text-[#18191c]'}`}>{children}</div>
    </div>
  );
}

/** A row of a site's places down its left: an icon and its name, the one shown lit. */
function SideNav({ items, light = false, wide = false, accent }: {
  items: readonly { icon: React.ReactNode; label: string; on?: boolean }[]; light?: boolean; wide?: boolean; accent?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      {items.map((it) => (
        <span key={it.label} className={`flex items-center ${wide ? 'h-11 gap-3 rounded-[12px] px-3 text-[15px]' : 'h-[74px] flex-col justify-center gap-1.5 rounded-[10px] text-[10px]'} ${it.on
          ? `font-semibold ${light ? 'bg-black/[.04]' : 'bg-white/[.08]'}` : light ? 'text-black/70' : 'text-white/80'}`} style={it.on && accent ? { color: accent } : undefined}>
          {it.icon}<span>{it.label}</span>
        </span>
      ))}
    </div>
  );
}

/* ── YouTube ── */

function YouTubeMark() {
  return (
    <span className="flex items-center gap-1">
      <span className="flex h-[20px] w-[28px] items-center justify-center rounded-[6px] bg-[#ff0033]"><Play size={11} fill="white" stroke="white" /></span>
      <span className="text-[19px] font-bold tracking-[-0.04em]">YouTube</span>
    </span>
  );
}

function YouTubePhone({ p }: { p: P }) {
  return (
    <Phone dark>
      <div className="absolute inset-0 flex flex-col bg-[#0f0f0f]">
        <Status dark />
        <div className="flex h-[48px] shrink-0 items-center px-3">
          <YouTubeMark />
          <span className="ml-auto flex items-center gap-5"><Bell size={22} /><Search size={22} /></span>
        </div>
        <div className="flex h-[48px] shrink-0 items-center gap-2 overflow-hidden px-3">
          <span className="flex h-8 shrink-0 items-center rounded-[8px] bg-white px-3 text-[14px] font-medium text-black">{p.w('pf_all')}</span>
          {[54, 66, 48, 70].map((x, i) => <span key={i} className="flex h-8 shrink-0 items-center rounded-[8px] bg-white/10 px-3"><Line w={x} h={9} /></span>)}
        </div>
        <Pic src={p.cover} style={{ aspectRatio: '16 / 9' }}><Length s={p.seconds} /></Pic>
        <div className="flex gap-3 px-3 pb-5 pt-3">
          <Avatar size={36} />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-[15px] font-medium leading-[20px]">{p.title}</p>
            <p className="mt-1 text-[12.5px] leading-[17px] text-white/60">{p.w('pf_channel')} · {p.w('pf_views').replace('{n}', p.count(12400))} · {p.w('pf_ago')}</p>
          </div>
          <Ellipsis size={18} className="mt-0.5 shrink-0 rotate-90 text-white/80" />
        </div>
        <Other i={1} style={{ aspectRatio: '16 / 9' }} />
        <div className="flex gap-3 px-3 pt-3"><Avatar size={36} i={2} /><div className="flex flex-col gap-2 pt-1"><Line w={230} h={11} /><Line w={150} h={9} /></div></div>
      </div>
      <TabBar className="border-t border-white/10 bg-[#0f0f0f]">
        <Tab dark on icon={<House size={24} fill="currentColor" />} label={p.w('pf_home')} />
        <Tab dark icon={<Clapperboard size={24} />} label="Shorts" />
        <Tab dark icon={<span className="flex h-[38px] w-[38px] items-center justify-center rounded-full border border-white/70"><Plus size={22} /></span>} />
        <Tab dark icon={<ListVideo size={24} />} label={p.w('pf_subs')} />
        <Tab dark icon={<CircleUserRound size={24} />} label={p.w('pf_you')} />
      </TabBar>
    </Phone>
  );
}

function YouTubeWeb({ p }: { p: P }) {
  return (
    <Browser url="youtube.com" dark>
      <div className="flex h-[56px] items-center gap-4 px-4">
        <Menu size={22} />
        <YouTubeMark />
        <div className="mx-auto flex h-10 w-[580px] items-center">
          <span className="flex h-full flex-1 items-center rounded-l-full border border-white/15 bg-[#121212] px-4 text-[15px] text-white/45">{p.w('pf_search')}</span>
          <span className="flex h-full w-16 items-center justify-center rounded-r-full border border-l-0 border-white/15 bg-white/[.08]"><Search size={19} /></span>
          <span className="ml-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/[.08]"><Mic size={18} /></span>
        </div>
        <span className="flex items-center gap-5"><Video size={22} /><Bell size={22} /><Avatar size={32} /></span>
      </div>
      <div className="flex">
        <div className="w-[72px] shrink-0 px-1 pt-1">
          <SideNav items={[{ icon: <House size={22} fill="currentColor" />, label: p.w('pf_home'), on: true }, { icon: <Clapperboard size={22} />, label: 'Shorts' }, { icon: <ListVideo size={22} />, label: p.w('pf_subs') }, { icon: <CircleUserRound size={22} />, label: p.w('pf_you') }]} />
        </div>
        <div className="min-w-0 flex-1 px-6">
          <div className="flex h-[56px] items-center gap-3">
            <span className="flex h-8 shrink-0 items-center rounded-[8px] bg-white px-3 text-[14px] font-medium text-black">{p.w('pf_all')}</span>
            {[60, 72, 52, 80, 64, 56].map((x, i) => <span key={i} className="flex h-8 shrink-0 items-center rounded-[8px] bg-white/10 px-3"><Line w={x} h={9} /></span>)}
          </div>
          <div className="grid grid-cols-3 gap-x-4 gap-y-10">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex min-w-0 flex-col gap-3">
                {i === 0
                  ? <Pic src={p.cover} className="rounded-[12px]" style={{ aspectRatio: '16 / 9' }}><Length s={p.seconds} /></Pic>
                  : <Other i={i} className="rounded-[12px]" style={{ aspectRatio: '16 / 9' }} />}
                <div className="flex gap-3">
                  <Avatar size={36} i={i} />
                  {i === 0 ? (
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-[16px] font-medium leading-[22px]">{p.title}</p>
                      <p className="mt-1 text-[14px] leading-[20px] text-white/60">{p.w('pf_channel')}</p>
                      <p className="text-[14px] leading-[20px] text-white/60">{p.w('pf_views').replace('{n}', p.count(12400))} · {p.w('pf_ago')}</p>
                    </div>
                  ) : <div className="flex flex-col gap-2.5 pt-1"><Line w={250} h={12} /><Line w={170} h={12} /><Line w={110} h={10} /></div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Browser>
  );
}

/* ── Bilibili ── */

const BILI = '#fb7299';
function BiliCounts({ p, s }: { p: P; s: number }) {
  return (
    <span className="absolute inset-x-0 bottom-0 flex h-[32px] items-end justify-between bg-gradient-to-t from-black/65 to-transparent px-2 pb-1 text-[11px] text-white">
      <span className="flex items-center gap-2.5">
        <span className="flex items-center gap-0.5"><Tv size={12} />{p.count(12400)}</span>
        <span className="flex items-center gap-0.5"><MessageSquare size={11} />{p.count(386)}</span>
      </span>
      <span className="tabular-nums">{clock(s)}</span>
    </span>
  );
}

function BilibiliPhone({ p }: { p: P }) {
  return (
    <Phone dark={false}>
      <div className="absolute inset-0 flex flex-col bg-[#f6f7f8] text-[#18191c]">
        <div className="shrink-0 bg-white">
          <Status dark={false} />
          <div className="flex h-[44px] items-center gap-3 px-3">
            <Avatar size={30} />
            <span className="flex h-[32px] flex-1 items-center gap-2 rounded-full bg-[#f1f2f3] px-3 text-[13px] text-[#9499a0]"><Search size={15} />{p.w('pf_search')}</span>
            <Bell size={22} className="text-[#61666d]" />
          </div>
          <div className="flex h-[40px] items-center gap-6 px-4 text-[15px] text-[#61666d]">
            <span>{p.w('pf_live')}</span>
            <span className="relative font-semibold" style={{ color: BILI }}>{p.w('pf_forYou')}<span className="absolute -bottom-[7px] left-1/2 h-[3px] w-4 -translate-x-1/2 rounded-full" style={{ background: BILI }} /></span>
            <span>{p.w('pf_hot')}</span>
            <Line w={30} h={9} light /><Line w={30} h={9} light />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 p-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="overflow-hidden rounded-[6px] bg-white">
              {i === 0 ? <Pic src={p.cover} style={{ aspectRatio: '16 / 9' }}><BiliCounts p={p} s={p.seconds} /></Pic> : <Other i={i} style={{ aspectRatio: '16 / 9' }} />}
              <div className="px-2 pb-2 pt-1.5">
                {i === 0
                  ? <p className="line-clamp-2 h-[34px] text-[12.5px] leading-[17px]">{p.title}</p>
                  : <div className="flex h-[34px] flex-col gap-1.5 pt-1"><Line w="92%" h={8} light /><Line w="60%" h={8} light /></div>}
                <div className="mt-1.5 flex items-center gap-1 text-[11px] text-[#9499a0]">
                  <span className="rounded-[2px] border border-[#9499a0]/70 px-[2px] text-[8.5px] leading-[11px]">UP</span>
                  {i === 0 ? <span className="truncate">{p.w('pf_channel')}</span> : <Line w={50} h={7} light />}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <TabBar className="border-t border-black/[.06] bg-white">
        <Tab dark={false} on icon={<House size={23} fill={BILI} stroke={BILI} />} label={p.w('pf_home')} />
        <Tab dark={false} icon={<Users size={23} />} label={p.w('pf_following')} />
        <Tab dark={false} icon={<span className="flex h-[30px] w-[44px] items-center justify-center rounded-[10px] text-white" style={{ background: BILI }}><Plus size={20} strokeWidth={2.6} /></span>} />
        <Tab dark={false} icon={<ShoppingBag size={23} />} label={p.w('pf_shop')} />
        <Tab dark={false} icon={<UserRound size={23} />} label={p.w('pf_me')} />
      </TabBar>
    </Phone>
  );
}

function BilibiliWeb({ p }: { p: P }) {
  return (
    <Browser url="bilibili.com" dark={false}>
      <div className="flex h-[64px] items-center gap-7 border-b border-black/[.06] px-8">
        <span className="text-[24px] font-black italic tracking-tight text-[#00aeec]">bilibili</span>
        <span className="flex items-center gap-5 text-[14px]">{p.w('pf_home')}<Line w={34} h={9} light /><Line w={34} h={9} light /><Line w={34} h={9} light /></span>
        <span className="mx-auto flex h-10 w-[440px] items-center justify-between rounded-[8px] border border-black/[.08] bg-[#f1f2f3] px-3 text-[14px] text-[#9499a0]">{p.w('pf_search')}<Search size={16} /></span>
        <span className="flex items-center gap-5 text-[#61666d]">
          <Avatar size={36} /><Bell size={20} />
          <span className="flex h-[34px] items-center gap-1 rounded-[8px] px-4 text-[14px] font-medium text-white" style={{ background: BILI }}><Plus size={15} />{p.w('pf_publish')}</span>
        </span>
      </div>
      <div className="grid grid-cols-4 gap-x-5 gap-y-6 px-16 pt-6">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="flex min-w-0 flex-col">
            {i === 0
              ? <Pic src={p.cover} className="rounded-[6px]" style={{ aspectRatio: '16 / 9' }}><BiliCounts p={p} s={p.seconds} /></Pic>
              : <Other i={i} className="rounded-[6px]" style={{ aspectRatio: '16 / 9' }} />}
            {i === 0 ? (
              <>
                <p className="mt-2 line-clamp-2 text-[15px] font-medium leading-[22px]">{p.title}</p>
                <p className="mt-1 flex items-center gap-1 text-[13px] text-[#9499a0]"><span className="rounded-[2px] border border-[#9499a0]/70 px-[2px] text-[9px] leading-[12px]">UP</span>{p.w('pf_channel')} · {p.w('pf_ago')}</p>
              </>
            ) : <div className="mt-3 flex flex-col gap-2"><Line w="94%" h={11} light /><Line w="62%" h={11} light /><Line w="40%" h={9} light /></div>}
          </div>
        ))}
      </div>
    </Browser>
  );
}

/* ── Douyin and TikTok: the video the whole screen, what the app puts over it ── */

function Actions({ p, tiktok, web = false }: { p: P; tiktok: boolean; web?: boolean }) {
  const item = (icon: React.ReactNode, label: string) => (
    <span className="flex flex-col items-center gap-1">
      {web ? <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[.12]">{icon}</span> : icon}
      <span className="text-[13px] font-semibold leading-none">{label}</span>
    </span>
  );
  return (
    <div className={`flex flex-col items-center text-white ${web ? 'gap-4' : 'gap-[18px] [filter:drop-shadow(0_1px_2px_rgb(0_0_0/.45))]'}`}>
      <span className="relative mb-2">
        <Avatar size={web ? 48 : 46} className="ring-2 ring-white" />
        <span className="absolute -bottom-2.5 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-[#fe2c55]"><Plus size={13} strokeWidth={3} /></span>
      </span>
      {item(<Heart size={web ? 24 : 34} fill="currentColor" stroke="none" />, p.count(12400))}
      {item(<MessageCircle size={web ? 23 : 32} fill="currentColor" stroke="none" />, p.count(386))}
      {item(tiktok ? <Bookmark size={web ? 22 : 30} fill="currentColor" stroke="none" /> : <Star size={web ? 23 : 32} fill="currentColor" stroke="none" />, p.count(1024))}
      {item(<Forward size={web ? 23 : 32} fill="currentColor" stroke="none" />, tiktok ? p.count(96) : p.w('pf_share'))}
      {web ? null : <span aria-hidden className="mt-1 h-[44px] w-[44px] rounded-full border-[9px] border-[#1f1f1f]" style={{ background: AVATARS[0] }} />}
    </div>
  );
}

function Caption({ p, web = false }: { p: P; web?: boolean }) {
  return (
    <div className="text-white [text-shadow:0_1px_2px_rgb(0_0_0/.45)]">
      <p className={`${web ? 'text-[16px]' : 'text-[17px]'} font-semibold`}>@{p.w('pf_handle')}</p>
      <p className={`mt-1.5 line-clamp-2 ${web ? 'text-[14px] leading-[20px]' : 'text-[15px] leading-[21px]'}`}>{p.title}</p>
      <p className="mt-2 flex items-center gap-1.5 text-[13.5px]"><Music size={14} />{p.w('pf_original')} - {p.w('pf_handle')}</p>
    </div>
  );
}

function ShortPhone({ p, tiktok }: { p: P; tiktok: boolean }) {
  return (
    <Phone dark>
      <div className="absolute inset-x-0 bottom-[83px] top-0 overflow-hidden bg-black">
        <Pic fill src={p.cover} />
        <span className="absolute inset-x-0 top-0 h-[150px] bg-gradient-to-b from-black/45 to-transparent" />
        <span className="absolute inset-x-0 bottom-0 h-[230px] bg-gradient-to-t from-black/55 to-transparent" />
      </div>
      <div className="absolute inset-x-0 top-0 z-[10]"><Status dark /></div>
      <div className="absolute inset-x-0 top-[56px] z-[10] flex h-[44px] items-center justify-between px-4 text-white [filter:drop-shadow(0_1px_2px_rgb(0_0_0/.45))]">
        {tiktok ? <Tv size={24} /> : <Menu size={24} />}
        <span className="flex items-end gap-6 text-[17px]">
          <span className="text-white/70">{p.w('pf_following')}</span>
          <span className="relative font-semibold">{p.w('pf_forYou')}<span className="absolute -bottom-[7px] left-1/2 h-[3px] w-6 -translate-x-1/2 rounded-full bg-white" /></span>
        </span>
        <Search size={24} />
      </div>
      <div className="absolute bottom-[200px] right-[8px] z-[10] w-[60px]"><Actions p={p} tiktok={tiktok} /></div>
      <div className="absolute bottom-[100px] left-[12px] right-[84px] z-[10]"><Caption p={p} /></div>
      <TabBar className="border-t border-white/10 bg-black">
        {tiktok ? (
          <>
            <Tab dark on icon={<House size={24} fill="currentColor" />} label={p.w('pf_home')} />
            <Tab dark icon={<Users size={24} />} label={p.w('pf_friends')} />
            <Tab dark icon={<span className="flex h-[30px] w-[44px] items-center justify-center rounded-[9px] bg-white text-black shadow-[-3px_0_0_#25f4ee,3px_0_0_#fe2c55]"><Plus size={20} strokeWidth={3} /></span>} />
            <Tab dark icon={<MessageSquare size={24} />} label={p.w('pf_inbox')} />
            <Tab dark icon={<UserRound size={24} />} label={p.w('pf_me')} />
          </>
        ) : (
          <>
            <Tab dark big on label={p.w('pf_home')} />
            <Tab dark big label={p.w('pf_friends')} />
            <Tab dark icon={<span className="mt-[2px] flex h-[30px] w-[44px] items-center justify-center rounded-[9px] bg-white text-black"><Plus size={20} strokeWidth={3} /></span>} />
            <Tab dark big label={p.w('pf_inbox')} />
            <Tab dark big label={p.w('pf_me')} />
          </>
        )}
      </TabBar>
    </Phone>
  );
}

function DouyinWeb({ p }: { p: P }) {
  return (
    <Browser url="douyin.com" dark>
      <div className="absolute inset-0 flex bg-[#161722]">
        <div className="w-[190px] shrink-0 px-4 pt-5">
          <span className="mb-6 block pl-3 text-[24px] font-bold tracking-tight">{p.w('pf_douyin')}</span>
          <SideNav wide items={[{ icon: <Compass size={19} />, label: p.w('pf_forYou'), on: true }, { icon: <Users size={19} />, label: p.w('pf_following') }, { icon: <UserPlus size={19} />, label: p.w('pf_friends') }, { icon: <UserRound size={19} />, label: p.w('pf_me') }]} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-[64px] shrink-0 items-center px-6">
            <span className="mx-auto flex h-10 w-[440px] items-center justify-between rounded-[10px] bg-white/[.08] px-4 text-[14px] text-white/45">{p.w('pf_search')}<Search size={17} /></span>
            <Avatar size={32} />
          </div>
          <div className="relative mx-6 mb-6 min-h-0 flex-1 overflow-hidden rounded-[16px] bg-black">
            {/* the video's own picture, blurred, round it, as the site has it */}
            <Pic fill src={p.cover} className="scale-110 opacity-55 blur-[34px]" />
            <div className="absolute inset-y-0 left-1/2 -translate-x-1/2" style={{ aspectRatio: '9 / 16' }}><Pic fill src={p.cover} /></div>
            <span className="absolute inset-x-0 bottom-0 h-[220px] bg-gradient-to-t from-black/60 to-transparent" />
            <div className="absolute bottom-[86px] right-8 w-[64px]"><Actions p={p} tiktok={false} /></div>
            <div className="absolute bottom-[58px] left-8 w-[420px]"><Caption p={p} web /></div>
            <div className="absolute inset-x-6 bottom-[18px] flex items-center gap-4 text-white/85">
              <Play size={20} fill="currentColor" />
              <span className="text-[13px] tabular-nums">0:00 / {clock(p.seconds)}</span>
              <span className="h-[3px] flex-1 rounded-full bg-white/25" />
            </div>
          </div>
        </div>
      </div>
    </Browser>
  );
}

function TikTokWeb({ p }: { p: P }) {
  return (
    <Browser url="tiktok.com" dark>
      <div className="absolute inset-0 flex bg-[#121212]">
        <div className="w-[240px] shrink-0 px-4 pt-5">
          <span className="mb-4 block pl-3 text-[24px] font-bold tracking-tight">TikTok</span>
          <span className="mb-4 flex h-10 items-center gap-2 rounded-full bg-white/[.08] px-4 text-[14px] text-white/45"><Search size={16} />{p.w('pf_search')}</span>
          <SideNav wide accent="#fe2c55" items={[{ icon: <House size={19} />, label: p.w('pf_forYou'), on: true }, { icon: <Compass size={19} />, label: p.w('pf_explore') }, { icon: <Users size={19} />, label: p.w('pf_following') }, { icon: <Tv size={19} />, label: 'LIVE' }, { icon: <UserRound size={19} />, label: p.w('pf_me') }]} />
        </div>
        <div className="flex min-w-0 flex-1 items-end justify-center gap-5 py-6">
          <div className="relative h-full overflow-hidden rounded-[16px] bg-black" style={{ aspectRatio: '9 / 16' }}>
            <Pic fill src={p.cover} />
            <span className="absolute inset-x-0 bottom-0 h-[200px] bg-gradient-to-t from-black/60 to-transparent" />
            <div className="absolute inset-x-4 bottom-4"><Caption p={p} web /></div>
          </div>
          <div className="w-[56px] pb-2"><Actions p={p} tiktok web /></div>
        </div>
      </div>
    </Browser>
  );
}

/* ── Xiaohongshu: notes in two columns (a phone) or more (a computer), each its picture, its words, who and the likes ── */

function Note({ p, i, ratio = '3 / 4', ours = false, web = false }: { p: P; i: number; ratio?: string; ours?: boolean; web?: boolean }) {
  return (
    <div className={web ? 'flex flex-col' : 'overflow-hidden rounded-[8px] bg-white'}>
      {ours
        ? <Pic src={p.cover} className={web ? 'rounded-[16px]' : ''} style={{ aspectRatio: ratio }} />
        : <Other i={i} light className={web ? 'rounded-[16px]' : ''} style={{ aspectRatio: ratio }} />}
      <div className={web ? 'px-1 pb-2 pt-2.5' : 'px-2.5 pb-2.5 pt-2'}>
        {ours
          ? <p className={`line-clamp-2 font-medium text-[#333] ${web ? 'text-[14.5px] leading-[21px]' : 'text-[14px] leading-[19px]'}`}>{p.title}</p>
          : <div className="flex flex-col gap-1.5 pt-0.5"><Line w="90%" h={9} light /><Line w="55%" h={9} light /></div>}
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-[#666]">
          <Avatar size={web ? 20 : 18} i={i} />
          {ours ? <span className="truncate">{p.w('pf_name')}</span> : <Line w={44} h={7} light />}
          <span className="ml-auto flex items-center gap-0.5 text-[#999]"><Heart size={13} />{p.count(ours ? 1234 : 300 + i * 97)}</span>
        </div>
      </div>
    </div>
  );
}

function XhsPhone({ p }: { p: P }) {
  return (
    <Phone dark={false}>
      <div className="absolute inset-0 flex flex-col bg-[#f5f5f5] text-[#333]">
        <div className="shrink-0 bg-white">
          <Status dark={false} />
          <div className="flex h-[44px] items-center justify-between px-4">
            <Menu size={24} />
            <span className="flex items-end gap-6 text-[16px]">
              <span className="text-[#999]">{p.w('pf_following')}</span>
              <span className="relative font-semibold">{p.w('pf_explore')}<span className="absolute -bottom-[7px] left-1/2 h-[3px] w-[22px] -translate-x-1/2 rounded-full bg-[#ff2442]" /></span>
              <span className="text-[#999]">{p.w('pf_nearby')}</span>
            </span>
            <Search size={24} />
          </div>
          <div className="flex h-[40px] items-center gap-5 px-4 text-[15px]"><span className="font-semibold">{p.w('pf_forYou')}</span>{[30, 30, 30, 30, 30].map((x, i) => <Line key={i} w={x} h={9} light />)}</div>
        </div>
        <div className="grid grid-cols-2 gap-[6px] p-[6px]">
          <div className="flex flex-col gap-[6px]"><Note p={p} i={0} ours /><Note p={p} i={1} ratio="4 / 5" /></div>
          <div className="flex flex-col gap-[6px]"><Note p={p} i={2} ratio="1 / 1" /><Note p={p} i={3} /></div>
        </div>
      </div>
      <TabBar className="border-t border-black/[.05] bg-white">
        <Tab dark={false} big on label={p.w('pf_home')} />
        <Tab dark={false} big label={p.w('pf_shop')} />
        <Tab dark={false} icon={<span className="mt-[2px] flex h-[32px] w-[46px] items-center justify-center rounded-[10px] bg-[#ff2442] text-white"><Plus size={20} strokeWidth={2.8} /></span>} />
        <Tab dark={false} big label={p.w('pf_inbox')} />
        <Tab dark={false} big label={p.w('pf_me')} />
      </TabBar>
    </Phone>
  );
}

function XhsWeb({ p }: { p: P }) {
  const columns: readonly (readonly [number, string][])[] = [[[0, '3 / 4'], [1, '4 / 5']], [[2, '1 / 1'], [3, '3 / 4']], [[4, '3 / 4'], [5, '1 / 1']], [[6, '4 / 5'], [7, '3 / 4']]];
  return (
    <Browser url="xiaohongshu.com" dark={false}>
      <div className="absolute inset-0 flex bg-white text-[#333]">
        <div className="w-[210px] shrink-0 px-4 pt-5">
          <span className="mb-6 block pl-3 text-[26px] font-black tracking-tight text-[#ff2442]">{p.w('pf_xhs')}</span>
          <SideNav wide light items={[{ icon: <Compass size={19} />, label: p.w('pf_explore'), on: true }, { icon: <Plus size={19} />, label: p.w('pf_publish') }, { icon: <Bell size={19} />, label: p.w('pf_notify') }, { icon: <Avatar size={20} />, label: p.w('pf_me') }]} />
        </div>
        <div className="min-w-0 flex-1 px-6 pt-3">
          <div className="flex h-[52px] items-center justify-center"><span className="flex h-10 w-[460px] items-center justify-between rounded-full bg-black/[.04] px-4 text-[14px] text-[#999]">{p.w('pf_search')}<Search size={17} /></span></div>
          <div className="flex h-[46px] items-center gap-2">
            <span className="flex h-9 items-center rounded-full bg-black/[.04] px-4 text-[15px] font-semibold">{p.w('pf_forYou')}</span>
            {[34, 34, 34, 34, 34, 34].map((x, i) => <span key={i} className="flex h-9 items-center px-3"><Line w={x} h={9} light /></span>)}
          </div>
          <div className="grid grid-cols-4 gap-5">
            {columns.map((col, c) => (
              <div key={c} className="flex min-w-0 flex-col gap-3">
                {col.map(([i, ratio]) => <Note key={i} p={p} i={i} ratio={ratio} ours={i === 0} web />)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Browser>
  );
}

/* ── Douyin's profile: the videos in a grid of 3:4, the pinned one first ── */

function Tile({ p, i, ours = false, rounded = false }: { p: P; i: number; ours?: boolean; rounded?: boolean }) {
  return (
    <span className={`relative block overflow-hidden ${rounded ? 'rounded-[8px]' : ''}`} style={{ aspectRatio: '3 / 4' }}>
      {ours ? <Pic fill src={p.cover} /> : <Other fill i={i} />}
      {ours ? <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-[#fe2c55] px-1 text-[11px] font-medium leading-[16px] text-white">{p.w('pf_pinned')}</span> : null}
      <span className="absolute bottom-1 left-1.5 flex items-center gap-0.5 text-[12px] font-medium text-white [text-shadow:0_1px_2px_rgb(0_0_0/.5)]"><Play size={11} />{p.count(ours ? 12400 : 800 + i * 431)}</span>
    </span>
  );
}

function ProfileStats({ p, light }: { p: P; light: boolean }) {
  const label = light ? 'text-[#86888f]' : 'text-white/55';
  return (
    <span className="flex gap-5 text-[14px]">
      <span><b>{p.count(12000)}</b> <span className={label}>{p.w('pf_liked')}</span></span>
      <span><b>128</b> <span className={label}>{p.w('pf_following')}</span></span>
      <span><b>{p.count(3456)}</b> <span className={label}>{p.w('pf_followers')}</span></span>
    </span>
  );
}

function ProfilePhone({ p }: { p: P }) {
  return (
    <Phone dark={false}>
      <div className="absolute inset-0 flex flex-col bg-white text-[#161823]">
        <div className="relative h-[176px] shrink-0">
          <Other fill i={6} />
          <div className="absolute inset-x-0 top-0"><Status dark /></div>
          <span className="absolute right-3 top-[60px] flex gap-2 text-white">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/25"><Search size={17} /></span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/25"><Ellipsis size={17} /></span>
          </span>
        </div>
        <div className="relative -mt-[20px] shrink-0 rounded-t-[16px] bg-white px-4 pb-3">
          <div className="flex items-end gap-3">
            <span className="-mt-[34px] rounded-full border-[3px] border-white"><Avatar size={84} /></span>
            <p className="pb-1 text-[20px] font-semibold">{p.w('pf_name')}</p>
          </div>
          <div className="mt-3"><ProfileStats p={p} light /></div>
          <div className="mt-3 flex gap-2">
            <span className="flex h-9 flex-1 items-center justify-center rounded-[6px] bg-[#f1f1f2] text-[14px] font-medium">{p.w('pf_edit')}</span>
            <span className="flex h-9 w-12 items-center justify-center rounded-[6px] bg-[#f1f1f2]"><UserPlus size={17} /></span>
          </div>
        </div>
        <div className="flex h-[44px] shrink-0 items-center justify-around border-b border-black/[.06] text-[15px]">
          <span className="relative font-semibold">{p.w('pf_works')} 32<span className="absolute -bottom-[11px] left-1/2 h-[2px] w-8 -translate-x-1/2 rounded-full bg-[#161823]" /></span>
          <span className="text-[#86888f]">{p.w('pf_likes')}</span>
          <span className="text-[#86888f]">{p.w('pf_saved')}</span>
        </div>
        <div className="grid grid-cols-3 gap-[1.5px]">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => <Tile key={i} p={p} i={i} ours={i === 0} />)}
        </div>
      </div>
    </Phone>
  );
}

function ProfileWeb({ p }: { p: P }) {
  return (
    <Browser url="douyin.com/user" dark>
      <div className="absolute inset-0 flex bg-[#161722]">
        <div className="w-[190px] shrink-0 px-4 pt-5">
          <span className="mb-6 block pl-3 text-[24px] font-bold tracking-tight">{p.w('pf_douyin')}</span>
          <SideNav wide items={[{ icon: <Compass size={19} />, label: p.w('pf_forYou') }, { icon: <Users size={19} />, label: p.w('pf_following') }, { icon: <UserPlus size={19} />, label: p.w('pf_friends') }, { icon: <UserRound size={19} />, label: p.w('pf_me'), on: true }]} />
        </div>
        <div className="min-w-0 flex-1 px-8 pt-8">
          <div className="flex items-center gap-6">
            <Avatar size={112} />
            <div className="flex flex-col gap-3">
              <p className="text-[26px] font-semibold">{p.w('pf_name')}</p>
              <ProfileStats p={p} light={false} />
            </div>
            <span className="ml-auto flex h-10 items-center rounded-[8px] bg-white/[.1] px-5 text-[14px] font-medium">{p.w('pf_edit')}</span>
          </div>
          <div className="mt-7 flex h-[48px] items-center gap-8 border-b border-white/10 text-[16px]">
            <span className="relative font-semibold">{p.w('pf_works')} 32<span className="absolute -bottom-[13px] left-0 h-[2px] w-full rounded-full bg-white" /></span>
            <span className="text-white/55">{p.w('pf_likes')}</span>
            <span className="text-white/55">{p.w('pf_saved')}</span>
          </div>
          <div className="mt-5 grid grid-cols-6 gap-3">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => <Tile key={i} p={p} i={i} ours={i === 0} rounded />)}
          </div>
        </div>
      </div>
    </Browser>
  );
}

/* ── a square post: in a feed (a phone), in a profile's grid (a computer) ── */

function SquarePhone({ p }: { p: P }) {
  return (
    <Phone dark={false}>
      <div className="absolute inset-0 flex flex-col bg-white text-[#111]">
        <Status dark={false} />
        <div className="flex h-[44px] shrink-0 items-center justify-between px-4">
          <span className="text-[22px] font-bold tracking-tight">{p.w('pf_feed')}</span>
          <span className="flex gap-5"><Heart size={24} /><Send size={22} /></span>
        </div>
        <div className="flex h-[54px] shrink-0 items-center gap-2.5 px-3">
          <Avatar size={32} /><span className="text-[14px] font-semibold">{p.w('pf_name')}</span><Ellipsis size={20} className="ml-auto" />
        </div>
        <Pic src={p.cover} style={{ aspectRatio: '1 / 1' }} />
        <div className="flex h-[46px] shrink-0 items-center gap-4 px-3"><Heart size={25} /><MessageCircle size={24} /><Send size={23} /><Bookmark size={24} className="ml-auto" /></div>
        <p className="px-3 text-[14px] font-semibold">{p.w('pf_likesCount').replace('{n}', p.count(1234))}</p>
        <p className="mt-1 line-clamp-2 px-3 text-[14px] leading-[19px]"><b>{p.w('pf_name')}</b> {p.title}</p>
        <p className="mt-1 px-3 text-[12px] text-black/45">{p.w('pf_ago')}</p>
      </div>
      <TabBar className="border-t border-black/[.06] bg-white">
        <Tab dark={false} on icon={<House size={25} fill="currentColor" />} />
        <Tab dark={false} icon={<Search size={25} />} />
        <Tab dark={false} icon={<span className="flex h-[26px] w-[26px] items-center justify-center rounded-[7px] border-2 border-current"><Plus size={16} strokeWidth={2.6} /></span>} />
        <Tab dark={false} icon={<Clapperboard size={25} />} />
        <Tab dark={false} icon={<Avatar size={26} />} />
      </TabBar>
    </Phone>
  );
}

function SquareWeb({ p }: { p: P }) {
  return (
    <Browser url="social.example/profile" dark={false}>
      <div className="absolute inset-0 overflow-hidden bg-white text-[#111]">
        <div className="mx-auto flex w-[935px] items-center gap-20 px-14 pt-10">
          <Avatar size={150} />
          <div>
            <div className="flex items-center gap-4">
              <span className="text-[20px]">{p.w('pf_name')}</span>
              <span className="rounded-[8px] bg-black/[.06] px-4 py-1.5 text-[14px] font-semibold">{p.w('pf_edit')}</span>
            </div>
            <div className="mt-5 flex gap-10 text-[16px]">
              <span><b>32</b> {p.w('pf_posts')}</span><span><b>{p.count(3456)}</b> {p.w('pf_followers')}</span><span><b>128</b> {p.w('pf_following')}</span>
            </div>
          </div>
        </div>
        <div className="mx-auto mt-10 w-[935px] border-t border-black/10">
          <div className="flex h-[52px] items-center justify-center gap-2 text-[12px] font-semibold uppercase tracking-[.1em]"><LayoutGrid size={12} />{p.w('pf_posts')}</div>
          <div className="grid grid-cols-3 gap-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (i === 0
              ? <Pic key={i} src={p.cover} style={{ aspectRatio: '1 / 1' }} />
              : <Other key={i} i={i} light style={{ aspectRatio: '1 / 1' }} />))}
          </div>
        </div>
      </div>
    </Browser>
  );
}

const VIEWS: Record<CoverPlatformId, Record<CoverDevice, React.ComponentType<{ p: P }>>> = {
  youtube: { phone: YouTubePhone, web: YouTubeWeb },
  bilibili: { phone: BilibiliPhone, web: BilibiliWeb },
  douyin: { phone: ({ p }) => <ShortPhone p={p} tiktok={false} />, web: DouyinWeb },
  tiktok: { phone: ({ p }) => <ShortPhone p={p} tiktok />, web: TikTokWeb },
  xhs: { phone: XhsPhone, web: XhsWeb },
  douyinProfile: { phone: ProfilePhone, web: ProfileWeb },
  generic: { phone: SquarePhone, web: SquareWeb },
};
