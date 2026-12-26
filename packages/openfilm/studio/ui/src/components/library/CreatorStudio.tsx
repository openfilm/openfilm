/**
 * 创作者中心: the person's own place for what they publish, apart from their public
 * profile. On desktop, local publishing and Community have separate destinations under one dashboard.
 * On the web the studio belongs to the Community alone. Each section a column at the right, its name large
 * over it and what one does with it at its right; every section starts at the same line and keeps one grid.
 *
 * The dashboard reads as a studio's first page does: four numbers (works live, and how many more are in review;
 * followers; likes; comments), then the latest work with its numbers and what needs the person (changes asked for,
 * with why; reviews under way, with how long they have waited; drafts kept here) at the left, the latest comments, the
 * followers and the guides at the right. One with nothing yet says what will be there and the next thing to do. There
 * is no chart: the Community keeps totals, not days.
 */
import { reviewNote } from '@/lib/community-review';
import React from 'react';
import { studioHost } from '@/lib/host';
import { socialWords } from '@/i18n/social';
import { studioHomeWords } from '@/i18n/studio-home';
import { BarChart3, Share2, UsersRound, ArrowUpRight, BookOpen, ChevronRight, FileText, Film, LayoutDashboard, Link2, ListVideo, Loader2, MessagesSquare, Search, SquareLibrary, UserRound, Users } from 'lucide-react';
import { ReplyIcon, type IconComponent } from '../ReplyIcon';
import { useLanguage, useT } from '@/i18n';
import { showPluginsLine } from '@/lib/plugins-window';
import { shareApi, type CommunityPerson, type CommunityProfile, type Work } from '@/lib/community-share';
import { cached, readCached } from '@/lib/community-cache';
import { useSocial } from '@/lib/community-social';
import { PublishMenu, usePublishItems } from '../CommunityFrame';
import { MakerMark, PeopleList } from './CommunityHome';
import { MenuSelect } from '../MenuSelect';
import { ago } from './CommunitySocial';
import { Card, CommentThreads, Metrics, answered, compact, useCommentsOn } from './StudioParts';
import { Toast, useToast } from '../Toast';
import { FirstWork, TONE, awaitingReview, kindOf, readDrafts, stoppedOf, useGets, useMyWorks, versioned, type WorkLook } from './MyWorks';
import { GUIDE_KINDS } from './PublishGuide';
import styles from './CreatorStudio.module.css';

export type StudioSection = 'overview' | 'works' | 'collections' | 'comments' | 'followers' | 'guide';
const communityIcons: Record<StudioSection, IconComponent> = {
  overview: LayoutDashboard, works: SquareLibrary, collections: ListVideo, comments: ReplyIcon, followers: Users, guide: BookOpen,
};
const webSections: StudioSection[] = ['overview', 'works', 'collections', 'comments', 'followers', 'guide'];
const desktopSections: StudioSection[] = ['works', 'comments', 'collections', 'followers', 'overview'];
/* how a work stands, as 作品管理 writes it (its dot in its colour) */
const STATE = 'inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full';
/* the person's page in the Community, as its link is shared */
const profileLink = (name: string) => `https://openfilm.dev/@${name}`;

/** The studio's navigation and section heading. An individual work can supply its own heading with noHead. */
export function CreatorStudio({ section, profile, title, note, actions, noHead = false, children, social, accountCount }: {
  social?: 'overview' | 'works' | 'accounts' | 'analytics';
  accountCount?: number;
  section: StudioSection; profile: CommunityProfile | null; title?: string; note?: string | undefined; actions?: React.ReactNode; noHead?: boolean; children: React.ReactNode;
}) {
  const t = useT();
  const language = useLanguage();
  const s = socialWords(language);
  const home = studioHomeWords(language);
  const multi = Boolean(studioHost?.social);
  const publish = usePublishItems(false);
  if (studioHost?.social) publish.unshift({ id: 'social', label: s('distribute') + '…', icon: <Share2 size={17} />, onPick: () => showPluginsLine('studio', 'social:choose') }, { rule: true });
  const links = [
    { id: 'overview', label: home('home'), icon: LayoutDashboard },
    { id: 'accounts', label: s('accounts'), icon: UsersRound },
    { id: 'works', label: t('studio.works'), icon: Film },
    { id: 'analytics', label: s('analytics'), icon: BarChart3 },
  ] as const;
  const read = useMyWorks().read;
  const works = read && read !== 'failed' ? read.works.length : 0;
  const sectionTitle = (id: StudioSection) => {
    if (multi && id === 'overview') return home('activity');
    if (multi && id === 'works') return s('communityWorks');
    return t(`studio.${id}`);
  };
  function communityLink(id: StudioSection) {
    const Icon = multi && id === 'overview' ? MessagesSquare : communityIcons[id];
    const label = sectionTitle(id);
    const go = () => {
      if (id === 'works') showPluginsLine('publish');
      else if (id === 'overview') showPluginsLine('studio', multi ? 'community' : null);
      else showPluginsLine('studio', id);
    };
    return <li key={id}>
      <button type="button" aria-label={label} title={label} aria-current={!social && section === id ? 'page' : undefined}
        onClick={go} data-studio-section={id}>
        <Icon size={18} strokeWidth={1.7} aria-hidden /><span>{label}</span>
        {id === 'works' && works ? <i>{works}</i> : null}
      </button>
    </li>;
  }
  const profileButton = (
    <button type="button" className={styles.who} onClick={() => showPluginsLine('me')} title={t('studio.yourProfile')}
      aria-label={s('profile')} data-studio-profile="">
      <span className={styles.face}>
        {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : profile ? <MakerMark name={profile.name} size={40} /> : <UserRound size={20} aria-hidden />}
      </span>
      <span className={styles.whoWords}>
        <b>{profile ? profile.displayName || profile.name : s('local')}</b>
        {profile ? <small>@{profile.name}</small> : <small>{s('profile')}</small>}
      </span>
    </button>
  );
  return (
    <div className={styles.studio} data-creator-studio={social ?? section}>
      <nav className={styles.side} aria-label={t('studio.title')} data-multi={multi || undefined}>
        {!multi && profileButton}
        <PublishMenu wide local={multi} label={multi ? home('publish') : t('communityHome.publishShort')} items={publish} />
        <ul className={styles.places}>
          {multi && links.map(({ id, label, icon: Icon }) => <React.Fragment key={id}>
            {id === 'accounts' && <li className={styles.group}>{home('platforms')}</li>}
            <li>
              <button type="button" title={label} aria-label={label} aria-current={social === id ? 'page' : undefined} data-social-section={id}
                onClick={() => showPluginsLine('studio', id === 'overview' ? null : 'social:' + id)}>
                <Icon size={18} strokeWidth={1.7} aria-hidden /><span>{label}</span>
                {id === 'accounts' && accountCount != null && <i data-social-account-count="">{accountCount}</i>}
              </button>
            </li>
          </React.Fragment>)}
          {multi ? <>
            <li className={styles.group}>{s('community')}</li>
            {profile ? desktopSections.map(communityLink) : (
              <li>
                <button type="button" title={s('profile')} aria-label={s('profile')} onClick={() => showPluginsLine('me')} data-studio-profile="">
                  <UserRound size={18} strokeWidth={1.7} aria-hidden /><span>{s('profile')}</span>
                </button>
              </li>
            )}
          </> : webSections.map(communityLink)}
        </ul>
        {multi && <ul className={`${styles.places} ${styles.bottom}`}>{communityLink('guide')}</ul>}
        {multi && profile && profileButton}
      </nav>
      <div className={styles.main} data-community-scroll="" key={social ?? section}>
        <div className={styles.column}>
          {noHead ? <div className="h-2" /> : (
            <header className={styles.head}>
              <div className={styles.headWords}>
                <h1>{title ?? sectionTitle(section)}</h1>
                {note ? <p>{note}</p> : null}
              </div>
              {actions ? <div className={styles.headActions}>{actions}</div> : null}
            </header>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/** The way from the dashboard to the person's own page in the Community, at its head's right. */
export function StudioProfileLink() {
  const t = useT();
  return <button type="button" className={styles.ghost} onClick={() => showPluginsLine('me')} data-studio-see-profile="">{t('studio.seeProfile')}<ArrowUpRight size={14} aria-hidden /></button>;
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

/** Nothing here yet: what will be, and the next thing to do. */
function Empty({ title, note, children }: { title: string; note: string; children?: React.ReactNode }) {
  return (
    <div className={styles.emptyCard}>
      <b>{title}</b>
      <p>{note}</p>
      {children}
    </div>
  );
}

/** The followers the person has, the newest first: what was read last at once (the Followers section's), read again under it. */
function useFollowers(profile: CommunityProfile | null): CommunityPerson[] | null {
  type People = { people: CommunityPerson[]; next: string | null; signedIn: boolean };
  const key = profile ? `people:${profile.name}:followers` : null;
  const [followers, setFollowers] = React.useState<CommunityPerson[] | null>(() => (key ? cached<People>(key)?.people ?? null : null));
  React.useEffect(() => {
    if (!profile || !key) return undefined;
    let on = true;
    void readCached(key, () => shareApi.people(profile.name, 'followers'), true).then((r) => { if (on) setFollowers(r.people); }, () => { if (on) setFollowers((now) => now ?? []); });
    return () => { on = false; };
  }, [profile, key]);
  return followers;
}

/* how many whole days since a moment */
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));

/** The dashboard. */
export function StudioOverview({ profile, look }: { profile: CommunityProfile | null; look: (w: Work) => WorkLook }) {
  const t = useT();
  const language = useLanguage();
  const read = useWorks();
  const counts = useCounts(look);
  const getsOf = useGets();
  const toast = useToast();
  const works = read && read !== 'failed' ? read.works : [];
  const live = works.filter((w) => w.state === 'listed');
  const said = useCommentsOn(live, look);
  const followers = useFollowers(profile);
  const drafts = React.useMemo(() => readDrafts(), []);
  const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(language, { year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' }); };
  const openWork = (w: Work) => showPluginsLine('publish', look(w).entry ?? w.entry ?? w.key);

  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;

  const likes = live.reduce((n, w) => n + counts(w).likes, 0);
  const comments = live.reduce((n, w) => n + counts(w).comments, 0);
  const inReview = works.filter(awaitingReview).length;
  /* what needs the person first: an upload that stopped, changes asked for, then reviews under way (the longest
     waiting first), then drafts */
  const stopped = works.filter(stoppedOf);
  const asked = works.filter((w) => !stopped.includes(w) && (w.state === 'changes' || w.pending === 'changes'));
  const waiting = works.filter((w) => !stopped.includes(w) && !asked.includes(w) && awaitingReview(w))
    .sort((a, b) => ((a.versions[0]?.at ?? a.at) < (b.versions[0]?.at ?? b.at) ? -1 : 1));
  const todo: Array<{ key: string; row: React.ReactNode; title: string }> = [
    ...stopped.map((w) => {
      const l = look(w);
      return {
        key: w.key, title: l.title,
        row: (
          <button type="button" onClick={() => openWork(w)} data-studio-todo={w.key}>
            <span className={styles.thumb}>{l.cover}</span>
            <span className={styles.todoWords}><b>{l.title}</b><small className={styles.todoWhy}>{t('works.interruptedTitle')}</small></span>
            <span className={styles.todoGo}>{t('works.resume')}</span>
          </button>
        ),
      };
    }),
    ...asked.map((w) => {
      const l = look(w);
      return {
        key: w.key, title: l.title,
        row: (
          <button type="button" onClick={() => openWork(w)} data-studio-todo={w.key}>
            <span className={styles.thumb}>{l.cover}</span>
            <span className={styles.todoWords}><b>{l.title}</b><small className={styles.todoWhy}>{reviewNote(w.note || w.versions[0]?.note, t).summary}</small></span>
            <span className={styles.todoGo}>{t('works.fix')}</span>
          </button>
        ),
      };
    }),
    ...waiting.map((w) => {
      const l = look(w);
      const sent = w.versions[0]?.at ?? w.at;
      const days = daysSince(sent);
      const what = [t(`works.kind_${kindOf(w)}`), ...(w.items > 1 ? [t('works.items').replace('{n}', w.items.toLocaleString(language))] : []), t('studio.sentOn').replace('{date}', when(sent))].join(' · ');
      return {
        key: w.key, title: l.title,
        row: (
          <button type="button" onClick={() => openWork(w)} data-studio-todo={w.key}>
            <span className={styles.thumb}>{l.cover}</span>
            <span className={styles.todoWords}><b>{l.title}</b><small>{what}</small></span>
            <span className={`${STATE} ${TONE.reviewing}`}>{days ? t('studio.waitingDays').replace('{n}', String(days)) : t('studio.waitingToday')}</span>
          </button>
        ),
      };
    }),
    ...drafts.map((d) => ({
      key: d.key, title: d.title,
      row: (
        <button type="button" onClick={d.start} data-studio-draft={d.key}>
          <span className={`${styles.thumb} ${styles.thumbDraft}`}><FileText size={17} aria-hidden /></span>
          <span className={styles.todoWords}><b>{d.title}</b><small>{t(`works.kind_${d.kind}`)} · {t('works.draft')}</small></span>
          <span className={styles.todoGo}>{t('works.continue')}</span>
        </button>
      ),
    })),
  ];
  const TODO_SHOWN = 3;
  const latest = [...(live.length ? live : works)].sort((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null;
  const latestComments = (said ?? []).filter((x) => x.comment.author.name !== profile?.name).slice(0, 4);
  return (
    <div className={styles.board} data-studio-overview="">
      {/* the numbers, as a studio's key figures: a card each, its word over it */}
      <Metrics label={t('studio.summary')} items={[
        { key: 'works', label: t('studio.statWorks'), value: live.length, note: inReview ? t('studio.inReviewToo').replace('{n}', String(inReview)) : undefined, go: () => showPluginsLine('publish') },
        { key: 'followers', label: t('studio.statFollowers'), value: profile?.followers ?? 0, go: () => showPluginsLine('studio', 'followers') },
        { key: 'likes', label: t('studio.statLikes'), value: likes },
        { key: 'comments', label: t('studio.statComments'), value: comments, go: () => showPluginsLine('studio', 'comments') },
      ]} />
      <div className={styles.columns}>
        <div className={styles.stack}>
          <Card title={t('studio.latestWork')} data="latest" all={latest ? () => showPluginsLine('publish') : undefined}>
            {latest ? (() => {
              const l = look(latest);
              const c = counts(latest);
              const listed = latest.state === 'listed';
              const gets = getsOf(latest, l);
              return (
                <div className={styles.latest}>
                  <div className={styles.latestTop}>
                    <button type="button" className={styles.latestCover} onClick={() => openWork(latest)} aria-label={l.title}>{l.cover}</button>
                    <div className={styles.latestWords}>
                      <b>{l.title}</b>
                      <span className={styles.latestLine}>
                        <span className={`${STATE} ${TONE[latest.state]}`}>{t(`works.${latest.state}`)}</span>
                        <span>{[t(`works.kind_${kindOf(latest)}`), versioned(latest) ? `v${latest.version}` : null, when(latest.at)].filter(Boolean).join(' · ')}</span>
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
                    <div><dt>{t('works.gets')}</dt><dd>{listed && gets != null ? compact(gets, language) : '—'}</dd></div>
                  </dl>
                </div>
              );
            })() : <FirstWork />}
          </Card>
          {todo.length ? (
            <Card title={t('studio.todo')} count={todo.length} data="todo" all={() => showPluginsLine('publish')}>
              <ul className={styles.todo}>
                {todo.slice(0, TODO_SHOWN).map((x) => <li key={x.key}>{x.row}</li>)}
              </ul>
              {todo.length > TODO_SHOWN ? (
                <p className={styles.more}>{t('studio.todoMore').replace('{n}', String(todo.length - TODO_SHOWN)).replace('{names}', todo.slice(TODO_SHOWN).map((x) => x.title).join('、'))}</p>
              ) : null}
            </Card>
          ) : null}
        </div>
        <div className={styles.stack}>
          <Card title={t('studio.latestComments')} data="comments" all={latestComments.length ? () => showPluginsLine('studio', 'comments') : undefined}>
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
            ) : <Empty title={t('studio.noCommentsTitle')} note={t('studio.noCommentsNote')} />}
          </Card>
          <Card title={t('studio.newFollowers')} data="followers" all={followers?.length ? () => showPluginsLine('studio', 'followers') : undefined}>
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
            ) : (
              <Empty title={t('studio.noFollowersTitle')} note={t('studio.noFollowersNote')}>
                {profile ? <CopyProfileLink name={profile.name} onCopied={() => toast.show(t('studio.profileLinkCopied'))} /> : null}
              </Empty>
            )}
          </Card>
          {/* how to publish each kind, and the Community's rules, in OpenFilm itself (the creator studio's guide), not on a site */}
          <Card title={t('studio.guides')} data="guides" all={() => showPluginsLine('studio', 'guide')}>
            <ul className={styles.guides}>
              {[...GUIDE_KINDS, 'rules' as const].map((kind) => (
                <li key={kind}>
                  <button type="button" onClick={() => showPluginsLine('studio', `guide:${kind}`)} data-studio-guide={kind}>
                    <span className={styles.guideWords}><b>{t(`publishGuide.name_${kind}`)}</b><small>{t(`publishGuide.rule_${kind}`)}</small></span>
                    <ChevronRight size={15} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <Toast toast={toast.current} />
    </div>
  );
}

/** The person's page's link, copied (for sharing it, where nobody follows them yet). */
function CopyProfileLink({ name, onCopied }: { name: string; onCopied: () => void }) {
  const t = useT();
  return (
    <button type="button" className={styles.ghost} onClick={() => { void navigator.clipboard.writeText(profileLink(name)).then(onCopied, () => {}); }} data-studio-copy-profile="">
      <Link2 size={14} aria-hidden />{t('studio.copyProfileLink')}
    </button>
  );
}

/** A section's tabs, as the works' are: a line under the one shown, how many beside each. */
function Tabs<K extends string>({ tabs, at, onAt, label, data }: { tabs: ReadonlyArray<{ id: K; label: string; count?: number | string }>; at: K; onAt: (id: K) => void; label: string; data: string }) {
  return (
    <div className={styles.tabs} role="tablist" aria-label={label}>
      {tabs.map((x) => (
        <button key={x.id} type="button" role="tab" aria-selected={at === x.id} onClick={() => onAt(x.id)} {...{ [`data-${data}`]: x.id }}>
          {x.label}{x.count !== undefined ? <i>{x.count}</i> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * Comments: everything said on the person's live works, the newest first; All, those not
 * answered yet (someone else's with no reply of theirs: what is waiting for them), or those they answered; found by its
 * words or who said it; one work or all. Each a thread (StudioParts), answered here.
 */
export function StudioComments({ profile, look }: { profile: CommunityProfile | null; look: (w: Work) => WorkLook }) {
  const t = useT();
  const read = useWorks();
  const [stamp, setStamp] = React.useState(0);
  const [only, setOnly] = React.useState<string>('all');
  const [view, setView] = React.useState<'all' | 'waiting' | 'answered'>('all');
  const [query, setQuery] = React.useState('');
  const toast = useToast();
  const live = (read && read !== 'failed' ? read.works : []).filter((w) => w.state === 'listed');
  const said = useCommentsOn(live, look, stamp);
  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  const me = profile?.name ?? null;
  const all = said ?? [];
  const others = all.filter((x) => x.comment.author.name !== me);
  const waiting = others.filter((x) => !answered(x.comment, me));
  const replied = others.filter((x) => answered(x.comment, me));
  const words = query.trim().toLowerCase();
  const shown = (view === 'waiting' ? waiting : view === 'answered' ? replied : all)
    .filter((x) => only === 'all' || x.work.key === only)
    .filter((x) => !words || x.comment.body.toLowerCase().includes(words) || (x.comment.author.displayName || x.comment.author.name).toLowerCase().includes(words) || x.comment.author.name.toLowerCase().includes(words));
  return (
    <div data-studio-comments="">
      <Tabs label={t('studio.comments')} data="comments-view" at={view} onAt={setView} tabs={[
        { id: 'all', label: t('studio.allComments'), count: all.length },
        { id: 'waiting', label: t('studio.unanswered'), count: waiting.length },
        { id: 'answered', label: t('studio.repliedByMe'), count: replied.length },
      ]} />
      <div className={styles.filters}>
        <label className={styles.search}>
          <Search size={14} aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('studio.searchComments')} aria-label={t('studio.searchComments')} />
        </label>
        <span className="flex-1" />
        <MenuSelect label={t('studio.allWorks')} size="md" block={false} menuWidth="content" value={only} onPick={setOnly}
          groups={[{ choices: [{ value: 'all', label: t('studio.allWorks') }, ...live.map((w) => ({ value: w.key, label: look(w).title }))] }]} />
      </div>
      {said === null ? <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p> : !shown.length ? (
        /* none at all yet: what will be here; else what is asked finds none (every one answered, in Unanswered) */
        !all.length ? <Empty title={t('studio.noCommentsTitle')} note={t('studio.noCommentsNote')} />
          : <div className={styles.empty}><ReplyIcon size={22} strokeWidth={1.6} aria-hidden /><p>{!words && only === 'all' && view === 'waiting' ? t('studio.allAnswered') : t('studio.noMatch')}</p></div>
      ) : (
        <CommentThreads items={shown} me={me} look={look} onChanged={() => setStamp((n) => n + 1)} onProblem={(x) => toast.showError(x)} />
      )}
      <Toast toast={toast.current} />
    </div>
  );
}

/** Followers: who follows the person and whom they follow, as two tabs, each person to their page or to follow back. */
export function StudioFollowers({ profile }: { profile: CommunityProfile | null }) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const [tab, setTab] = React.useState<'followers' | 'following'>('followers');
  if (!profile) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  const counts = { followers: profile.followers ?? 0, following: profile.following ?? 0 };
  return (
    <div data-studio-followers="">
      <Tabs label={t('studio.followers')} data="studio-people" at={tab} onAt={setTab} tabs={[
        { id: 'followers', label: t('communityHome.peopleFollowers'), count: compact(counts.followers, language) },
        { id: 'following', label: t('communityHome.peopleFollowing'), count: compact(counts.following, language) },
      ]} />
      {tab === 'followers' && !counts.followers ? (
        <Empty title={t('studio.noFollowersTitle')} note={t('studio.noFollowersNote')}>
          <CopyProfileLink name={profile.name} onCopied={() => toast.show(t('studio.profileLinkCopied'))} />
        </Empty>
      ) : (
        <div className={styles.people}>
          <PeopleList key={tab} name={profile.name} which={tab} onOpen={(p) => showPluginsLine(`author:${p.name}`)} />
        </div>
      )}
      <Toast toast={toast.current} />
    </div>
  );
}
