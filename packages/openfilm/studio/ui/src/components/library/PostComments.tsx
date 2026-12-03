/**
 * What people said on a post, as Reddit's threads are: "Join the conversation" (a pill that opens into the box to
 * write in), Sort by Best, Top, New or Old, then the comments, each with its answers under it and theirs (eight deep in
 * all, lib/community-social, the Community's COMMUNITY_COMMENT_DEPTH). A comment: its author's picture, name (Author
 * when it is the post's) and when; its words; like, Reply and ⋯ (delete one's own, report another's). Its thread line
 * runs down from its picture to its answers, each joined to it by a curve; pressing the line folds the comment and
 * everything under it to one row, and pressing that row opens it again. Answers past the first six of a comment wait
 * behind "n more replies".
 *
 * Writing needs the person signed in with a Community name; pressed without, the sign-in window asks first
 * (lib/sign-in-gate), and the box opens once they are. A service of before gives one level of answers and no likes.
 */
import * as React from 'react';
import { ChevronDown, Ellipsis, Flag, Heart, Languages, Loader2, MessageCircle, Plus, Trash2, X } from 'lucide-react';
import { translateLines, TranslateError } from '@/lib/community-tutorials';
import { createPortal } from 'react-dom';
import { useLanguage, useT } from '@/i18n';
import { languageName, useTranslateTo } from '@/lib/translate-to';
import { commentsApi, useSocial, type CommunityComment } from '@/lib/community-social';
import { useCommunityService } from '@/lib/community-service';
import { refreshOwnProfile, useOwnProfileSeen } from '@/lib/community-profiles';
import { askedToSignIn, askSignIn, requireAccount } from '@/lib/sign-in-gate';
import { showPluginsLine } from '@/lib/plugins-window';
import { ago, useSocialSaid } from './CommunitySocial';
import { MakerMark } from './CommunityHome';
import { ReportDialog } from './ReportDialog';
import { ContextMenu } from '../ContextMenu';
import { ArticleBody, parseDoc } from './Article';
import { CommentBox } from './CommentBox';
import styles from './PostComments.module.css';

/** How deep answers go (the Community's COMMUNITY_COMMENT_DEPTH). */
const DEPTH = 8;
/** Answers a comment shows before "n more replies". */
const SHOWN_REPLIES = 6;

type CommentSort = 'best' | 'top' | 'new' | 'old';
const SORTS: readonly CommentSort[] = ['best', 'top', 'new', 'old'];

/* every answer under a comment, theirs too */
const answersIn = (c: CommunityComment): number => (c.replies ?? []).reduce((n, r) => n + 1 + answersIn(r), 0);
const at = (c: CommunityComment) => Date.parse(c.createdAt) || 0;
/* comments in an order, their answers in the same */
function sorted(list: readonly CommunityComment[], sort: CommentSort, likes: (c: CommunityComment) => number): CommunityComment[] {
  const order = sort === 'new' ? (a: CommunityComment, b: CommunityComment) => at(b) - at(a)
    : sort === 'old' ? (a: CommunityComment, b: CommunityComment) => at(a) - at(b)
      : sort === 'top' ? (a: CommunityComment, b: CommunityComment) => likes(b) - likes(a) || at(a) - at(b)
        : (a: CommunityComment, b: CommunityComment) => likes(b) - likes(a) || answersIn(b) - answersIn(a) || at(b) - at(a);
  return [...list].sort(order).map((c) => ({ ...c, replies: sorted(c.replies ?? [], sort, likes) }));
}

interface ThreadProps {
  comment: CommunityComment; depth: number; entry: string; op: string; me: string | null; locked: boolean;
  liked: ReadonlySet<string>; likes: (c: CommunityComment) => number;
  onLike: (c: CommunityComment) => void; onPost: (body: string, parent?: string, pictures?: string[]) => Promise<boolean>; onRemove: (id: string) => void;
  folded: ReadonlySet<string>; onFold: (id: string) => void;
  /** a picture of a comment opened large */
  onPicture: (url: string) => void;
  /** comments put in the person's language (their words translated; busy while it is; the original shown again) */
  translations: Readonly<Record<string, { text?: string; busy?: boolean; original?: boolean }>>;
  onTranslate: (c: CommunityComment, original?: boolean) => void;
}

/** One comment and its thread. */
function Thread(p: ThreadProps) {
  const { comment: c, depth } = p;
  const t = useT();
  const language = useLanguage();
  const { target: translateTo } = useTranslateTo();
  const [replying, setReplying] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const who = c.author;
  const name = who.displayName || who.name;
  const mine = Boolean(p.me && who.name === p.me);
  const isOp = Boolean(who.name && who.name.toLowerCase() === p.op.toLowerCase());
  const replies = c.replies ?? [];
  const folded = p.folded.has(c.id);
  const toAuthor = () => { if (who.name) showPluginsLine(`author:${who.name}`); };
  const picture = c.removed ? <span className={styles.gone} aria-hidden />
    : who.avatar ? <img src={who.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={who.name} size={depth ? 24 : 28} />;
  const meta = (
    <div className={styles.meta}>
      {c.removed ? <span className={styles.removedName}>{t('social.removed')}</span>
        : folded ? <span className={styles.name}>{name}</span> : <button type="button" className={styles.name} onClick={toAuthor}>{name}</button>}
      {isOp && !c.removed ? <span className={styles.op} title={t('postComments.opTip')}>{t('postComments.op')}</span> : null}
      <span aria-hidden>·</span>
      <time dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString(language)}>{ago(c.createdAt, language)}</time>
      {folded && replies.length ? <span className={styles.foldCount}>{t('postComments.foldedReplies').replace('{n}', String(answersIn(c)))}</span> : null}
    </div>
  );
  if (folded) {
    return (
      <div className={styles.comment} data-depth={depth} data-folded="" data-comment={c.id}>
        <button type="button" className={styles.unfold} onClick={() => p.onFold(c.id)} aria-label={t('postComments.expand')} title={t('postComments.expand')}><Plus size={14} aria-hidden /></button>
        <button type="button" className={styles.foldedRow} onClick={() => p.onFold(c.id)}>{meta}</button>
      </div>
    );
  }
  const shown = all ? replies : replies.slice(0, SHOWN_REPLIES);
  /* its words in the person's language, when they asked for that */
  const said = p.translations[c.id];
  const shownText = said?.text && !said.original ? said.text : null;
  const liked = p.liked.has(c.id);
  const reply = () => (p.locked ? askSignIn('comment', { then: () => setReplying(true) }) : setReplying(true));
  return (
    <div className={styles.comment} data-depth={depth} data-comment={c.id}>
      <button type="button" className={styles.picture} onClick={toAuthor} aria-label={name || undefined} tabIndex={c.removed ? -1 : 0}>{picture}</button>
      {meta}
      {/* its thread line: pressing it folds the comment and its answers */}
      <button type="button" className={styles.line} onClick={() => p.onFold(c.id)} aria-label={t('postComments.collapse')} title={t('postComments.collapse')} data-comment-line="" />
      <div className={styles.content}>
        {c.removed ? <p className={styles.removedBody}>{t('social.removed')}</p> : (
          <>
            {c.body ? <div className={styles.body}><ArticleBody blocks={parseDoc(shownText ?? c.body, { lines: true }).blocks} /></div> : null}
            {said?.busy ? <p className={styles.translatedLine}><Loader2 size={12} className={styles.spin} aria-hidden />{t('articles.translatingComment')}</p>
              : said?.text ? (
                <p className={styles.translatedLine}><Languages size={12} aria-hidden />{said.original ? null : t('articles.translatedBy')}
                  <button type="button" onClick={() => p.onTranslate(c, !said.original)}>{t(said.original ? 'articles.showTranslation' : 'articles.showOriginal')}</button></p>
              ) : null}
            {c.pictures?.length ? (
              <div className={styles.pictures} data-count={Math.min(c.pictures.length, 4)}>
                {c.pictures.map((url) => <button key={url} type="button" onClick={() => p.onPicture(url)} data-comment-picture-shown=""><img src={url} alt="" loading="lazy" /></button>)}
              </div>
            ) : null}
          </>
        )}
        {c.removed ? null : (
          <div className={styles.acts}>
            <button type="button" className={`${styles.act} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => p.onLike(c)}
              aria-label={t(liked ? 'social.liked' : 'social.like')} data-comment-like={liked ? 'on' : 'off'}>
              <Heart size={15} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{p.likes(c) ? p.likes(c).toLocaleString(language) : null}
            </button>
            {depth + 1 < DEPTH ? <button type="button" className={styles.act} onClick={reply} data-comment-reply=""><MessageCircle size={15} aria-hidden />{t('social.reply')}</button> : null}
            <button type="button" className={`${styles.act} ${styles.more}`} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 4 }); }}><Ellipsis size={15} aria-hidden /></button>
          </div>
        )}
        {replying ? (
          <CommentBox reply={who.name} placeholder={t('postComments.replyPlaceholder')} onCancel={() => setReplying(false)}
            onPost={async (body) => { const ok = await p.onPost(body, c.id); if (ok) setReplying(false); return ok; }} />
        ) : null}
      </div>
      {shown.length ? (
        <div className={styles.replies}>
          {shown.map((r) => <div key={r.id} className={styles.child}><Thread {...p} comment={r} depth={depth + 1} /></div>)}
          {replies.length > shown.length ? (
            <div className={styles.child}>
              <button type="button" className={styles.moreReplies} onClick={() => setAll(true)}><ChevronDown size={14} aria-hidden />{t('postComments.moreReplies').replace('{n}', String(replies.length - shown.length))}</button>
            </div>
          ) : null}
        </div>
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          ...(c.body && !said?.text ? [{ id: 'translate', label: t('articles.translateTo').replace('{lang}', languageName(translateTo, language)), icon: <Languages size={16} aria-hidden />, onSelect: () => p.onTranslate(c) }] : []),
          mine ? { id: 'delete', label: t('social.delete'), icon: <Trash2 size={16} aria-hidden />, danger: true, onSelect: () => p.onRemove(c.id) }
            : { id: 'report', label: t('social.report'), icon: <Flag size={16} aria-hidden />, onSelect: () => { if (requireAccount('report', () => setReporting(true))) setReporting(true); } },
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={p.entry} comment={c.id} onClose={() => setReporting(false)} /> : null}
    </div>
  );
}

/** A post's comments. `op`: whose the post is (their comments say Author). */
export function PostComments({ entry, op }: { entry: string; op: string }) {
  const t = useT();
  const said = useSocialSaid();
  const service = useCommunityService();
  const seen = useOwnProfileSeen();
  React.useEffect(() => { void refreshOwnProfile(); }, []);
  const me = seen?.profile?.name ?? null;
  const locked = !(seen?.signedIn && me);
  /* its comments as last read here, shown at once while they are read anew; how many the cards say it has, till then */
  const [list, setList] = React.useState<CommunityComment[] | null>(() => commentsApi.kept(entry)?.comments ?? null);
  const [count, setCount] = React.useState(() => commentsApi.kept(entry)?.count ?? 0);
  const expected = useSocial().counts[entry]?.comments;
  const [liked, setLiked] = React.useState<Set<string>>(new Set());
  /* likes changed here, ahead of the next read */
  const [own, setOwn] = React.useState<Record<string, number>>({});
  const [sort, setSort] = React.useState<CommentSort>('best');
  const [sortMenu, setSortMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [writing, setWriting] = React.useState(false);
  const [folded, setFolded] = React.useState<Set<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  /* a comment's picture shown large over the page */
  const [viewing, setViewing] = React.useState<string | null>(null);
  /* comments translated on asking, by the person's own agent (Settings › Services › Translate), into their own
     language (Translate to) */
  const { target: translateTo } = useTranslateTo();
  const [translations, setTranslations] = React.useState<Record<string, { text?: string; busy?: boolean; original?: boolean }>>({});
  /* another language chosen: what was put in the one before is not shown as this one's */
  React.useEffect(() => { setTranslations({}); }, [translateTo]);
  const translate = (c: CommunityComment, original?: boolean) => {
    const had = translations[c.id];
    if (had?.text) { setTranslations((now) => ({ ...now, [c.id]: { ...had, original: Boolean(original) } })); return; }
    setTranslations((now) => ({ ...now, [c.id]: { busy: true } }));
    void translateLines([c.body], translateTo).then(
      ([text]) => setTranslations((now) => ({ ...now, [c.id]: { text: text ?? c.body } })),
      (e: unknown) => {
        setTranslations((now) => { const next = { ...now }; delete next[c.id]; return next; });
        setError(e instanceof TranslateError && e.code === 'no-translator' ? t('articles.translateNoAgent') : t('articles.translateFailed'));
      },
    );
  };
  React.useEffect(() => {
    if (!viewing) return undefined;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setViewing(null); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [viewing]);
  /* the latest read only: one answering after a newer one began (said something meanwhile) is dropped */
  const asked = React.useRef(0);
  const read = React.useCallback(() => {
    const n = ++asked.current;
    return commentsApi.list(entry).then((r) => { if (n !== asked.current) return; setList(r.comments); setCount(r.count); setOwn({}); },
      () => { if (n === asked.current) setList((now) => now ?? []); });
  }, [entry]);
  React.useEffect(() => { void read(); }, [read]);
  React.useEffect(() => { if (me) void commentsApi.liked(entry).then((ids) => setLiked(new Set(ids))); else setLiked(new Set()); }, [entry, me]);
  const likes = React.useCallback((c: CommunityComment) => own[c.id] ?? c.likes ?? 0, [own]);
  const post = async (body: string, parent?: string, pictures: string[] = []) => {
    setError(null);
    try { await commentsApi.add(entry, body, parent, pictures); await read(); return true; } catch (e) {
      if (!askedToSignIn(e, 'comment')) setError(said(e));
      return false;
    }
  };
  const remove = (id: string) => { setError(null); void commentsApi.remove(entry, id).then(read, (e: unknown) => setError(said(e))); };
  const like = (c: CommunityComment) => {
    const run = () => {
      const on = !liked.has(c.id);
      const before = likes(c);
      const set = (yes: boolean, n: number) => { setLiked((now) => { const next = new Set(now); if (yes) next.add(c.id); else next.delete(c.id); return next; }); setOwn((now) => ({ ...now, [c.id]: n })); };
      set(on, Math.max(0, before + (on ? 1 : -1)));
      void commentsApi.like(c.id, on).then((r) => set(r.liked, r.likes), (e: unknown) => { set(!on, before); if (!askedToSignIn(e, 'like')) setError(said(e)); });
    };
    if (requireAccount('like', run)) run();
  };
  const fold = (id: string) => setFolded((now) => { const next = new Set(now); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const open = () => (locked ? askSignIn('comment', { then: () => setWriting(true) }) : setWriting(true));
  const shown = React.useMemo(() => (list ? sorted(list, sort, likes) : null), [list, sort, likes]);
  if (service === 'unavailable') return null;
  return (
    <section id={`comments-${entry}`} className={styles.section} data-comments={entry} data-post-comments="">
      {writing ? <CommentBox placeholder={t('postComments.join')} onCancel={() => setWriting(false)} onPost={async (body) => { const ok = await post(body); if (ok) setWriting(false); return ok; }} />
        : <button type="button" className={styles.join} onClick={open} data-comment-join="">{t('postComments.join')}</button>}
      {error ? <p role="status" className={styles.error}>{error}</p> : null}
      <div className={styles.bar}>
        <button type="button" className={styles.sort} aria-haspopup="menu" aria-expanded={Boolean(sortMenu)} data-comment-sort={sort}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setSortMenu(sortMenu ? null : { x: r.left, y: r.bottom + 4 }); }}>
          {t('postComments.sortBy')}<b>{t(`postComments.sort_${sort}`)}</b><ChevronDown size={14} aria-hidden />
        </button>
        {list || expected !== undefined ? <span className={styles.count}>{t('articles.comments').replace('{n}', (list ? count : expected ?? 0).toLocaleString())}</span> : null}
      </div>
      {/* still being read: as many rows as the cards say it has (three at most), or none said at once when they say none */}
      {shown === null && expected !== 0 ? (
        <div className={styles.waiting} role="status" aria-busy="true" aria-label={t('postComments.loading')} data-comments-loading="">
          {Array.from({ length: Math.min(3, Math.max(1, expected ?? 2)) }, (_, i) => <div key={i}><i /><span /><span /></div>)}
        </div>
      ) : shown?.length ? (
        <div className={styles.threads}>
          {shown.map((c) => (
            <Thread key={c.id} comment={c} depth={0} entry={entry} op={op} me={me} locked={locked} liked={liked} likes={likes}
              onLike={like} onPost={post} onRemove={remove} folded={folded} onFold={fold} onPicture={setViewing} translations={translations} onTranslate={translate} />
          ))}
        </div>
      ) : (
        <div className={styles.none}>
          <MessageCircle size={22} aria-hidden />
          <b>{t('postComments.noneTitle')}</b>
          <span>{t('postComments.noneText')}</span>
        </div>
      )}
      {viewing ? createPortal(
        <div className={styles.viewer} onClick={() => setViewing(null)} role="dialog" aria-modal="true" data-comment-picture-viewer="">
          <img src={viewing} alt="" />
          <button type="button" aria-label={t('works.close')}><X size={20} aria-hidden /></button>
        </div>, document.body) : null}
      {sortMenu ? <ContextMenu x={sortMenu.x} y={sortMenu.y} onClose={() => setSortMenu(null)} items={SORTS.map((s) => ({ id: s, label: t(`postComments.sort_${s}`), checked: sort === s, onSelect: () => setSort(s) }))} /> : null}
    </section>
  );
}
