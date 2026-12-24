import { fillCreatorPost, listCreatorPosts, readCreatorPost } from './creator-page.mjs';
import { uploadPage } from './bilibili-upload.mjs';
import { listPage, reportPage } from './bilibili-report.mjs';

export const uploadUrl = 'https://member.bilibili.com/platform/upload/video/frame';

function member(address) {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && url.host === 'member.bilibili.com' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function canOperate(address, mode) {
  const url = member(address);
  if (!url) return false;
  if (mode === 'list') return /^\/platform\/upload-manager\/article\/?$/.test(url.pathname);
  if (mode === 'report') return /^\/platform\/(?:upload-manager\/article|data-up\/video(?:\/dataCenter\/video)?)\/?$/.test(url.pathname);
  if (mode !== 'upload' || !/^\/platform\/upload\/video(?:\/frame)?\/?$/.test(url.pathname)) return false;
  const params = new URLSearchParams(url.searchParams);
  for (const [key, value] of new URLSearchParams(url.hash.slice(1).replace(/^.*?\?/, ''))) params.append(key, value);
  for (const [key, value] of params) {
    if (/^(?:bvid|aid|archive_?id|draft_?id)$/i.test(key) || (/^type$/i.test(key) && /^edit$/i.test(value))) return false;
  }
  return true;
}

const site = {
  origin: 'https://member.bilibili.com', canOperate, uploadPage, listPage, reportPage,
  idKey: 'bvid', validId: id => typeof id === 'string' && /^BV[a-zA-Z0-9]{10}$/.test(id),
  metrics: ['views', 'likes', 'comments', 'shares', 'saves', 'coins', 'danmaku'],
};

export const fillPost = args => fillCreatorPost(args, site);
export const listPosts = args => listCreatorPosts(args, site);
export const readPost = args => readCreatorPost(args, site);
