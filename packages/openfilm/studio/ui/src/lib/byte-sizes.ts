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
