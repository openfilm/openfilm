/**
 * What people said about a work (a film, a plugin, a skill, a pack), as YouTube's comments are, to the same design
 * (River, 2026-12-02): "N Comments" and Sort by (Top comments, Newest first); the person's
 * picture at 40 and "Add a comment…" on one underlined line, which opens into the box (library/CommentBox in YouTube's
 * form: emoji and Aa, Cancel and Comment); then each comment: its author's picture at 40, @name (in a grey pill when it
 * is the work's maker's) and when, its words (Markdown, as a post's comments; four lines, then Read more), like with
 * how many, Reply, and ⋮ at its right on pointing (translate, delete one's own, report another's). Its answers wait
 * behind "▾ n replies", one level under it as YouTube's: oldest first, pictures at 24; answering an answer answers the
 * comment, the name answered written first (@name), ten shown, then Show more replies.
 *
 * The words, emoji and formatting are a post's comments' (library/PostComments): the Community keeps every comment's
 * words as Markdown, whatever it is about. Writing needs the person signed in with a Community name; pressed without,
 * the sign-in window asks first (lib/sign-in-gate) and the box opens once they are. Reading needs nothing.
 */
import * as React from 'react';
import { ChevronDown, ChevronUp, CornerDownRight, EllipsisVertical, Flag, Languages, ListFilter, Loader2, ThumbsUp, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { languageName, useTranslateTo } from '@/lib/translate-to';
import { commentsApi, useSocial, type CommunityComment } from '@/lib/community-social';
import { useCommunityService } from '@/lib/community-service';
import { refreshOwnProfile, useOwnProfileSeen } from '@/lib/community-profiles';
import { TranslateError } from '@/lib/community-tutorials';
import { translatedDiffers, useCommentTranslations, usePageTranslated, type CommentTranslation } from '@/lib/community-translate';
import { inLanguage } from '@/lib/translate-text';
import { askedToSignIn, askSignIn, requireAccount } from '@/lib/sign-in-gate';
import { showPluginsLine } from '@/lib/plugins-window';
import { ago, useSocialSaid } from './CommunitySocial';
import { MakerMark } from './CommunityHome';
import { ReportDialog } from './ReportDialog';
import { ContextMenu } from '../ContextMenu';
import { ArticleBody, parseDoc } from './Article';
import { CommentBox } from './CommentBox';
import styles from './WorkComments.module.css';

type CommentSort = 'top' | 'new';
const SORTS: readonly CommentSort[] = ['top', 'new'];
/** Answers shown at a time once opened, as YouTube's (then Show more replies). */
const REPLIES_AT_ONCE = 10;

const at = (c: CommunityComment) => Date.parse(c.createdAt) || 0;
/* every answer under a comment, theirs too, oldest first: YouTube's one level (a deeper answer of before joins it) */
const answersOf = (c: CommunityComment): CommunityComment[] => {
  const all: CommunityComment[] = [];
  const walk = (list: readonly CommunityComment[]) => { for (const r of list) { all.push(r); walk(r.replies ?? []); } };
  walk(c.replies ?? []);
  return all.sort((a, b) => at(a) - at(b));
};

type Translations = Readonly<Record<string, CommentTranslation>>;

interface ItemProps {
  comment: CommunityComment;
  /** an answer (its picture at 24) */
  answer?: boolean;
  entry: string; op: string; me: string | null; locked: boolean;
  liked: ReadonlySet<string>; likes: (c: CommunityComment) => number;
  onLike: (c: CommunityComment) => void;
  /** Reply pressed: the box opens under the comment this answer goes to */
  onReply: (c: CommunityComment) => void;
  onRemove: (id: string) => void;
  translations: Translations;
  onTranslate: (c: CommunityComment, original?: boolean) => void;
}

/** A comment's words as they read: four lines, then Read more (and Show less once open), as YouTube's. */
function Said({ text }: { text: string }) {
  const t = useT();
  const box = React.useRef<HTMLDivElement>(null);
  const [long, setLong] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return undefined;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 2);
    check();
    const seen = new ResizeObserver(check);
    seen.observe(el);
    return () => seen.disconnect();
  }, [text, open]);
  return (
    <>
      <div ref={box} className={styles.body} data-clamped={open ? undefined : ''}><ArticleBody blocks={parseDoc(text, { lines: true }).blocks} /></div>
      {long ? <button type="button" className={styles.readMore} onClick={() => setOpen(!open)} aria-expanded={open} data-comment-read-more="">{t(open ? 'workComments.showLess' : 'workComments.readMore')}</button> : null}
    </>
  );
}

/** One comment, or one answer: who and when, its words, its actions. */
function Item(p: ItemProps) {
  const { comment: c } = p;
  const t = useT();
  const language = useLanguage();
  const { target: translateTo } = useTranslateTo();
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const who = c.author;
  const mine = Boolean(p.me && who.name === p.me);
  const maker = Boolean(who.name && p.op && who.name.toLowerCase() === p.op.toLowerCase());
  const toAuthor = () => { if (who.name) showPluginsLine(`author:${who.name}`); };
  const size = p.answer ? 24 : 40;
  const said = p.translations[c.id];
  const differs = translatedDiffers(said, c.body);
  const shownText = differs && !said.original ? said.text : null;
  const liked = p.liked.has(c.id);
  const likes = p.likes(c);
  const menuItems = [
    ...(c.body && !said?.text && inLanguage(c.body, translateTo) !== 'same' ? [{ id: 'translate', label: t('articles.translateTo').replace('{lang}', languageName(translateTo, language)), icon: <Languages size={16} aria-hidden />, onSelect: () => p.onTranslate(c) }] : []),
    mine ? { id: 'delete', label: t('social.delete'), icon: <Trash2 size={16} aria-hidden />, danger: true, onSelect: () => p.onRemove(c.id) }
      : { id: 'report', label: t('social.report'), icon: <Flag size={16} aria-hidden />, onSelect: () => { if (requireAccount('report', () => setReporting(true))) setReporting(true); } },
  ];
  return (
    <div className={styles.item} style={{ '--pic': `${size}px` } as React.CSSProperties} data-comment={c.id} data-answer={p.answer || undefined}>
      {c.removed ? <span className={styles.picture}><span className={styles.gone} aria-hidden /></span> : (
        <button type="button" className={styles.picture} onClick={toAuthor} aria-label={who.displayName || who.name}>
          {who.avatar ? <img src={who.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={who.name} size={size} />}
        </button>
      )}
      <div className={styles.main}>
        <p className={styles.head}>
          {c.removed ? <span className={styles.removedName}>{t('social.removed')}</span>
            : <button type="button" className={styles.handle} data-maker={maker || undefined} onClick={toAuthor} title={who.displayName || undefined}>@{who.name}</button>}
          <time dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString(language)}>{ago(c.createdAt, language)}</time>
          {c.editedAt && !c.removed ? <span>{t('workComments.edited')}</span> : null}
        </p>
        {c.removed ? null : (
          <>
            {c.body ? <Said key={shownText ? 'translated' : 'own'} text={shownText ?? c.body} /> : null}
            {said?.busy ? <p className={styles.translated}><Loader2 size={12} className={styles.spin} aria-hidden />{t('articles.translatingComment')}</p>
              : differs ? (
                <p className={styles.translated}><Languages size={12} aria-hidden />{said.original ? null : t('articles.translatedBy')}
                  <button type="button" onClick={() => p.onTranslate(c, !said.original)}>{t(said.original ? 'articles.showTranslation' : 'articles.showOriginal')}</button></p>
              ) : null}
            <div className={styles.acts}>
              <button type="button" className={styles.like} aria-pressed={liked} onClick={() => p.onLike(c)} title={t(liked ? 'social.liked' : 'social.like')}
                aria-label={t(liked ? 'social.liked' : 'social.like')} data-comment-like={liked ? 'on' : 'off'}>
                <ThumbsUp size={16} strokeWidth={liked ? 2.2 : 1.8} fill={liked ? 'currentColor' : 'none'} aria-hidden />
              </button>
              {likes ? <span className={styles.likes}>{likes.toLocaleString(language)}</span> : null}
              <button type="button" className={styles.reply} onClick={() => p.onReply(c)} data-comment-reply="">{t('social.reply')}</button>
            </div>
          </>
        )}
      </div>
      {c.removed ? null : (
        <button type="button" className={styles.more} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-open={menu ? '' : undefined}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right, y: r.bottom + 4 }); }}><EllipsisVertical size={18} aria-hidden /></button>
      )}
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" onClose={() => setMenu(null)} items={menuItems} /> : null}
      {reporting ? <ReportDialog entry={p.entry} comment={c.id} onClose={() => setReporting(false)} /> : null}
    </div>
  );
}

/** A comment and its answers: hidden behind "▾ n replies" until asked for, the box for an answer under it. */
function Thread(p: Omit<ItemProps, 'onReply' | 'answer'> & { onPost: (body: string, parent: string) => Promise<boolean> }) {
  const { comment: c } = p;
  const t = useT();
  const answers = React.useMemo(() => answersOf(c), [c]);
  const [open, setOpen] = React.useState(false);
  const [shown, setShown] = React.useState(REPLIES_AT_ONCE);
  /* whom the box answers: the comment, or one of its answers (then @them first) */
  const [replying, setReplying] = React.useState<CommunityComment | null>(null);
  const reply = (to: CommunityComment) => (p.locked ? askSignIn('comment', { then: () => setReplying(to) }) : setReplying(to));
  const n = answers.length;
  return (
    <div className={styles.thread} data-comment-thread={c.id}>
      <Item {...p} onReply={reply} />
      <div className={styles.under}>
        {replying ? (
          <CommentBox key={replying.id} reply={replying.id === c.id ? '' : replying.author.name} formatting
            placeholder={t('workComments.addReply')} onCancel={() => setReplying(null)}
            onPost={async (body) => { const ok = await p.onPost(body, c.id); if (ok) { setReplying(null); setOpen(true); } return ok; }} />
        ) : null}
        {n ? (
          <button type="button" className={styles.toggle} aria-expanded={open} onClick={() => setOpen(!open)} data-comment-replies={n}>
            {open ? <ChevronUp size={20} aria-hidden /> : <ChevronDown size={20} aria-hidden />}
            {n === 1 ? t('workComments.oneReply') : t('workComments.replies').replace('{n}', n.toLocaleString())}
          </button>
        ) : null}
        {open && n ? (
          <div className={styles.answers}>
            {answers.slice(0, shown).map((r) => <Item key={r.id} {...p} comment={r} answer onReply={reply} />)}
            {n > shown ? (
              <button type="button" className={styles.toggle} onClick={() => setShown(shown + REPLIES_AT_ONCE)} data-comment-more-replies="">
                <CornerDownRight size={18} aria-hidden />{t('workComments.moreReplies')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A work's comments. `op`: the work's maker (their @name in a grey pill, as YouTube's channel owner). `inTab`: under
 * a work page's Comments tab, which names and counts them: Sort by alone over the box.
 */
export function CommentsSection({ entry, op = '', inTab = false }: { entry: string; op?: string; inTab?: boolean }) {
  const t = useT();
  const language = useLanguage();
  const { target: translateTo } = useTranslateTo();
  const sayError = useSocialSaid();
  const service = useCommunityService();
  const seen = useOwnProfileSeen();
  React.useEffect(() => { void refreshOwnProfile(); }, []);
  const me = seen?.profile?.name ?? null;
  const myAvatar = seen?.profile?.avatar ?? null;
  const locked = !(seen?.signedIn && me);
  /* its comments as last read here, shown at once while they are read anew */
  const [list, setList] = React.useState<CommunityComment[] | null>(() => commentsApi.kept(entry)?.comments ?? null);
  const [count, setCount] = React.useState(() => commentsApi.kept(entry)?.count ?? 0);
  const expected = useSocial().counts[entry]?.comments;
  const [liked, setLiked] = React.useState<Set<string>>(new Set());
  /* likes changed here, ahead of the next read */
  const [own, setOwn] = React.useState<Record<string, number>>({});
  const [sort, setSort] = React.useState<CommentSort>('top');
  const [sortMenu, setSortMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [writing, setWriting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /* comments put in the person's language by their own agent, as a post's: one on asking, or all of them as they
     come on screen while its comments are translated (lib/community-translate) */
  const page = usePageTranslated(entry);
  const said = useCommentTranslations(list, translateTo, page.on ? 'page' : page.state === 'off' ? 'off' : 'always');
  const translations: Translations = said.translations;
  const translate = said.translate;
  const translateFailed = said.failed ? t(said.failed instanceof TranslateError && said.failed.code === 'no-translator' ? 'articles.translateNoAgent' : 'articles.translateFailed') : null;
  /* the latest read only: one answering after a newer one began is dropped */
  const asked = React.useRef(0);
  const read = React.useCallback(() => {
    const n = ++asked.current;
    return commentsApi.list(entry).then((r) => { if (n !== asked.current) return; setList(r.comments); setCount(r.count); setOwn({}); },
      () => { if (n === asked.current) setList((now) => now ?? []); });
  }, [entry]);
  React.useEffect(() => { void read(); }, [read]);
  /* said, liked or taken back by someone else: read again now */
  React.useEffect(() => commentsApi.changed(entry, () => { void read(); }), [entry, read]);
  React.useEffect(() => { if (me) void commentsApi.liked(entry).then((ids) => setLiked(new Set(ids))); else setLiked(new Set()); }, [entry, me]);
  const likes = React.useCallback((c: CommunityComment) => own[c.id] ?? c.likes ?? 0, [own]);
  const post = async (body: string, parent?: string) => {
    setError(null);
    try { await commentsApi.add(entry, body, parent); await read(); return true; } catch (e) {
      /* the sign-in ran out: signed in again, what they wrote is still there to post */
      if (!askedToSignIn(e, 'comment')) setError(sayError(e));
      return false;
    }
  };
  const remove = (id: string) => { setError(null); void commentsApi.remove(entry, id).then(read, (e: unknown) => setError(sayError(e))); };
  const like = (c: CommunityComment) => {
    const run = () => {
      const on = !liked.has(c.id);
      const before = likes(c);
      const set = (yes: boolean, n: number) => { setLiked((now) => { const next = new Set(now); if (yes) next.add(c.id); else next.delete(c.id); return next; }); setOwn((now) => ({ ...now, [c.id]: n })); };
      set(on, Math.max(0, before + (on ? 1 : -1)));
      void commentsApi.like(c.id, on).then((r) => set(r.liked, r.likes), (e: unknown) => { set(!on, before); if (!askedToSignIn(e, 'like')) setError(sayError(e)); });
    };
    if (requireAccount('like', run)) run();
  };
  const open = () => (locked ? askSignIn('comment', { then: () => setWriting(true) }) : setWriting(true));
  /* Top comments: the most liked, then the most answered, then the newest; Newest first */
  const shown = React.useMemo(() => {
    if (!list) return null;
    const order = sort === 'new' ? (a: CommunityComment, b: CommunityComment) => at(b) - at(a)
      : (a: CommunityComment, b: CommunityComment) => likes(b) - likes(a) || answersOf(b).length - answersOf(a).length || at(b) - at(a);
    return [...list].sort(order);
  }, [list, sort, likes]);
  if (service === 'unavailable') return null;
  const total = list ? count : expected ?? 0;
  return (
    <section ref={said.watch} id={`comments-${entry}`} className={styles.section} data-comments={entry} data-in-tab={inTab || undefined}>
      <div className={styles.top}>
        {inTab ? null : <h2 className={styles.count}>{total === 1 ? t('workComments.oneComment') : t('workComments.comments').replace('{n}', total.toLocaleString(language))}</h2>}
        <button type="button" className={styles.sort} aria-haspopup="menu" aria-expanded={Boolean(sortMenu)} data-comment-sort={sort}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setSortMenu(sortMenu ? null : { x: r.left, y: r.bottom + 4 }); }}>
          <ListFilter size={20} aria-hidden />{t('workComments.sortBy')}
        </button>
        {/* some in another language: all of them put in the reader's, as they come on screen; translated, back */}
        {page.on ? (
          <span className={styles.translateAll} data-comments-translated="">
            <Languages size={14} aria-hidden />{t('articles.translatedBy')}
            <button type="button" onClick={() => page.set(false)} data-comments-original="">{t('articles.showOriginal')}</button>
          </span>
        ) : said.foreign ? (
          <button type="button" className={styles.translateAll} onClick={() => page.set(true)} data-comments-translate="">
            <Languages size={14} aria-hidden />{t('articles.translateTo').replace('{lang}', languageName(translateTo, language))}
          </button>
        ) : null}
      </div>
      {writing ? (
        <CommentBox line formatting placeholder={t('workComments.add')} onCancel={() => setWriting(false)}
          onPost={async (body) => { const ok = await post(body); if (ok) setWriting(false); return ok; }} />
      ) : (
        <button type="button" className={styles.add} onClick={open} data-comment-join="">
          <span className={styles.me} aria-hidden>{myAvatar ? <img src={myAvatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={me ?? '?'} size={40} />}</span>
          <span className={styles.addLine}>{t('workComments.add')}</span>
        </button>
      )}
      {error ?? translateFailed ? <p role="status" className={styles.error}>{error ?? translateFailed}</p> : null}
      {shown === null && expected !== 0 ? (
        <div className={styles.waiting} role="status" aria-busy="true" aria-label={t('postComments.loading')} data-comments-loading="">
          {Array.from({ length: Math.min(3, Math.max(1, expected ?? 2)) }, (_, i) => <div key={i}><i /><span /><span /></div>)}
        </div>
      ) : shown?.length ? (
        <div className={styles.threads}>
          {shown.map((c) => (
            <Thread key={c.id} comment={c} entry={entry} op={op} me={me} locked={locked} liked={liked} likes={likes}
              onLike={like} onPost={post} onRemove={remove} translations={translations} onTranslate={translate} />
          ))}
        </div>
      ) : <p className={styles.none}>{t('social.noComments')}</p>}
      {sortMenu ? <ContextMenu x={sortMenu.x} y={sortMenu.y} onClose={() => setSortMenu(null)} items={SORTS.map((s) => ({ id: s, label: t(`workComments.sort_${s}`), checked: sort === s, onSelect: () => setSort(s) }))} /> : null}
    </section>
  );
}
