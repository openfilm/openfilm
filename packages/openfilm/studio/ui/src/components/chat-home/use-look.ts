/** How Chat's home looks now (lib/home-page): what stands behind it today, and what is written on it and stands on it goes by that. */
import * as React from 'react';
import { frostOf, glassOf, groundOf, homePage, isPicture, PICTURES, surfaceOf, type Glass, type Ground, type HomeLook } from '@/lib/home-page';
import { photoOn, turned, useHomePhotos, type HomePhoto } from '@/lib/home-photo';

/** Whether the app is dark now, whichever way that was chosen (components/settings/theme `<html data-theme>`). */
export function useDark(): boolean {
  return React.useSyncExternalStore((on) => {
    const watch = new MutationObserver(on);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, () => document.documentElement.dataset.theme === 'dark');
}

export type Tone = 'light' | 'dark';
export interface Dressed {
  /** as the person has it, and with what stands there today in place of what was picked */
  look: HomeLook; now: HomeLook;
  /** the person's own, and the one of them there is today */
  photos: readonly HomePhoto[] | undefined; photo: HomePhoto | null | undefined;
  dark: boolean;
  /** null: the page is as it is by itself */
  ground: Ground | null;
  /** what is by day and what by night: the page itself, and what stands on it as a surface */
  tone: Tone; sheet: Tone;
  glass: Glass; frost: number;
}

/** `look` as it comes out on `day`. */
export function dress(look: HomeLook, photos: readonly HomePhoto[] | undefined, day: Date, dark: boolean): Dressed {
  const photo = photoOn(photos, look, day), picture = isPicture(look.wall) ? turned(look.turn, PICTURES.length, day) : null;
  /* none of one's own is left: the home is as it comes */
  const now = look.wall === 'own' && photo === null ? { ...look, wall: 'default' as const } : picture === null ? look : { ...look, wall: PICTURES[picture]! };
  const ground = groundOf(now, dark, photo?.tone), app = dark ? 'dark' : 'light';
  return { look, now, photos, photo, dark, ground, tone: ground ? (ground.ink === 'light' ? 'dark' : 'light') : app, sheet: surfaceOf(now, ground, dark) ?? app, glass: glassOf(now), frost: frostOf(now) };
}

export function useLook(day: Date): Dressed {
  const { look } = React.useSyncExternalStore(homePage.subscribe, homePage.get), photos = useHomePhotos(), dark = useDark();
  return React.useMemo(() => dress(look, photos, day, dark), [look, photos, day, dark]);
}

/** What is written into the page's style: only what is not as it comes. */
export const measuresOf = (look: HomeLook): React.CSSProperties => ({
  '--wide': look.wide / 100, '--tall': `${look.tall}px`, '--round': `${look.round}px`, '--place': `${look.place}vh`,
  '--title': look.title / 100, '--letter': `${look.letter / 100}em`, '--across': look.columns, '--apart': `${look.gap}px`,
  ...(look.tint ? { '--tint': look.tint } : {}),
} as React.CSSProperties);
/** All that changes where the place to write stands and how large it is: other words, and it is measured again (HomeSnow). */
export const standsAs = ({ wide, tall, round, place, top, words, font, weight, title, letter }: HomeLook): string => [wide, tall, round, place, top, words, font, weight, title, letter].join();
