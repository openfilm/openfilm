/* "3 minutes ago", in the person's language */
const UNITS = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const;

export function ago(iso: string, language: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (!Number.isFinite(s)) return '';
  const f = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [i, [unit, size]] of UNITS.entries()) {
    if (Math.abs(s) < size) continue;
    /* 59.5 minutes rounds to 60: that is "1 hour ago", not "60 minutes ago". Twelve months of 30 days are a year too */
    const larger = UNITS[i - 1];
    const rounded = Math.abs(Math.round(s / size));
    const [name, step] = larger && (rounded * size >= larger[1] || (unit === 'month' && rounded >= 12)) ? larger : [unit, size];
    return f.format(Math.round(s / step), name);
  }
  return f.format(0, 'second');
}
