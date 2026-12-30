import type { CreatorProfile, HostSocialVideo } from '../../../lib/host.ts'
import type { Observation } from './metrics.ts'
import type { Ratio } from './coverImage.ts'
import { composeCopy, creatorPages, postIdOf, profiles, socialCopyFor } from 'openfilm/kernel/social-profiles'
import { platformLabel } from '../../../i18n/social.ts'
export { platformLabel }

const international = ['youtube', 'tiktok', 'instagram', 'facebook', 'threads', 'x', 'linkedin', 'pinterest'] as const
export const platforms = ['douyin', 'xiaohongshu', 'bilibili', 'weixin', 'kuaishou', ...international] as const
export type Platform = typeof platforms[number]
export const overseas: readonly Platform[] = international

export const creatorPlatforms = ['bilibili', 'douyin', 'xiaohongshu', 'weixin', 'kuaishou', ...international] as const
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
  if (platform === 'bilibili') return /^BV[0-9A-Za-z]{10}$/.test(id)
  return profiles[platform]?.validId(id) ?? false
}

export interface Account {
  id: string
  platform: Platform
  label: string
  /** Only the account directory holds profile data. Work and report snapshots keep a short label. */
  profile?: CreatorProfile & { subject?: string; note?: string; number: number }
}

export function accountRef({ id, platform, label }: Account): Account {
  return { id, platform, label }
}

export function isSavedAccount(a: Account) {
  return a.id !== a.platform
}

export type CoverSlot = Ratio | 'original'
export interface CoverSet {
  cover: string
  coverRatio?: CoverSlot
  covers?: Partial<Record<CoverSlot, string>>
}

export interface Copy extends CoverSet {
  title: string
  body: string
  tags: string
  time: string
}

export interface Source extends HostSocialVideo {
  projectId?: string
  jobId?: string
  finishedAt?: number
}

export interface Target {
  account: Account
  removed?: boolean
  selected: boolean
  /** Absent on older drafts and while using the original export. */
  video?: Source
  placement?: 'shorts' | 'feed'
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
  /** Additional exports available in this draft, including currently unused versions. */
  videos?: Source[]
  common: Copy
  targets: Target[]
  createdAt: number
  updatedAt: number
  revision: number
}

export function copyFor(draft: Draft, target: Target): Copy {
  return socialCopyFor(draft, target)
}

export const sites = Object.fromEntries(platforms.map(platform => {
  const { homeUrl, uploadPath } = creatorPages[platform]
  return [platform, [homeUrl, uploadPath] as const]
})) as Record<Platform, readonly [string, string]>

export function reportsUrl(platform: Platform): string {
  return creatorPages[platform].managementUrl
}

export function captionFor(platform: Platform, copy: Copy): string {
  const text = platform === 'bilibili' || platform === 'douyin' || platform === 'xiaohongshu'
    ? composeCopy(copy) : profiles[platform].copyOf(copy)
  return [text.title, text.body].filter(Boolean).join('\n\n')
}

// These sites previously allowed recording a manually shared link with no readable ID.
const manualDomains = {
  douyin: ['douyin.com'],
  xiaohongshu: ['xiaohongshu.com', 'xhslink.com'],
  bilibili: ['bilibili.com', 'b23.tv'],
  weixin: ['weixin.qq.com'],
  kuaishou: ['kuaishou.com'],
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
  if (platform !== 'douyin' && platform !== 'bilibili') {
    const id = validPostId(platform, value) ? value : postIdOf(platform, value)
    return id ? profiles[platform].postUrl(id) : value
  }
  if (!validPostId(platform, value)) return value
  return platform === 'douyin' ? 'https://www.douyin.com/video/' + value : 'https://www.bilibili.com/video/' + value + '/'
}

export function validLink(platform: Platform, link: string) {
  if (!Object.hasOwn(manualDomains, platform)) return !!postIdOf(platform, link)
  try {
    const url = new URL(link)
    const hosts: readonly string[] = manualDomains[platform as keyof typeof manualDomains]
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      url.pathname !== '/' && hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))
  } catch {
    return false
  }
}

export function emptyTarget(account: Account): Target {
  return { account: accountRef(account), selected: false, overrides: {}, status: 'draft', link: '', observations: [] }
}

/** Expand older stores in memory. The next intentional edit persists the additional defaults. */
export function withDefaultAccounts(accounts: Account[]): Account[] {
  const existing = new Set(accounts.map(account => account.id))
  return [...accounts, ...platforms.filter(platform => !existing.has(platform)).map(platform => ({ platform, id: platform, label: '' }))]
}

export function createDraft(source: Source, accounts: Account[]): Draft {
  const title = source.name.replace(/\.(mp4|mov|m4v|webm|mkv|avi)$/i, '')
  return {
    id: crypto.randomUUID(), source, common: { title, body: '', tags: '', cover: '', time: '' },
    targets: accounts.map(emptyTarget), createdAt: Date.now(), updatedAt: Date.now(), revision: 0,
  }
}

export function sameFile(a: Source, b: Pick<Source, 'bytes' | 'modified' | 'stamp'>) {
  return a.bytes === b.bytes && a.modified === b.modified && (!Object.hasOwn(a, 'stamp') || !!a.stamp && a.stamp === b.stamp)
}

/** Keep draft edits and submitted receipts, without reselecting a removed destination. */
export function withAccounts(draft: Draft, accounts: Account[]): Draft {
  const keep = draft.targets.flatMap(t => {
    const account = accounts.find(a => a.id === t.account.id && a.platform === t.account.platform)
    if (account) return [t.status === 'draft' && t.account.label !== account.label ? { ...t, account: accountRef(account) } : t]
    // Never reassign a deleted destination by display name. Retain work and any in-flight receipt.
    if (t.status !== 'draft' || (t.removed && !t.selected)) return [t]
    return t.selected || t.video || t.placement || t.observations.length || Object.keys(t.overrides).length ? [{ ...t, selected: false, removed: true }] : []
  })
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
