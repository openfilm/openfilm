/**
 * The article a film goes with (lib/film-readme), as a card: its cover, 文章, its title, who wrote it and when; the
 * whole card opens it. On a film's page over its 说明, and on the publish page where it is picked (× takes it off).
 */
import * as React from 'react';
import { ChevronRight, FileText, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { articleSub, articleTitle, tutorialsApi, useTutorialIndex } from '@/lib/community-tutorials';
import { usePublicMaker } from '@/lib/community-profiles';
import { makerName } from '@/lib/library';
import { showPluginsLine } from '@/lib/plugins-window';
import type { ReadmePost } from '@/lib/film-readme';
import styles from './FilmPublishParts.module.css';

export function PostLinkCard({ post, onRemove, data }: { post: Pick<ReadmePost, 'owner' | 'name' | 'title'>; onRemove?: () => void; data?: string }) {
  const t = useT();
  const language = useLanguage();
  const { articles } = useTutorialIndex();
  const listed = React.useMemo(() => (articles ?? []).find((a) => a.owner.toLowerCase() === post.owner.toLowerCase() && a.name === post.name) ?? null, [articles, post.owner, post.name]);
  const maker = usePublicMaker(post.owner);
  const title = listed ? articleTitle(listed, language) : post.title || post.name;
  const by = maker?.displayName || makerName(post.owner);
  const when = listed?.at ? new Date(listed.at).toLocaleDateString(language, { dateStyle: 'medium' }) : null;
  return (
    <div className={styles.postLink} data-film-article={data ?? `${post.owner}/${post.name}`}>
      <button type="button" className={styles.postLinkOpen} onClick={() => showPluginsLine('tutorials', articleSub(post))}>
        <span className={styles.postLinkCover}>
          {listed ? <img src={tutorialsApi.cover(listed)} alt="" loading="lazy" /> : <FileText size={20} aria-hidden />}
        </span>
        <span className={styles.postLinkWords}>
          <em><FileText size={12} aria-hidden />{t('filmPublish.articleKind')}</em>
          <b>{title}</b>
          <small>{[by, when].filter(Boolean).join(' · ')}</small>
        </span>
        <ChevronRight size={18} className={styles.postLinkGo} aria-hidden />
      </button>
      {onRemove ? (
        <button type="button" className={styles.postLinkRemove} onClick={onRemove} aria-label={t('filmPublish.articleUnlink')} title={t('filmPublish.articleUnlink')} data-film-article-unlink="">
          <X size={15} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
