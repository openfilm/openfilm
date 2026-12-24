import type { Observation } from './metrics.ts'
import { platformLabel } from '../../../i18n/social.ts'
export { platformLabel }

export const platforms = ['douyin', 'xiaohongshu', 'bilibili', 'weixin', 'kuaishou'] as const
export type Platform = typeof platforms[number]

export const creatorPlatforms = ['bilibili', 'douyin', 'xiaohongshu'] as const
export type CreatorPlatform = typeof creatorPlatforms[number]

export function supportsCreator(platform: Platform): platform is CreatorPlatform {
  return creatorPlatforms.some(p => p === platform)
}

// Older hosts use the absence of a platform selector for Bilibili.
export function creatorRoute(platform: Platform) {
  return supportsCreator(platform) && platform !== 'bilibili' ? { platform } as const : {}
}

export function validPostId(platform: Platform, id: unknown): id is string {
  if (typeof id !== 'string') return false
  if (platform === 'xiaohongshu') return /^[0-9a-f]{24}$/.test(id)
  if (platform === 'douyin') return /^[0-9]{15,20}$/.test(id)
  return platform === 'bilibili' && /^BV[0-9A-Za-z]{10}$/.test(id)
}

export interface Account {
  id: string
  platform: Platform
  label: string
}

export interface Copy {
  title: string
  body: string
  tags: string
  cover: string
  time: string
}

export interface Source {
  path: string
  name: string
  bytes: number
  modified: number
  duration: number
  projectId?: string
  jobId?: string
  finishedAt?: number
}

export interface Target {
  account: Account
  selected: boolean
  overrides: Partial<Copy>
  beforeCheck?: Partial<Copy>
  assisted?: boolean
  handoff?: { id: string; startedAt: number; status: 'checking' | 'partial' | 'prepared'; fields?: Record<string, string> }
  recordedAt?: number
  status: 'draft' | 'checking' | 'submitted' | 'live' | 'scheduled'
  link: string
  observations: Observation[]
}

export interface Draft {
  id: string
  source: Source
  common: Copy
  targets: Target[]
  createdAt: number
  updatedAt: number
  revision: number
}

export function copyFor(draft: Draft, target: Target): Copy {
  return { ...draft.common, ...target.overrides }
}

export const sites = {
  douyin: ['https://creator.douyin.com/', 'creator-micro/content/upload', 'douyin.com'],
  xiaohongshu: ['https://creator.xiaohongshu.com/', 'publish/publish', 'xiaohongshu.com', 'xhslink.com'],
  bilibili: ['https://member.bilibili.com/', 'platform/upload/video/frame', 'bilibili.com', 'b23.tv'],
  weixin: ['https://channels.weixin.qq.com/', 'platform/post/create', 'weixin.qq.com'],
  kuaishou: ['https://cp.kuaishou.com/', 'article/publish/video', 'kuaishou.com'],
} as const

export function noteId(link: string) {
  return /^https:\/\/(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/([0-9a-f]{24})\/?(?:[?#].*)?$/.exec(link)?.[1]
}

/** Let the creator paste the ID shown in the dashboard without looking up a public URL. */
export function postLink(platform: Platform, input: string) {
  const value = input.trim()
  if (platform === 'xiaohongshu') {
    // A shared note URL may include transient access and attribution parameters.
    const id = validPostId(platform, value) ? value : noteId(value)
    return id ? 'https://www.xiaohongshu.com/explore/' + id : value
  }
  if (!validPostId(platform, value)) return value
  return platform === 'douyin' ? 'https://www.douyin.com/video/' + value : 'https://www.bilibili.com/video/' + value + '/'
}

export function validLink(platform: Platform, link: string) {
  try {
    const url = new URL(link)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      url.pathname !== '/' && sites[platform].slice(2).some(host => url.hostname === host || url.hostname.endsWith('.' + host))
  } catch {
    return false
  }
}

export function emptyTarget(account: Account): Target {
  return { account, selected: false, overrides: {}, status: 'draft', link: '', observations: [] }
}

export function createDraft(source: Source, accounts: Account[]): Draft {
  const title = source.name.replace(/\.(mp4|mov|m4v|webm|mkv|avi)$/i, '')
  return {
    id: crypto.randomUUID(), source, common: { title, body: '', tags: '', cover: '', time: '' },
    targets: accounts.map(emptyTarget), createdAt: Date.now(), updatedAt: Date.now(), revision: 0,
  }
}

export function sameFile(a: Source, b: Pick<Source, 'bytes' | 'modified'>) {
  return a.bytes === b.bytes && a.modified === b.modified
}

/** New aliases are available to existing drafts. Preserve selected or completed tasks even if an alias was removed. */
export function withAccounts(draft: Draft, accounts: Account[]): Draft {
  const keep = draft.targets.filter(t => t.selected || accounts.some(a => a.id === t.account.id))
  return { ...draft, targets: [...keep, ...accounts.filter(a => !keep.some(t => t.account.id === a.id)).map(emptyTarget)] }
}

export function reviewable(copy: Copy, now = Date.now()) {
  return Boolean(copy.title.trim() || copy.body.trim()) && (!copy.time || Date.parse(copy.time) > now)
}

export function changeStatus(draft: Draft, id: string, status: Target['status'], link = ''): Draft {
  const target = draft.targets.find(t => t.account.id === id && t.selected)
  if (!target || (link && !validLink(target.account.platform, link))) return draft
  const copy = copyFor(draft, target)
  const from = target.status
  // Opening a site cannot say that a video went live. Only allow a retry after an explicit negative check.
  if (status === 'live' ||
    (status === 'checking' && (from !== 'draft' || !reviewable(copy))) ||
    (status === 'draft' && from !== 'checking') ||
    (status === 'scheduled' && (!['checking', 'scheduled'].includes(from) || !copy.time)) ||
    (status === 'submitted' && !['checking', 'submitted', 'scheduled'].includes(from)) ||
    (target.observations.length && target.link && link !== target.link)) return draft
  const overrides = status === 'draft' ? target.beforeCheck ?? {} : copy
  const changed: Target = { ...target, overrides, status, link }
  if (status === 'draft') {
    delete changed.assisted
    delete changed.handoff
  }
  if (status === 'checking') changed.beforeCheck = target.overrides
  else delete changed.beforeCheck
  if (status === 'submitted' || status === 'scheduled') changed.recordedAt = from === status ? target.recordedAt : Date.now()
  return { ...draft, targets: draft.targets.map(t => t === target ? changed : t) }
}

export function counts(targets: Target[]) {
  const selected = targets.filter(t => t.selected)
  const pending = selected.filter(t => t.status === 'draft' || t.status === 'checking')
  return { selected: selected.length, pending: pending.length, recorded: selected.length - pending.length,
    platforms: new Set(selected.map(t => t.account.platform)).size }
}
