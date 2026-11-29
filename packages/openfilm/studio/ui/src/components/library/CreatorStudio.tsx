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
import { ArrowUpRight, BookOpen, ChevronRight, FileText, LayoutDashboard, Loader2, MessageSquare, Search, SquareLibrary, UserRound, Users, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { showPluginsLine } from '@/lib/plugins-window';
import { shareApi, type CommunityPerson, type CommunityProfile, type Work } from '@/lib/community-share';
import { cached, readCached } from '@/lib/community-cache';
import { useSocial } from '@/lib/community-social';
import { PublishMenu, usePublishItems } from '../CommunityFrame';
import { MakerMark, PeopleList } from './CommunityHome';
import { MenuSelect } from '../MenuSelect';
import { ago } from './CommunitySocial';
import { Card, CommentThreads, Metrics, Quiet, answered, compact, useCommentsOn } from './StudioParts';
import { Toast, useToast } from '../Toast';
import { FirstWork, TONE, readDrafts, useGets, useMyWorks, type WorkLook } from './MyWorks';
import { GUIDE_KINDS } from './PublishGuide';
import styles from './CreatorStudio.module.css';

export type StudioSection = 'overview' | 'works' | 'comments' | 'followers' | 'guide';
const SECTIONS: ReadonlyArray<{ id: StudioSection; icon: LucideIcon; go: () => void }> = [
  { id: 'overview', icon: LayoutDashboard, go: () => showPluginsLine('studio') },
  { id: 'works', icon: SquareLibrary, go: () => showPluginsLine('publish') },
  { id: 'comments', icon: MessageSquare, go: () => showPluginsLine('studio', 'comments') },
  { id: 'followers', icon: Users, go: () => showPluginsLine('studio', 'followers') },
  { id: 'guide', icon: BookOpen, go: () => showPluginsLine('studio', 'guide') },
];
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
  const getsOf = useGets();
  const gets = live.reduce((n, w) => n + (getsOf(w, look(w)) ?? 0), 0);
  /* what needs the person first: changes asked for, then reviews under way */
  const asked = works.filter((w) => w.state === 'changes' || w.pending === 'changes');
  const waiting = works.filter((w) => !asked.includes(w) && (w.state === 'reviewing' || w.state === 'uploading' || w.pending === 'reviewing' || w.pending === 'uploading'));
  const latest = [...(live.length ? live : works)].sort((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null;
  const latestComments = (said ?? []).filter((x) => x.comment.author.name !== profile?.name).slice(0, 4);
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
      <Metrics label={t('studio.summary')} items={[
        { key: 'followers', label: t('studio.statFollowers'), value: profile?.followers ?? 0, go: () => showPluginsLine('studio', 'followers') },
        { key: 'likes', label: t('studio.statLikes'), value: likes },
        { key: 'comments', label: t('studio.statComments'), value: comments, go: () => showPluginsLine('studio', 'comments') },
        { key: 'gets', label: t('studio.statGets'), value: gets },
        { key: 'works', label: t('studio.statWorks'), value: live.length, go: () => showPluginsLine('publish') },
      ]} />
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
                    <div><dt>{t('works.gets')}</dt><dd>{listed && getsOf(latest, l) != null ? compact(getsOf(latest, l) ?? 0, language) : '—'}</dd></div>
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
          {/* how to publish each kind, in OpenFilm itself (the creator studio's 发布指南), not on a site */}
          <Card title={t('studio.guide')} data="guides" all={() => showPluginsLine('studio', 'guide')}>
            <ul className={styles.guides}>
              {GUIDE_KINDS.map((kind) => (
                <li key={kind}><button type="button" onClick={() => showPluginsLine('studio', `guide:${kind}`)} data-studio-guide={kind}>{t(`publishGuide.publish_${kind}`)}<ChevronRight size={14} aria-hidden /></button></li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

/**
 * Comments, as YouTube Studio's: everything said on the person's live works, the newest first; All, or those not
 * answered yet (someone else's with no reply of theirs: what is waiting for them); found by its words or who said it;
 * one work or all. Each a thread (StudioParts), answered here.
 */
export function StudioComments({ profile, look }: { profile: CommunityProfile | null; look: (w: Work) => WorkLook }) {
  const t = useT();
  const read = useWorks();
  const [stamp, setStamp] = React.useState(0);
  const [only, setOnly] = React.useState<string>('all');
  const [view, setView] = React.useState<'all' | 'waiting'>('all');
  const [query, setQuery] = React.useState('');
  const toast = useToast();
  const live = (read && read !== 'failed' ? read.works : []).filter((w) => w.state === 'listed');
  const said = useCommentsOn(live, look, stamp);
  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  const me = profile?.name ?? null;
  const all = said ?? [];
  const waiting = all.filter((x) => x.comment.author.name !== me && !answered(x.comment, me));
  const words = query.trim().toLowerCase();
  const shown = (view === 'waiting' ? waiting : all)
    .filter((x) => only === 'all' || x.work.key === only)
    .filter((x) => !words || x.comment.body.toLowerCase().includes(words) || (x.comment.author.displayName || x.comment.author.name).toLowerCase().includes(words) || x.comment.author.name.toLowerCase().includes(words));
  return (
    <div data-studio-comments="">
      <div className={styles.filters}>
        <div className={styles.segments} role="tablist" aria-label={t('studio.comments')}>
          {(['all', 'waiting'] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} data-comments-view={v}>
              {t(v === 'all' ? 'studio.allComments' : 'studio.unanswered')}<i>{(v === 'all' ? all : waiting).length}</i>
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <label className={styles.search}>
          <Search size={14} aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('studio.searchComments')} aria-label={t('studio.searchComments')} />
        </label>
        <MenuSelect label={t('studio.allWorks')} size="md" block={false} menuWidth="content" value={only} onPick={setOnly}
          groups={[{ choices: [{ value: 'all', label: t('studio.allWorks') }, ...live.map((w) => ({ value: w.key, label: look(w).title }))] }]} />
      </div>
      {said === null ? <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p> : !shown.length ? (
        <div className={styles.empty}>
          <MessageSquare size={22} strokeWidth={1.6} aria-hidden />
          <p>{words || only !== 'all' ? t('studio.noMatch') : view === 'waiting' && all.length ? t('studio.allAnswered') : t('studio.noComments')}</p>
        </div>
      ) : (
        <CommentThreads items={shown} me={me} look={look} onChanged={() => setStamp((n) => n + 1)} onProblem={(said) => toast.showError(said)} />
      )}
      <Toast toast={toast.current} />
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
