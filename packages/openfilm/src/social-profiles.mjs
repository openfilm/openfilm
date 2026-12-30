/** Serialized into the browser's isolated world. Keep this function self-contained.
 * Only recognize work permalinks and known Studio work pages. No redirects or numeric coercion.
 * @returns {string | undefined} */
export function postIdOf(platform, link) {
  if (typeof link !== 'string' || link.length > 4096 || !/^https:\/\/[a-zA-Z0-9.-]+\//.test(link)
    || /[\s\\]/.test(link) || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(link.split(/[?#]/, 1)[0])) return;
  let url;
  try { url = new URL(link); } catch { return; }
  const host = url.hostname.replace(/^www\./, '');
  const path = url.pathname;
  const match = pattern => pattern.exec(path)?.[1];
  const param = name => {
    const values = url.searchParams.getAll(name);
    return values.length === 1 ? values[0] : '';
  };
  switch (platform) {
    case 'weixin':
      if (url.hostname === 'weixin.qq.com') return match(/^\/sph\/([a-zA-Z0-9]{6,11})\/?$/);
      break;
    case 'kuaishou':
      if (host === 'kuaishou.com') return match(/^\/short-video\/([a-zA-Z0-9_-]{6,32})\/?$/);
      break;
    case 'youtube':
      if (url.hostname === 'studio.youtube.com') return match(/^\/video\/([\w-]{11})\/(?:edit|analytics(?:\/[\w-]+)*)\/?$/);
      if (url.hostname === 'youtu.be') return match(/^\/([\w-]{11})\/?$/);
      if (host === 'youtube.com' || url.hostname === 'm.youtube.com') {
        if (path === '/watch') return /^[\w-]{11}$/.test(param('v')) ? param('v') : undefined;
        return match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/);
      }
      break;
    case 'tiktok':
      if (host === 'tiktok.com') return match(/^\/(?:@[\w.]{1,24}\/video|player\/v1|tiktokstudio\/analytics\/video)\/(\d{15,20})\/?$/);
      break;
    case 'instagram':
      if (host === 'instagram.com') return match(/^\/(?:[\w.]{1,30}\/)?(?:p|reel|reels|tv)\/([\w-]{8,16})\/?$/);
      break;
    case 'facebook':
      if (host === 'facebook.com' || url.hostname === 'm.facebook.com') {
        if (/^\/watch\/?$/.test(path)) return /^\d{5,22}$/.test(param('v')) ? param('v') : undefined;
        return match(/^\/(?:reel|[\w.]+\/videos)\/(\d{5,22})\/?$/);
      }
      break;
    case 'threads':
      if (host === 'threads.com' || host === 'threads.net') return match(/^\/(?:@[\w.]{1,30}\/post|t)\/([\w-]{8,16})\/?$/);
      break;
    case 'x':
      if (host === 'x.com' || host === 'twitter.com') return match(/^\/(?:\w{1,15}|i\/web)\/status\/(\d{5,20})(?:\/analytics)?\/?$/);
      break;
    case 'linkedin':
      if (host === 'linkedin.com') return match(/^\/feed\/update\/urn:li:activity:(\d{15,20})\/?$/)
        ?? match(/^\/posts\/[\w-]+-activity-(\d{15,20})(?:-[\w-]+)?\/?$/)
        ?? match(/^\/analytics\/post-summary\/urn:li:activity:(\d{15,20})\/?$/);
      break;
    case 'pinterest':
      if (host === 'pinterest.com') return match(/^\/pin\/(\d{5,22})\/?$/);
  }
}

/**
 * @param {string} platform
 * @param {string} homeUrl
 * @param {string} uploadPath
 * @param {string} managementUrl
 * @param {string} permalink
 */
function profile(platform, homeUrl, uploadPath, managementUrl, permalink, separateTitle = false) {
  return {
    platform, homeUrl, uploadPath, uploadUrl: homeUrl + uploadPath, managementUrl,
    postIdOf: link => postIdOf(platform, link),
    validId: id => typeof id === 'string' && id.length <= 64 && postIdOf(platform, permalink + id) === id,
    postUrl: id => permalink + id,
    copyOf: input => composeCopy(input, separateTitle),
  };
}

export const profiles = {
  weixin: profile('weixin', 'https://channels.weixin.qq.com/', 'platform/post/create',
    'https://channels.weixin.qq.com/platform/post/list', 'https://weixin.qq.com/sph/', true),
  kuaishou: profile('kuaishou', 'https://cp.kuaishou.com/', 'article/publish/video',
    'https://cp.kuaishou.com/article/manage/video', 'https://www.kuaishou.com/short-video/'),
  youtube: profile('youtube', 'https://studio.youtube.com/', 'channel/UC/videos?d=ud',
    'https://studio.youtube.com/channel/UC/videos/upload', 'https://www.youtube.com/watch?v=', true),
  tiktok: profile('tiktok', 'https://www.tiktok.com/', 'tiktokstudio/upload',
    'https://www.tiktok.com/tiktokstudio/content', 'https://www.tiktok.com/player/v1/'),
  instagram: profile('instagram', 'https://www.instagram.com/', '',
    'https://www.instagram.com/accounts/insights/', 'https://www.instagram.com/p/'),
  facebook: profile('facebook', 'https://business.facebook.com/', 'latest/reels_composer/',
    'https://business.facebook.com/latest/posts/', 'https://www.facebook.com/reel/'),
  threads: profile('threads', 'https://www.threads.com/', '',
    'https://www.threads.com/insights', 'https://www.threads.com/t/'),
  x: profile('x', 'https://x.com/', 'compose/post',
    'https://x.com/i/account_analytics', 'https://x.com/i/status/'),
  linkedin: profile('linkedin', 'https://www.linkedin.com/', 'feed/',
    'https://www.linkedin.com/analytics/creator/content/', 'https://www.linkedin.com/feed/update/urn:li:activity:'),
  pinterest: profile('pinterest', 'https://www.pinterest.com/', 'pin-creation-tool/',
    'https://analytics.pinterest.com/', 'https://www.pinterest.com/pin/', true),
};

// These three sites retain their platform-specific native adapters.
export const creatorPages = {
  bilibili: { homeUrl: 'https://member.bilibili.com/', uploadPath: 'platform/upload/video/frame',
    managementUrl: 'https://member.bilibili.com/platform/upload-manager/article' },
  douyin: { homeUrl: 'https://creator.douyin.com/', uploadPath: 'creator-micro/content/upload',
    managementUrl: 'https://creator.douyin.com/creator-micro/content/manage' },
  xiaohongshu: { homeUrl: 'https://creator.xiaohongshu.com/', uploadPath: 'publish/publish',
    managementUrl: 'https://creator.xiaohongshu.com/new/note-manager' },
  ...profiles,
};

/** Preserve the user's text. Avoid adding the title twice or repeating topics already in the copy. */
export function composeCopy(input, separateTitle = false) {
  const title = input.title.trim();
  const body = input.body.trim();
  const repeated = title && (body === title || body.startsWith(title + '\n'));
  const text = separateTitle
    ? (repeated ? body.slice(title.length).trimStart() : body)
    : [!repeated && title, body].filter(Boolean).join('\n\n');
  const key = value => value.normalize('NFKC').toLowerCase();
  const seen = new Set(Array.from((title + '\n' + body).matchAll(/[#＃]([\p{L}\p{M}\p{N}_]+)/gu), match => key(match[1])));
  const topics = new Map();
  for (const tag of input.tags.split(/[#＃\s,，、]+/)) {
    if (tag && !topics.has(key(tag))) topics.set(key(tag), '#' + tag);
  }
  const extra = [...topics].filter(([name]) => !seen.has(name)).map(([, tag]) => tag).join(' ');
  return { title: separateTitle ? title : '', body: [text, extra].filter(Boolean).join('\n\n'), tags: [...topics.values()].join(' ') };
}

/** In order of preference for a single cover slot. Other ratios remain available for manual handoff. */
export function socialCoverRatios(platform) {
  switch (platform) {
    case 'xiaohongshu': return ['3:4', '4:3', '1:1'];
    case 'douyin':
    case 'weixin': return ['4:3', '3:4'];
    case 'bilibili': return ['4:3', '16:9'];
    case 'instagram': return ['9:16', '4:5', '1:1'];
    case 'tiktok':
    case 'kuaishou': return ['9:16', '3:4'];
    case 'youtube': return ['16:9', '9:16'];
    default: return ['3:4', '16:9', '9:16'];
  }
}

/** Both the native confirmation and the editor must pick exactly the same JPG. The primary JPG is
 * kept in `cover` as in single-image drafts. `covers` holds only the other saved shapes. */
export function socialCoverFor(copy, platform) {
  const { cover, coverRatio, covers } = copy;
  if (!cover || (!covers && !coverRatio)) return { cover };
  const available = { ...covers, [coverRatio || 'original']: cover };
  const preferred = socialCoverRatios(platform).find(ratio => available[ratio]);
  const slot = preferred || coverRatio || 'original';
  const chosen = available[slot];
  delete available[slot];
  return { cover: chosen, coverRatio: slot, covers: available };
}

/** An account with its own cover, including an explicit removal, no longer follows the common set. */
export function socialCopyFor(draft, target) {
  const { covers, coverRatio, ...common } = draft.common;
  const own = Object.hasOwn(target.overrides, 'cover');
  const pictures = own ? target.overrides : draft.common;
  return { ...common, ...target.overrides, ...socialCoverFor(pictures, target.account.platform) };
}

/** Keep the 32 MiB draft limit even when many accounts freeze the same set of covers.
 * Only these image slots can be references. Text and the user's other data pass through untouched. */
function mapDraftImages(draft, visit) {
  function copyOf(copy) {
    const next = { ...copy };
    if (Object.hasOwn(next, 'cover')) next.cover = visit(next.cover);
    if (next.covers) next.covers = Object.fromEntries(Object.entries(next.covers).map(([key, url]) => [key, visit(url)]));
    return next;
  }
  return { ...draft, common: copyOf(draft.common), targets: draft.targets.map(t => ({
    ...t, overrides: copyOf(t.overrides), ...(t.beforeCheck && { beforeCheck: copyOf(t.beforeCheck) }),
  })) };
}

export function packSocialDraft(draft) {
  if (!draft?.common || !Array.isArray(draft.targets) || (!draft.common.covers &&
    !draft.targets.some(t => t.overrides?.covers || t.beforeCheck?.covers))) return draft;
  const images = new Map();
  let reused = false;
  const packed = mapDraftImages(draft, value => {
    if (typeof value !== 'string' || !value.startsWith('data:image/jpeg;base64,')) return value;
    if (images.has(value)) reused = true;
    else images.set(value, images.size);
    return images.get(value);
  });
  return reused ? { ...packed, coverPool: [...images.keys()] } : draft;
}

export function unpackSocialDraft(draft) {
  const { coverPool, ...raw } = draft;
  if (coverPool === undefined) return draft;
  if (!Array.isArray(coverPool) || !coverPool.every(v => typeof v === 'string' &&
    v.startsWith('data:image/jpeg;base64,') && v.length <= 440_000)) throw new TypeError('Invalid draft covers');
  return mapDraftImages(raw, value => {
    if (typeof value === 'string') return value;
    if (!Number.isSafeInteger(value) || value < 0 || value >= coverPool.length) throw new TypeError('Invalid draft cover reference');
    return coverPool[value];
  });
}
