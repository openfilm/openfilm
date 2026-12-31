/** The optional festival supplies its artwork, dates and copy to the small welcome window. */
import type * as React from 'react';

export interface SeasonThing {
  key: string;
  name: string;
  caption: string;
  say: string;
  reward: { label: string; value: string };
  total?: { label: string; value: string };
  start: string;
  when: string;
  picture: React.ReactNode;
}

export interface Season {
  label: string;
  Flower: React.ComponentType;
  locale: 'en' | 'zh-CN';
  today: string;
  days: readonly { date: string; key: string }[];
  groups: readonly { name: string; things: readonly SeasonThing[] }[];
  words: { back: string; when: string; all: string; pick: string; dates: string };
}
const found = Object.values(import.meta.glob<{ useSeason: () => Season | null }>('../festival/first-guide.tsx', { eager: true }))[0];
export const useSeason: () => Season | null = found?.useSeason ?? (() => null);
