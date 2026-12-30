/**
 * The community's kinds: one open list, shown once (the window's side, a card's foot, a filter). Code kinds, as the
 * agents' apps name them (a plugin: a workbench, a connection to a service, or both; a skill), land where they are used
 * outside the library; the library's own kinds (templates, text,
 * stickers…) land in its tabs and share their marks, so a sticker looks the same in the library and here. A new kind is
 * one more entry. See internal/community.md.
 */
import { Clapperboard, FileText, type LucideIcon, Shapes } from 'lucide-react';
import type { LibraryCategory } from '../lib/library';
import { TOOL_ICONS } from './tool-kind-icons';
import { CategoryIcon } from './library/icons';

export type CodeKind = 'plugins' | 'skills';
/** The library's kinds, its media (footage, pictures, sounds of any kind, packed) among them */
export type AssetKind = LibraryCategory | 'media';
export type FeatureKind = CodeKind | AssetKind;
export const CODE_KINDS: readonly CodeKind[] = ['plugins', 'skills'];
/** The library's kinds, in the order its tabs show them: the media first, as the library's first tab. */
export const ASSET_KINDS: readonly AssetKind[] = ['media', 'template', 'text', 'sticker', 'effect', 'transition', 'filter', 'sound', 'music'];
export const FEATURE_KINDS: readonly FeatureKind[] = [...CODE_KINDS, ...ASSET_KINDS];
export const isCodeKind = (kind: FeatureKind): kind is CodeKind => (CODE_KINDS as readonly string[]).includes(kind);

/** A skill's mark, wherever one is drawn: the Library's side, the Community, a skill's tile, the publish menus (the
 *  desktop chat draws the same, apps/desktop/chat PromptPill). One mark, so no place draws skills its own way (River,
 *  2026-12-04: the chat and the Community had a mark the Library did not). */
export const SKILL_ICON = TOOL_ICONS.skill;
export const CONNECTOR_ICON = TOOL_ICONS.connector;
/**
 * The other sorts' marks, wherever one is named (Publish, the creator studio, the guide, a profile's cards), as the
 * Community's first page draws its chips (River, 2026-12-05: 图标也需要对齐首页上的图标): a film, a plugin, the assets.
 * An article, what Publish writes, is marked as its cards mark it (ArticlesPage ArticleMark); the posts as a place keep
 * their chip's own.
 */
export const FILM_ICON: LucideIcon = Clapperboard;
export const ARTICLE_ICON: LucideIcon = FileText;
export const PLUGIN_ICON = TOOL_ICONS.plugin;
/** The assets' mark: the library's media (its first tab), as the Community's chip for 素材 draws it. */
export function AssetsIcon({ size = 18 }: { size?: number; strokeWidth?: number; className?: string }) {
  return <CategoryIcon id="media" on={false} size={size} />;
}
const CODE_ICONS: Record<CodeKind, LucideIcon> = { plugins: PLUGIN_ICON, skills: SKILL_ICON };
/** The community's own mark (the chat's button, the OpenFilm menu): things of many kinds that people make. */
export const COMMUNITY_ICON: LucideIcon = Shapes;

/** A kind's mark, at a size. */
export function KindIcon({ kind, size = 18 }: { kind: FeatureKind; size?: number }) {
  if (isCodeKind(kind)) { const Mark = CODE_ICONS[kind]; return <Mark size={size} strokeWidth={1.75} aria-hidden />; }
  return <CategoryIcon id={kind} on={false} size={size} />;
}
