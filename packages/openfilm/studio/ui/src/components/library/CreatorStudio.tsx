/**
 * 创作者中心: the person's own place for what they publish, apart from their public profile, as YouTube Studio, TikTok
 * Studio, Bilibili's 创作中心 and Douyin's 创作者中心 are. A side of its own at the left: who they are at its top (their
 * picture large, "Your profile", their name: the way to the public page), Publish as one wide button under it (each
 * kind of work in its menu), then its sections: the dashboard, the works (作品管理, library/MyWorks), the comments on
 * them, the followers. Each section a column at the right, its name large over it.
 *
 * The dashboard reads as a studio's first page does: the numbers (followers, likes, comments, works live, how often
 * they were got), what needs the person (a review asking for changes, one under way, a draft kept here), the latest work
 * with its numbers, the latest comments, the newest followers, and the guides to publishing. There is no chart: the
 * Community keeps totals, not days.
 */
import React from 'react';
import { ArrowUpRight, ChevronRight, FileText, LayoutDashboard, Loader2, MessageSquare, SquareLibrary, UserRound, Users, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { showPluginsLine } from '@/lib/plugins-window';
import { shareApi, type CommunityPerson, type CommunityProfile, type Work } from '@/lib/community-share';
import { cached, readCached } from '@/lib/community-cache';
import { commentsApi, useSocial, type CommunityComment } from '@/lib/community-social';
import { TUTORIALS, tutorialUrl } from '@/lib/community-tutorials';
import { PublishMenu, usePublishItems } from '../CommunityFrame';
import { MakerMark, PeopleList } from './CommunityHome';
import { MenuSelect } from '../MenuSelect';
import { Comment, ago } from './CommunitySocial';
import { FirstWork, TONE, readDrafts, useMyWorks, type WorkLook } from './MyWorks';
import styles from './CreatorStudio.module.css';

export type StudioSection = 'overview' | 'works' | 'comments' | 'followers';
const SECTIONS: ReadonlyArray<{ id: StudioSection; icon: LucideIcon; go: () => void }> = [
  { id: 'overview', icon: LayoutDashboard, go: () => showPluginsLine('studio') },
  { id: 'works', icon: SquareLibrary, go: () => showPluginsLine('publish') },
  { id: 'comments', icon: MessageSquare, go: () => showPluginsLine('studio', 'comments') },
  { id: 'followers', icon: Users, go: () => showPluginsLine('studio', 'followers') },
];
/* the guides a maker reads before publishing, on the dashboard */
const GUIDES = ['sharing', 'skills', 'quickstart'] as const;
/* how a work stands, as 作品管理 writes it (its dot in its colour) */
const STATE = 'inline-flex items-center gap-1.5 text-[13px] before:h-1.5 before:w-1.5 before:rounded-full';

/** The studio's frame: its side (who, Publish, the sections), then the section shown, its name over it (`noHead`: a work's own page, which has its own). */
export function CreatorStudio({ section, profile, title, note, noHead = false, children }: {
  section: StudioSection; profile: CommunityProfile | null; title?: string; note?: string | undefined; noHead?: boolean; children: React.ReactNode;
}) {
  const t = useT();
  const publish = usePublishItems(false);
  return (
    <div className={styles.studio} data-creator-studio={section}>
      <nav className={styles.side} aria-label={t('studio.title')}>
        <button type="button" className={styles.who} onClick={() => showPluginsLine('me')} data-studio-profile="">
          <span className={styles.face}>
            {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : profile ? <MakerMark name={profile.name} size={88} /> : <UserRound size={34} aria-hidden />}
          </span>
          <span className={styles.whoLabel}>{t('studio.yourProfile')}</span>
          {profile ? <b className={styles.whoName}>{profile.displayName || profile.name}</b> : null}
        </button>
        <PublishMenu wide label={t('communityHome.publishShort')} items={publish} />
        <ul className={styles.places}>
          {SECTIONS.map(({ id, icon: Icon, go }) => (
            <li key={id}>
              <button type="button" aria-current={section === id ? 'page' : undefined} onClick={go} data-studio-section={id}>
                <Icon size={19} strokeWidth={1.7} aria-hidden /><span>{t(`studio.${id}`)}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className={styles.main} data-community-scroll="">
        <div className={styles.column}>
          {noHead ? <div className="h-2" /> : (
            <header className={styles.head}>
              <h1>{title ?? t(`studio.${section}`)}</h1>
              {note ? <p>{note}</p> : null}
            </header>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/* 1.2K, 38.4K: counts as people read them at a glance */
const compact = (n: number, language: string) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** The person's works as the Community lists them: what was read last at once, read again under it (MyWorks useMyWorks). */
const useWorks = () => useMyWorks().read;

/** A work's likes and comments as its page in the Community counts them now (else as the list said). */
function useCounts(look: (w: Work) => WorkLook) {
  const social = useSocial();
  return (w: Work) => {
    const entry = look(w).entry ?? w.entry;
    const c = entry ? social.counts[entry] : undefined;
    return { likes: c?.likes ?? w.likes, comments: c?.comments ?? w.comments };
  };
}

interface Said { comment: CommunityComment; entry: string; work: Work }
type Comments = { comments: CommunityComment[]; count: number };
/* every work's comments together, the newest first, none taken down */
const together = (lists: Said[][]) => lists.flat().filter((x) => !x.comment.removed).sort((a, b) => (a.comment.createdAt < b.comment.createdAt ? 1 : -1));
/**
 * What people said on the person's live works, the newest first: what was read last at once (lib/community-cache), each
 * work's read again under it (`stamp`: after an answer or a removal, at once).
 */
function useCommentsOn(works: Work[], look: (w: Work) => WorkLook, stamp = 0): Said[] | null {
  const pairs = works.map((w) => ({ work: w, entry: look(w).entry ?? w.entry })).filter((p): p is { work: Work; entry: string } => Boolean(p.entry));
  const key = pairs.map((p) => p.entry).join('|');
  const kept = () => {
    const lists = pairs.map((p) => cached<Comments>(`comments:${p.entry}`)?.comments.map((comment) => ({ comment, entry: p.entry, work: p.work })));
    return lists.every(Boolean) ? together(lists as Said[][]) : null;
  };
  const [items, setItems] = React.useState<Said[] | null>(kept);
  React.useEffect(() => {
    let live = true;
    setItems((now) => kept() ?? now);
    void Promise.all(pairs.map((p) => readCached(`comments:${p.entry}`, () => commentsApi.list(p.entry))
      .then((r) => r.comments.map((comment) => ({ comment, entry: p.entry, work: p.work })), () => cached<Comments>(`comments:${p.entry}`)?.comments.map((comment) => ({ comment, entry: p.entry, work: p.work })) ?? [])))
      .then((lists) => { if (live) setItems(together(lists)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the works or the stamp change, not the look's identity
  }, [key, stamp]);
  return items;
}

/** A section of the dashboard: its name, the way to all of it, what it holds. */
function Card({ title, all, children, data }: { title: string; all?: () => void; children: React.ReactNode; data?: string }) {
  const t = useT();
  return (
    <section className={styles.card} data-studio-card={data}>
      <header>
        <h2>{title}</h2>
        {all ? <button type="button" onClick={all}>{t('communityHome.seeAll')}<ChevronRight size={15} aria-hidden /></button> : null}
      </header>
      {children}
    </section>
  );
}

/** The dashboard. */
export function StudioOverview({ profile, look }: { profile: CommunityProfile | null; look: (w: Work) => WorkLook }) {
  const t = useT();
  const language = useLanguage();
  const read = useWorks();
  const counts = useCounts(look);
  const works = read && read !== 'failed' ? read.works : [];
  const live = works.filter((w) => w.state === 'listed');
  const said = useCommentsOn(live, look);
  /* the newest followers: the list as read last at once (the Followers section's, lib/community-cache), read again under it */
  type People = { people: CommunityPerson[]; next: string | null; signedIn: boolean };
  const peopleKey = profile ? `people:${profile.name}:followers` : null;
  const [followers, setFollowers] = React.useState<CommunityPerson[] | null>(() => (peopleKey ? cached<People>(peopleKey)?.people ?? null : null));
  React.useEffect(() => {
    if (!profile || !peopleKey) return undefined;
    let on = true;
    void readCached(peopleKey, () => shareApi.people(profile.name, 'followers'), true).then((r) => { if (on) setFollowers(r.people); }, () => { if (on) setFollowers((now) => now ?? []); });
    return () => { on = false; };
  }, [profile, peopleKey]);
  const drafts = React.useMemo(() => readDrafts(), []);
  const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(language, { year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' }); };
  const openWork = (w: Work) => showPluginsLine('publish', look(w).entry ?? w.entry ?? w.key);

  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;

  const likes = live.reduce((n, w) => n + counts(w).likes, 0);
  const comments = live.reduce((n, w) => n + counts(w).comments, 0);
  const gets = live.reduce((n, w) => n + (look(w).gets ?? 0), 0);
  /* what needs the person first: changes asked for, then reviews under way */
  const asked = works.filter((w) => w.state === 'changes' || w.pending === 'changes');
  const waiting = works.filter((w) => !asked.includes(w) && (w.state === 'reviewing' || w.state === 'uploading' || w.pending === 'reviewing' || w.pending === 'uploading'));
  const latest = [...(live.length ? live : works)].sort((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null;
  const latestComments = (said ?? []).filter((x) => x.comment.author.name !== profile?.name).slice(0, 4);
  /* a number of the summary: its word over it; pressed, where it comes from */
  const metric = (key: string, label: string, value: number, go?: () => void) => {
    const inner = <><span>{label}</span><b>{compact(value, language)}</b></>;
    return go ? <button key={key} type="button" className={styles.metric} onClick={go} data-studio-stat={key}>{inner}</button>
      : <div key={key} className={styles.metric} data-studio-stat={key}>{inner}</div>;
  };
  const todo = asked.length || waiting.length || drafts.length ? (
    <Card title={t('studio.todo')} data="todo" all={() => showPluginsLine('publish')}>
      <ul className={styles.todo}>
        {[...asked, ...waiting].map((w) => {
          const l = look(w);
          const state = asked.includes(w) ? 'changes' : 'reviewing';
          return (
            <li key={w.key}>
              <button type="button" onClick={() => openWork(w)} data-studio-todo={w.key}>
                <span className={styles.thumb}>{l.cover}</span>
                <span className={styles.todoWords}>
                  <b>{l.title}</b>
                  <small>{state === 'changes' ? (w.note || t('works.changesNone')) : `v${w.versions[0]?.version ?? w.version} · ${when(w.versions[0]?.at ?? w.at)}`}</small>
                </span>
                <span className={`${STATE} ${TONE[state]}`}>{t(w.pending && w.state === 'listed' ? (state === 'changes' ? 'works.pendingChanges' : 'works.pendingReviewing') : `works.${state}`)}</span>
              </button>
            </li>
          );
        })}
        {drafts.map((d) => (
          <li key={d.key}>
            <button type="button" onClick={d.start} data-studio-draft={d.key}>
              <span className={`${styles.thumb} ${styles.thumbDraft}`}><FileText size={17} aria-hidden /></span>
              <span className={styles.todoWords}><b>{d.title}</b><small>{t(`works.kind_${d.kind}`)} · {t('works.draft')}</small></span>
              <span className={`${STATE} ${TONE.drafts}`}>{t('works.drafts')}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  ) : null;
  return (
    <div className={styles.board} data-studio-overview="">
      {/* the numbers, as a studio's key metrics: one strip, each its word over it */}
      <section className={styles.metrics} aria-label={t('studio.summary')}>
        {metric('followers', t('studio.statFollowers'), profile?.followers ?? 0, () => showPluginsLine('studio', 'followers'))}
        {metric('likes', t('studio.statLikes'), likes)}
        {metric('comments', t('studio.statComments'), comments, () => showPluginsLine('studio', 'comments'))}
        {metric('gets', t('studio.statGets'), gets)}
        {metric('works', t('studio.statWorks'), live.length, () => showPluginsLine('publish'))}
      </section>
      <div className={styles.columns}>
        <div className={styles.stack}>
          <Card title={t('studio.latestWork')} data="latest" all={latest ? () => showPluginsLine('publish') : undefined}>
            {latest ? (() => {
              const l = look(latest);
              const c = counts(latest);
              const listed = latest.state === 'listed';
              return (
                <div className={styles.latest}>
                  <div className={styles.latestTop}>
                    <button type="button" className={styles.latestCover} onClick={() => openWork(latest)} aria-label={l.title}>{l.cover}</button>
                    <div className={styles.latestWords}>
                      <b>{l.title}</b>
                      <span className={styles.latestLine}>
                        <span className={`${STATE} ${TONE[latest.state]}`}>{t(`works.${latest.state}`)}</span>
                        <span>v{latest.version} · {when(latest.at)}</span>
                      </span>
                      <span className={styles.latestActions}>
                        <button type="button" className={styles.ghost} onClick={() => openWork(latest)}>{t('works.details')}</button>
                        {l.onView && listed ? <button type="button" className={styles.ghost} onClick={l.onView}>{t('works.open')}<ArrowUpRight size={14} aria-hidden /></button> : null}
                      </span>
                    </div>
                  </div>
                  <dl className={styles.numbers}>
                    <div><dt>{t('works.likes')}</dt><dd>{listed ? compact(c.likes, language) : '—'}</dd></div>
                    <div><dt>{t('works.comments')}</dt><dd>{listed ? compact(c.comments, language) : '—'}</dd></div>
                    <div><dt>{t('works.gets')}</dt><dd>{listed && l.gets != null ? compact(l.gets, language) : '—'}</dd></div>
                  </dl>
                </div>
              );
            })() : <FirstWork />}
          </Card>
          {todo}
        </div>
        <div className={styles.stack}>
          <Card title={t('studio.latestComments')} data="comments" all={() => showPluginsLine('studio', 'comments')}>
            {said === null ? <p className={styles.quiet}>…</p> : latestComments.length ? (
              <ol className={styles.saidList}>
                {latestComments.map(({ comment, work }) => (
                  <li key={comment.id}>
                    <button type="button" onClick={() => showPluginsLine('studio', 'comments')}>
                      <span className={styles.saidFace}>{comment.author.avatar ? <img src={comment.author.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={comment.author.name} size={32} />}</span>
                      <span className={styles.saidWords}>
                        <span className={styles.saidHead}><b>{comment.author.displayName || comment.author.name}</b><span>· {ago(comment.createdAt, language)}</span></span>
                        <span className={styles.saidBody}>{comment.body}</span>
                        <small>{look(work).title}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : <Quiet icon={MessageSquare} text={t('studio.noCommentsShort')} />}
          </Card>
          <Card title={t('studio.newFollowers')} data="followers" all={() => showPluginsLine('studio', 'followers')}>
            {followers === null ? <p className={styles.quiet}>…</p> : followers.length ? (
              <ol className={styles.followers}>
                {followers.slice(0, 5).map((p) => (
                  <li key={p.name}>
                    <button type="button" onClick={() => showPluginsLine(`author:${p.name}`)}>
                      <span className={styles.saidFace}>{p.avatar ? <img src={p.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={p.name} size={32} />}</span>
                      <span className={styles.saidWords}><b>{p.displayName || p.name}</b><small>@{p.name}{p.headline ? ` · ${p.headline}` : ''}</small></span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : <Quiet icon={Users} text={t('communityHome.peopleNone')} />}
          </Card>
          <Card title={t('studio.guides')} data="guides">
            <ul className={styles.guides}>
              {GUIDES.map((id) => {
                const guide = TUTORIALS.find((x) => x.id === id);
                return guide ? (
                  <li key={id}><a href={tutorialUrl(guide, language)} target="_blank" rel="noreferrer">{t(`communityHome.tutorial_${id}_title`)}<ArrowUpRight size={14} aria-hidden /></a></li>
                ) : null;
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Nothing here yet, in a card: its mark and a line. */
function Quiet({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return <p className={styles.quietBox}><Icon size={18} strokeWidth={1.6} aria-hidden /><span>{text}</span></p>;
}

/** Comments: everything said on the person's live works, the newest first, one work or all; each answered here. */
export function StudioComments({ profile, look }: { profile: CommunityProfile | null; look: (w: Work) => WorkLook }) {
  const t = useT();
  const read = useWorks();
  const [stamp, setStamp] = React.useState(0);
  const [only, setOnly] = React.useState<string>('all');
  const [problem, setProblem] = React.useState<string | null>(null);
  const live = (read && read !== 'failed' ? read.works : []).filter((w) => w.state === 'listed');
  const said = useCommentsOn(live, look, stamp);
  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  const me = profile?.name ?? null;
  const shown = (said ?? []).filter((x) => only === 'all' || x.work.key === only);
  const post = async (entry: string, body: string, parent: string) => {
    setProblem(null);
    try { await commentsApi.add(entry, body, parent); setStamp((n) => n + 1); return true; } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); return false; }
  };
  const remove = async (entry: string, id: string) => {
    setProblem(null);
    try { await commentsApi.remove(entry, id); setStamp((n) => n + 1); } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div data-studio-comments="">
      <div className={styles.filters}>
        <MenuSelect label={t('studio.allWorks')} size="md" block={false} menuWidth="content" value={only} onPick={setOnly}
          groups={[{ choices: [{ value: 'all', label: t('studio.allWorks') }, ...live.map((w) => ({ value: w.key, label: look(w).title }))] }]} />
      </div>
      {problem ? <p role="alert" className="mb-3 text-[13px] text-[var(--warn)]">{problem}</p> : null}
      {said === null ? <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p> : !shown.length ? (
        <div className={styles.empty}><MessageSquare size={22} strokeWidth={1.6} aria-hidden /><p>{t('studio.noComments')}</p></div>
      ) : (
        <ol className={styles.commentRows}>
          {shown.map(({ comment, entry, work }) => {
            const l = look(work);
            return (
              <li key={comment.id} className={styles.commentRow} data-studio-comment={comment.id}>
                <div className={styles.commentMain}>
                  <Comment comment={comment} mine={comment.author.name === me} entry={entry} onRemove={(id) => remove(entry, id)}
                    onReply={me ? (body) => post(entry, body, comment.id) : null} />
                  {comment.replies?.length ? (
                    <ol className={styles.replies}>
                      {comment.replies.filter((r) => !r.removed).map((r) => <li key={r.id}><Comment comment={r} mine={r.author.name === me} entry={entry} onRemove={(id) => remove(entry, id)} onReply={null} /></li>)}
                    </ol>
                  ) : null}
                </div>
                <button type="button" className={styles.commentWork} onClick={() => (l.onView ? l.onView() : showPluginsLine('publish', l.entry ?? work.entry ?? work.key))} title={l.title}>
                  <span className={styles.thumb}>{l.cover}</span>
                  <span className={styles.commentWorkTitle}>{l.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** Followers: who follows the person and whom they follow, as two tabs, each person to their page or to follow back. */
export function StudioFollowers({ profile }: { profile: CommunityProfile | null }) {
  const t = useT();
  const language = useLanguage();
  const [tab, setTab] = React.useState<'followers' | 'following'>('followers');
  if (!profile) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  const counts = { followers: profile.followers ?? 0, following: profile.following ?? 0 };
  return (
    <div data-studio-followers="">
      <div className={styles.tabs} role="tablist">
        {(['followers', 'following'] as const).map((which) => (
          <button key={which} type="button" role="tab" aria-selected={tab === which} onClick={() => setTab(which)} data-studio-people={which}>
            <span>{t(which === 'followers' ? 'communityHome.peopleFollowers' : 'communityHome.peopleFollowing')}<i>{compact(counts[which], language)}</i></span>
          </button>
        ))}
      </div>
      <div className={styles.people}>
        <PeopleList key={tab} name={profile.name} which={tab} onOpen={(p) => showPluginsLine(`author:${p.name}`)} />
      </div>
    </div>
  );
}
