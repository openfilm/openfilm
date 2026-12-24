import { listCards, readCard } from './xiaohongshu-cards.mjs';
import { fillCreatorPost, listCreatorPosts, readCreatorPost } from './creator-page.mjs';
import { uploadPage } from './xiaohongshu-upload.mjs';
import { notePage } from './xiaohongshu-report.mjs';

const origin = 'https://creator.xiaohongshu.com';
export const homeUrl = origin + '/';
export const uploadUrl = homeUrl + 'publish/publish';
export const managementUrl = homeUrl + 'new/note-manager';
export const validId = id => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id);

export function postIdOf(link) {
  if (typeof link !== 'string') return null;
  return /^https:\/\/(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/([0-9a-f]{24})\/?(?:[?#].*)?$/.exec(link)?.[1] ?? null;
}

export function canOperate(address, mode) {
  try {
    const u = new URL(address);
    if (u.origin !== origin || u.protocol !== 'https:' || u.username || u.password || u.hash) return false;
    if (mode === 'list' || mode === 'report') return /^\/new\/note-manager\/?$/.test(u.pathname);
    return mode === 'upload' && /^\/publish\/publish\/?$/.test(u.pathname) && !u.search;
  } catch { return false; }
}

const site = {
  origin, canOperate, listCards, readCard, listPage: notePage, reportPage: notePage, uploadPage,
  formTimeout: 120_000, hoverCover: true, coverHistory: true,
  idKey: 'postId', validId, metrics: ['views', 'likes', 'comments', 'shares', 'saves'],
};

export const fillPost = args => fillCreatorPost(args, site);
export const listPosts = args => listCreatorPosts(args, site);
export const readPost = args => readCreatorPost(args, site);
