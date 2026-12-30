import { fillCreatorPost, listCreatorPosts, readCreatorPost } from './creator-page.mjs';
import { listPage, reportPage } from './douyin-report.mjs';
import { listCards, readCard } from './douyin-cards.mjs';
import { uploadPage } from './douyin-upload.mjs';

const origin = 'https://creator.douyin.com';
export const homeUrl = origin + '/';
export const uploadUrl = homeUrl + 'creator-micro/content/upload';
export const managementUrl = homeUrl + 'creator-micro/content/manage';

export const validId = id => typeof id === 'string' && /^\d{15,20}$/.test(id);

export function postIdOf(link) {
  if (typeof link !== 'string') return null;
  return /^https:\/\/(?:www\.)?douyin\.com\/video\/(\d{15,20})\/?(?:[?#].*)?$/.exec(link)?.[1] ?? null;
}

// Only a dispatched upload may advance to the new-video form, never to edit an existing work.
export function canOperate(address, mode) {
  try {
    const u = new URL(address);
    if (u.origin !== origin || u.protocol !== 'https:' || u.username || u.password) return false;
    if (mode === 'list' || mode === 'report') return /^\/creator-micro\/content\/manage\/?$/.test(u.pathname);
    if (u.hash) return false;
    if (mode === 'upload') return /^\/creator-micro\/content\/upload\/?$/.test(u.pathname) && !u.search;
    if (mode !== 'compose' || !/^\/creator-micro\/content\/(?:publish|post\/video)\/?$/.test(u.pathname)) return false;
    return !u.search || u.search === '?enter_from=publish_page';
  } catch { return false; }
}

const site = {
  origin, canOperate, listPage, reportPage, uploadPage, listCards, readCard, dualCover: true,
  editor: address => canOperate(address, 'compose'), formTimeout: 120_000,
  idKey: 'postId', validId,
  metrics: ['views', 'likes', 'comments', 'shares', 'saves'],
};

export const fillPost = args => fillCreatorPost(args, site);
export const listPosts = args => listCreatorPosts(args, site);
export const readPost = args => readCreatorPost(args, site);
