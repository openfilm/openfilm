import { fillCreatorPost, listCreatorPosts, readCreatorPost } from './creator-page.mjs';
import { postIdOf, profiles } from './social-profiles.mjs';
import { controls } from './social-sites.mjs';
import { profileRoute } from './creator-profile.mjs';
import { composerTitles, metricNames } from './i18n/creator-labels.mjs';
import { uploadPage } from './social-upload.mjs';
import { reportPage } from './social-report.mjs';

function route(profile, address, mode) {
  const reporting = mode === 'list' || mode === 'report';
  if ((!reporting && mode !== 'upload') || typeof address !== 'string' ||
      !/^https:\/\/[a-z0-9.-]+\//.test(address) || /[\\\s]/.test(address) ||
      /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(address.split(/[?#]/)[0])) return false;
  const entry = new URL(reporting ? profile.managementUrl : profile.uploadUrl);
  const url = new URL(address);
  if (url.origin !== entry.origin || url.hash || url.username || url.password || url.port) return false;
  const trim = path => path.replace(/\/$/, '');
  const path = trim(url.pathname);
  // No publish, edit, or reply link can double as the new-post page. Accept
  // only the known redirect from the channel selector and numeric Page IDs.
  if (profile.platform === 'youtube' && /^\/channel\/UC(?:[\w-]{22})?\/videos(?:\/upload)?$/.test(path)) {
    if (!reporting) return url.search === '?d=ud';
    return path.endsWith('/upload') && !url.searchParams.has('d');
  }
  if (path !== trim(entry.pathname)) return false;
  if (profile.platform === 'weixin' && profileRoute(address) === 'blocked') return false;
  if (reporting) return true;
  if (profile.platform === 'facebook' && /^\?asset_id=\d{5,22}$/.test(url.search)) return true;
  return url.search === entry.search;
}

function adapter(profile) {
  const { platform } = profile;
  const canOperate = (address, mode) => {
    try { return route(profile, address, mode); } catch { return false; }
  };
  const site = {
    topOnly: true, dualCover: platform === 'weixin', idKey: 'postId', validId: profile.validId, canOperate, resolveId: postIdOf,
    uploadPage, formTimeout: 45_000, listPage: reportPage, reportPage,
    controls: { ...controls[platform], platform, newPost: composerTitles[platform], metricNames },
    metrics: ['views', 'likes', 'comments', 'shares', 'saves'],
  };
  const uploader = { ...site, origin: new URL(profile.uploadUrl).origin };
  const manager = { ...site, origin: new URL(profile.managementUrl).origin };
  return {
    ...profile, idKey: site.idKey, canOperate,
    login: address => /\/(?:accounts\/login|login|signin|auth|checkpoint|i\/flow\/login)(?:\/|\.html|[?#]|$)/i.test(address),
    fillPost(args) {
      const { input } = args;
      const copy = profile.copyOf(input);
      const requested = { title: !!input.title.trim(), body: !!input.body.trim(), tags: !!input.tags.trim() };
      return fillCreatorPost({ ...args, input: { ...input, ...copy, requested } }, uploader);
    },
    listPosts: args => listCreatorPosts(args, manager),
    readPost: args => readCreatorPost(args, manager),
  };
}

export const adapters = new Map(Object.entries(profiles).map(([id, site]) => [id, adapter(site)]));
