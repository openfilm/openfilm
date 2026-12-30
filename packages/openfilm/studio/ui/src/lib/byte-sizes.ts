/** Choose the unit after rounding. At 1,048,064 bytes the label advances to 1.0 MB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} KB`;
  const mb = (bytes / 1024 ** 2).toFixed(1);
  if (Number(mb) < 1024) return `${mb} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** Skill and plugin previews show at least 1 KB, even for a tiny folder. */
export const formatSkillSize = (bytes: number) => formatBytes(Math.max(1024, bytes));

/** Bytes as the person reads a disk's free space: GB, or MB below one. The unit and the GB decimals follow the
    rounded value, so 999.6 MB reads 1.0 GB (not 1000 MB) and 99.96 GB reads 100 GB (not 100.0 GB). */
export function formatDiskSize(bytes: number): string {
  const mb = Math.max(1, Math.round(bytes / 1e6));
  if (mb < 1000) return `${mb} MB`;
  const gb = bytes / 1e9;
  return `${gb.toFixed(Number(gb.toFixed(1)) >= 100 ? 0 : 1)} GB`;
}

/** A size in bytes as people read it: 186 MB, 4.2 MB, 940 KB. */
export function formatSize(bytes: number, language: string): string {
  const units = [['KB', 1e3], ['MB', 1e6], ['GB', 1e9]] as const;
  let i = units.length - 1;
  while (i >= 0 && bytes < units[i][1]) i--;
  if (i < 0) return `${bytes} B`;
  // step up while the whole number shown would reach 1000, so 999,999 bytes reads 1 MB and not 1,000 KB
  while (i < units.length - 1 && Math.round(bytes / units[i][1]) >= 1000) i++;
  const [unit, n] = units[i];
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: bytes >= n * 10 ? 0 : 1 }).format(bytes / n)} ${unit}`;
}
