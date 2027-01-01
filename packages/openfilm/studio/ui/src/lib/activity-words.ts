import { lookup, type Language } from '../i18n/index.ts';

/** Both the card and the event page show Beijing time in Chinese and the viewer's zone elsewhere. */
export function activityDeadline(closes: string, language: Language): string {
  const when = new Intl.DateTimeFormat(language, {
    month: 'short', day: 'numeric', minute: '2-digit',
    ...(language === 'en' ? { hour: 'numeric' } : { hour: '2-digit', hourCycle: 'h23' }),
    ...(language === 'zh-CN' ? { timeZone: 'Asia/Shanghai' } : { timeZoneName: 'short' }),
  }).format(new Date(closes));
  return lookup('activity.closes', language).replace('{when}', when);
}

/** Its name, and which edition it is where the name ends with it (每周好片, 第 1 期): the number its id ends with, so that no other number is taken for one. */
export function editionOf(id: string, title: string): { name: string; edition: string } {
  const number = /-(\d+)$/.exec(id)?.[1], found = /^(.*\S)\s+(第\s*(\d+)\s*[期回届]|(\d+)\s*회|(\d+))$/u.exec(title);
  return number && found && [found[3], found[4], found[5]].includes(number) ? { name: found[1]!, edition: found[2]! } : { name: title, edition: '' };
}

/* how wide a word is set, in em: a Chinese, Japanese or Korean character a whole one, any other half of one */
const em = (words: string) => [...words].reduce((sum, one) => sum + (one.codePointAt(0)! >= 0x1100 ? 1 : 0.5), 0);
/**
 * Its name as a poster has it, in lines: its edition is the second, where that is more than a number. Any other name is
 * one, which wraps as it has room. `long`: it is to be set smaller.
 */
export function letteredOf(id: string, title: string): { lines: string[]; long: boolean } {
  const { name, edition } = editionOf(id, title), lines = edition && !/^\d+$/.test(edition) ? [name, edition] : [title];
  return { lines, long: (lines.length > 1 ? em(name) : em(title) / 2) > 13 };
}
