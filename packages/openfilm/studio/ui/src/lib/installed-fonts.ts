/** The fonts installed on this computer (studio/server/fonts.mjs), read once: what they are called here, and the weights each really has. */
import * as React from 'react';
import type { Language } from '@/i18n';

export interface InstalledFont { family: string; locale: 'latin' | 'zh-CN' | 'ja-JP' | 'ko-KR'; role: string; aliases?: string[]; weights: number[]; variable?: [number, number]; sample?: string }

/** On a Mac these are drawn with, though their files are in no folder of fonts. */
const HIDDEN: readonly InstalledFont[] = [
  { family: 'PingFang SC', aliases: ['苹方-简'], locale: 'zh-CN', role: '', weights: [100, 200, 300, 400, 500, 600], sample: '永' },
  { family: 'PingFang TC', aliases: ['蘋方-繁'], locale: 'zh-CN', role: '', weights: [100, 200, 300, 400, 500, 600], sample: '永' },
];
/** Whether a page draws with this family: it is as wide as neither of the two that would take over. */
function drawn(family: string): boolean {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return false;
  const wide = (font: string) => { ctx.font = `64px ${font}`; return ctx.measureText('Hamburgefonstiv 0123').width; };
  return ['monospace', 'serif'].every((other) => wide(`'${family}', ${other}`) !== wide(other));
}

let fonts: readonly InstalledFont[] | null = null;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const read = () => (reading ??= fetch('/api/fonts').then(async (response) => {
  if (!response.ok) throw new Error('fonts');
  const found = (await response.json() as { fonts: InstalledFont[] }).fonts;
  fonts = [...HIDDEN.filter((font) => !found.some((one) => one.family === font.family) && drawn(font.family)), ...found];
  for (const fn of listeners) fn();
}).catch(() => { reading = null; }));
/** null: not read yet. */
export function useInstalledFonts(): readonly InstalledFont[] | null {
  React.useEffect(() => { void read(); }, []);
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => fonts, () => null);
}

const same = (a: string, b: string) => a.toLowerCase().replace(/[\s-]/g, '') === b.toLowerCase().replace(/[\s-]/g, '');
/** The one by this name, whichever of its names it is. */
export const fontBy = (all: readonly InstalledFont[], family: string): InstalledFont | undefined => all.find((font) => same(font.family, family)) ?? all.find((font) => font.aliases?.some((alias) => same(alias, family)));

const SCRIPT: Partial<Record<Language, RegExp>> = { 'zh-CN': /\p{Script=Han}/u, ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, ko: /\p{Script=Hangul}/u };
/** What it is called in the person's own letters, where it has such a name. */
export const fontName = (font: InstalledFont, lang: Language): string => {
  const own = SCRIPT[lang];
  /* 宋體-簡 is the same family's name in the other Chinese writing: the simplified one first */
  return (own && font.locale !== 'latin' && [font.family, ...font.aliases ?? []].filter((name) => own.test(name)).sort((a, b) => Number(/[體簡繁黑]?體|簡/.test(a)) - Number(/[體簡繁黑]?體|簡/.test(b)))[0]) || font.family;
};
/** Two old fonts of a Mac that say they are for Chinese too, and have half of its letters. */
const KOREAN = /^Apple(Gothic|Myungjo)$/;
/** The script a font is for; one that says so and has not a letter of it is for Latin ones. */
export const scriptOf = (font: InstalledFont): InstalledFont['locale'] => (KOREAN.test(font.family) ? 'ko-KR' : font.sample ? font.locale : 'latin');
/** The script a line is written in: which fonts can draw it. */
export const localeOf = (text: string): InstalledFont['locale'] => (/\p{Script=Hangul}/u.test(text) ? 'ko-KR' : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'ja-JP' : /\p{Script=Han}/u.test(text) ? 'zh-CN' : 'latin');
/** The weight it has that is nearest to this one. */
export const nearestWeight = (font: Pick<InstalledFont, 'weights'>, weight: number): number => font.weights.reduce((best, one) => (Math.abs(one - weight) < Math.abs(best - weight) ? one : best), font.weights[0] ?? 400);
