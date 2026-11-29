/**
 * The Community's articles found: the Articles place (its sorts as chips, the most liked or the newest first, one the
 * maintainers picked large, the rest as cards, three across), the card the Community's first page shows them by too,
 * and the row a maker's page lists them in (as Medium's and Substack's author pages do: words to read, the picture at
 * the right). Every article is read from the Community, OpenFilm's own as anyone's.
 */
import * as React from 'react';
import { ChevronDown, Heart, MessageCircle, PenLine } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { useSocial } from '@/lib/community-social';
import { usePublicMaker } from '@/lib/community-profiles';
import { askPublishKind } from '@/lib/community-share';
import { showPluginsLine } from '@/lib/plugins-window';
import { ARTICLE_TYPES, articleAbout, articleEntry, articleMinutes, articleSub, articleTitle, tutorialsApi, useArticles, type ArticleType, type CommunityTutorial } from '@/lib/community-tutorials';
import { useTypeName } from './ArticlePage';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ContextMenu } from '../ContextMenu';
import { CardPicture } from './CardPicture';
import styles from './ArticlesPage.module.css';

const open = (a: CommunityTutorial) => showPluginsLine('tutorials', articleSub(a));

/** Whose an article is, as a card's foot says it: their picture and their name (the verified tick is on profiles only). */
function ArticleBy({ owner }: { owner: string }) {
  const profile = usePublicMaker(owner);
  const official = byOpenFilm(owner);
  return (
    <span className={styles.by}>
      <MakerPicture name={owner} size={20} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={20} />} />
      <span className={styles.byName}>{profile?.displayName || (official ? 'OpenFilm' : makerName(owner))}</span>
    </span>
  );
}

function Likes({ entry }: { entry: string }) {
  const social = useSocial();
  const likes = social.counts[entry]?.likes ?? 0;
  return <span className={styles.likes}><Heart size={13} strokeWidth={2} fill={social.liked.has(entry) ? 'currentColor' : 'none'} aria-hidden />{likes.toLocaleString()}</span>;
}

/* an article the pointer rests on is read ahead, and the editor that draws its blocks fetched, so it opens at once */
function readAhead(article: CommunityTutorial, language: string) {
  void tutorialsApi.read(article.owner, article.name, language).catch(() => {});
  void import('./ArticleBlockEditor').catch(() => {});
}

/** An article as a card: its cover, its sort and how long, its title (two lines at most), whose, its likes. `compact`
 *  (the home's banner): its cover, no taller than `--cover-max` lets it be, and its title on one line. */
export function ArticleCard({ article, compact = false }: { article: CommunityTutorial; compact?: boolean }) {
  const language = useLanguage();
  const t = useT();
  const typeName = useTypeName();
  return (
    <button type="button" className={styles.card} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)}
      data-community-article-card={articleSub(article)} data-compact={compact || undefined}>
      <span className={styles.cover}><CardPicture src={tutorialsApi.cover(article)} look={article.look} /></span>
      {compact ? null : <span className={styles.kicker} data-type={article.type}><b>{typeName(article.type)}</b><span>{t('articles.minutes').replace('{n}', String(articleMinutes(article.length, article.language)))}</span></span>}
      <span className={styles.cardTitle}>{articleTitle(article, language)}</span>
      {compact ? null : <span className={styles.meta}><ArticleBy owner={article.owner} /><Likes entry={articleEntry(article)} /></span>}
    </button>
  );
}

/** An article as a maker's page lists it: its sort, when and how long, its title and two lines of what it is, its likes and comments, its cover at the right. */
export function ArticleRow({ article }: { article: CommunityTutorial }) {
  const language = useLanguage();
  const t = useT();
  const typeName = useTypeName();
  const social = useSocial();
  const entry = articleEntry(article);
  const counts = social.counts[entry];
  return (
    <button type="button" className={styles.row} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)} data-community-article-row={articleSub(article)}>
      <span className={styles.rowWords}>
        <span className={styles.kicker} data-type={article.type}>
          <b>{typeName(article.type)}</b>
          {article.at ? <span>{new Date(article.at).toLocaleDateString(language, { month: 'long', day: 'numeric' })}</span> : null}
          <span>{t('articles.minutes').replace('{n}', String(articleMinutes(article.length, article.language)))}</span>
        </span>
        <span className={styles.rowTitle}>{articleTitle(article, language)}</span>
        <span className={styles.rowAbout}>{articleAbout(article, language)}</span>
        <span className={styles.rowCounts}>
          <Likes entry={entry} />
          <span className={styles.likes}><MessageCircle size={13} aria-hidden />{(counts?.comments ?? 0).toLocaleString()}</span>
        </span>
      </span>
      <span className={styles.rowCover}><CardPicture src={tutorialsApi.cover(article)} look={article.look} /></span>
    </button>
  );
}

type Shown = 'all' | ArticleType | 'official';
type Sort = 'popular' | 'newest';

/** The Articles place. */
export function ArticlesPage() {
  const t = useT();
  const language = useLanguage();
  const typeName = useTypeName();
  const social = useSocial();
  const { articles, failed, retry } = useArticles();
  const [shown, setShown] = React.useState<Shown>('all');
  const [sort, setSort] = React.useState<Sort>('popular');
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const likes = (a: CommunityTutorial) => social.counts[articleEntry(a)]?.likes ?? 0;
  const list = (articles ?? [])
    .filter((a) => shown === 'all' || (shown === 'official' ? byOpenFilm(a.owner) : a.type === shown))
    .sort((a, b) => (sort === 'newest' ? (b.at ?? '').localeCompare(a.at ?? '') : likes(b) - likes(a) || (b.at ?? '').localeCompare(a.at ?? '')));
  /* one large: with enough of them, the first of all as they are ordered */
  const pick = shown === 'all' && list.length >= 4 ? list[0] : undefined;
  const rest = pick ? list.filter((a) => a !== pick) : list;
  /* sorts no article is of yet are not offered */
  const kinds: Shown[] = ['all', ...ARTICLE_TYPES.filter((k) => articles?.some((a) => a.type === k)), ...(articles?.some((a) => byOpenFilm(a.owner)) ? ['official' as const] : [])];
  return (
    <div className={styles.page} data-community-scroll="" data-community-articles="">
      <div className={styles.column}>
        <header className={styles.head}>
          <div>
            <h1>{t('articles.title')}</h1>
            <p>{t('articles.intro')}</p>
          </div>
          <button type="button" className={styles.write} onClick={() => askPublishKind('tutorial')}><PenLine size={15} aria-hidden />{t('articles.write')}</button>
        </header>
        <div className={styles.filters} role="toolbar" aria-label={t('articles.title')}>
          {kinds.map((k) => (
            <button key={k} type="button" className={styles.filter} aria-pressed={shown === k} onClick={() => setShown(k)} data-articles-type={k}>
              {k === 'all' ? t('articles.all') : k === 'official' ? t('articles.official') : typeName(k)}
            </button>
          ))}
          <button type="button" className={styles.sort} aria-haspopup="menu" aria-expanded={Boolean(menu)}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 160, y: r.bottom + 6 }); }}>
            {t(sort === 'popular' ? 'articles.sortPopular' : 'articles.sortNewest')}<ChevronDown size={14} aria-hidden />
          </button>
        </div>

        {articles === null ? (
          failed ? <div className={styles.empty}><p>{t('articles.failed')}</p><button type="button" onClick={retry}>{t('articles.retry')}</button></div>
            : <div className={styles.empty} role="status" aria-busy="true">…</div>
        ) : !list.length ? (
          <div className={styles.empty}><p>{t('articles.empty')}</p></div>
        ) : (
          <>
            {pick ? (
              <button type="button" className={styles.feature} onClick={() => open(pick)} onPointerEnter={() => readAhead(pick, language)} onFocus={() => readAhead(pick, language)} data-community-article-pick={articleSub(pick)}>
                <span className={styles.cover}><CardPicture src={tutorialsApi.cover(pick)} look={pick.look} lazy={false} /></span>
                <span className={styles.featureWords}>
                  <span className={styles.pickWord}>{t('articles.picked')} · {typeName(pick.type)}</span>
                  <span className={styles.featureTitle}>{articleTitle(pick, language)}</span>
                  <span className={styles.featureAbout}>{articleAbout(pick, language)}</span>
                  <span className={styles.meta}>
                    <ArticleBy owner={pick.owner} />
                    <span className={styles.dot}>·</span>
                    <span>{t('articles.minutes').replace('{n}', String(articleMinutes(pick.length, pick.language)))}</span>
                    <Likes entry={articleEntry(pick)} />
                  </span>
                </span>
              </button>
            ) : null}
            <div className={styles.grid}>{rest.map((a) => <ArticleCard key={articleSub(a)} article={a} />)}</div>
          </>
        )}
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={(['popular', 'newest'] as const).map((s) => ({
          id: s, label: t(s === 'popular' ? 'articles.sortPopular' : 'articles.sortNewest'), checked: sort === s, onSelect: () => setSort(s),
        }))} />
      ) : null}
    </div>
  );
}
