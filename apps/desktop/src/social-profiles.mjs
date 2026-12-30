// Shared with Studio. Keep the isolated-world resolver and the local report keys identical.
export { profiles, postIdOf } from 'openfilm/kernel/social-profiles';

// An unlabelled original keeps the old single-cover behaviour. An explicit crop
// must stay in its own slot, even when the user has saved no other image.
export function coverSlotsFor(copy, platform) {
  if (!copy?.cover || !['douyin', 'weixin'].includes(platform) || !copy.coverRatio || copy.coverRatio === 'original') {
    return { coverRatio: '', portrait: '' };
  }
  const { coverRatio } = copy;
  if (!['3:4', '4:3', '16:9', '9:16', '1:1', '4:5'].includes(coverRatio)) throw new Error('Invalid cover ratio');
  return { coverRatio, portrait: coverRatio === '4:3' ? copy.covers?.['3:4'] || '' : '' };
}
