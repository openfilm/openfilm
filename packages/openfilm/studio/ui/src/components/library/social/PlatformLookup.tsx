import * as React from 'react';
import { ChartColumn, ChevronRight, ListVideo, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { analyticsWords } from '@/i18n/social-analytics';
import type { CreatorRequest } from '@/lib/host';
import { HistoryList, ReadingPreview, ReadingSummary, StudioReader, useStudioRead } from './Analytics';
import { creatorPlatforms, creatorRoute, postLink, supportsCreator, type Account, type CreatorPlatform, type Draft } from './model';
import { cardReading, linkedPostId, listedCards, listedPosts, matchingExports, postIdFor, replacePlatformReport, type Observation, type PlatformReport } from './metrics';
import { useOwner } from './store';
import styles from './Analytics.module.css';

interface Props {
  accounts: Account[];
  drafts: Draft[];
  reports: PlatformReport[];
  revision: number;
  saving: boolean;
  onChange: (reports: PlatformReport[]) => void;
  onExport: (draft: Draft) => void;
}

type ListPage = { request: Extract<CreatorRequest, { op: 'list' }>; revision: number };
type CardRequest = Extract<CreatorRequest, { op: 'lookup'; cardKey: string }>;

/** A direct lookup is keyed by platform, account and post. Never manufacture an export or a submission. */
export function PlatformLookup({ accounts, drafts, reports, saving, revision, onChange, onExport }: Props) {
  const lang = useLanguage();
  const owner = useOwner();
  const w = analyticsWords[lang];
  const s = socialWords(lang);
  const [platform, setPlatform] = React.useState<CreatorPlatform>('bilibili');
  const bili = platform === 'bilibili';
  const note = platform === 'xiaohongshu' ? w.redNote : undefined;
  const choosePost = note?.choose ?? (bili ? w.choosePost : w.chooseDouyin);
  const available = accounts.filter(a => a.platform === platform);
  const [accountId, setAccountId] = React.useState(available[0]?.id ?? '');
  const [input, setInput] = React.useState('');
  const [reading, setReading] = React.useState<{ revision: number; cardRequest?: CardRequest }>();
  const [page, setPage] = React.useState<ListPage>();
  const account = available.find(a => a.id === accountId);
  const changed = page && (!account || page.revision !== revision || page.request.owner !== owner ||
    (page.request.platform ?? 'bilibili') !== platform || page.request.accountId !== accountId);
  const { reply, focus } = useStudioRead(changed ? undefined : page?.request);
  const posts = listedPosts(reply, platform).map(item => ({ id: item.postId ?? item.bvid, title: item.title }));
  const cards = listedCards(reply, platform);
  const hasChoices = posts.length + cards.length > 0;
  const request = reading?.cardRequest;
  const card = request && cards.find(item => !item.pending && item.key === request.cardKey);
  const cardActive = !!card && !changed && reading?.revision === revision && request?.owner === owner &&
    request.accountId === accountId && request.platform === platform;
  const cardRead = useStudioRead(cardActive ? request : undefined);
  const resolved = cardActive && card && account && cardRead.reply?.status === 'read'
    ? cardReading(card, account, reports, cardRead.reply, Date.now()) : undefined;
  const listing = !!page && !changed && !reply;
  const busy = reading !== undefined || listing;
  const link = postLink(platform, input);
  const postId = linkedPostId(platform, link);
  const selectedTitle = posts.find(post => post.id === postId)?.title;
  const saved = postId ? reports.find(r => r.account.platform === platform && r.account.id === accountId &&
    postIdFor(platform, r) === postId) : undefined;
  const linked = postId ? matchingExports(drafts, platform, accountId, postId) : [];
  const observations = saved?.observations ?? [];
  const invalid = input.trim() !== '' && !postId;
  const label = (a: Account) => [s(a.platform), a.label].filter(Boolean).join(' · ');
  const listMessage = changed || reply?.status === 'changed' ? w.changed :
    reply?.status === 'busy' ? w.busy : reply?.status === 'cancelled' || reply?.status === 'closed' ? w.cancelled :
    reply?.status !== 'listed' ? w.listRetry :
    !bili && reply.posts?.length === 0 && !reply.cards?.length ? note?.empty ?? w.emptyDouyin : w.noPosts;
  function selectAccount(next: CreatorPlatform, id?: string, post = '') {
    setPage(undefined);
    setPlatform(next);
    setAccountId(id ?? accounts.find(a => a.platform === next)?.id ?? '');
    setInput(post);
  }
  function persist(item: Account, id: string, rows: Observation[], title?: string) {
    if (saving) return;
    setPage(undefined);
    setReading(undefined);
    onChange(replacePlatformReport(reports, item, id, rows, title));
  }
  return (
    <div className={styles.stack} data-social-analytics="" data-social-lookup="">
      <section className={styles.card}>
        <header className={styles.head}>
          <h3>{w.lookup}</h3>
          {reports.length > 0 && <select data-social-lookup-recent="" className={styles.recent} aria-label={w.savedPosts}
            disabled={busy} value={saved ? reports.indexOf(saved) : ''} onChange={event => {
              const item = event.target.value ? reports[Number(event.target.value)] : undefined;
              if (item && supportsCreator(item.account.platform)) {
                selectAccount(item.account.platform, item.account.id, postIdFor(item.account.platform, item));
              } else {
                selectAccount(platform);
              }
            }}>
            <option value="">{w.savedPosts}</option>
            {reports.map((r, index) => <option value={index} key={r.account.platform + r.account.id + (r.bvid ?? r.postId)}>
              {[r.title, r.bvid ?? r.postId, label(r.account)].filter(Boolean).join(' · ')}</option>)}
          </select>}
        </header>
        <p>{w.lookupNote}</p>
        <div className={styles.editor}>
          <div className={styles.lookupRow}>
            <label>{w.platform}
              <select data-social-lookup-platform="" value={platform} disabled={busy}
                onChange={event => selectAccount(event.target.value as CreatorPlatform)}>
                {creatorPlatforms.map(item => <option key={item} value={item}>{s(item)}</option>)}
              </select>
            </label>
            <label>{w.account}
              <select data-social-lookup-account="" value={accountId} disabled={busy}
                onChange={event => selectAccount(platform, event.target.value)}>
                {!account && <option disabled value={accountId}>{w.removedAccount}</option>}
                {available.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
              </select>
            </label>
            {!busy && <button type="button" className={hasChoices ? undefined : styles.primary}
              data-social-lookup-list="" disabled={saving || !account}
              onClick={() => setPage({ revision, request: { op: 'list', ...creatorRoute(platform), owner, accountId, requestId: crypto.randomUUID() } })}>
              {hasChoices ? <><RefreshCw size={14} aria-hidden />{note?.refresh ?? w.refreshPosts}</> : <><ListVideo size={15} aria-hidden />{choosePost}</>}
            </button>}
          </div>
          {listing && <div className={styles.actions}>
            <p role="status">{note?.listHint ?? w.listHint}</p>
            <button type="button" onClick={focus}>{w.focus}</button>
            <button type="button" data-social-lookup-cancel="" onClick={() => setPage(undefined)}>{w.cancel}</button>
          </div>}
          {page && !busy && (hasChoices ? <>
            <p role="status">{!posts.length && cards.every(item => item.pending) ? note?.pending ?? w.pendingList : w.pickHint}</p>
            <ul className={styles.postList} aria-label={choosePost}>
              {posts.map(post => (
                <li key={post.id}>
                  <button type="button" disabled={saving || !account} data-social-lookup-post={post.id}
                    onClick={() => { setInput(post.id); setReading({ revision }); }}>
                    <span><bdi>{post.title}</bdi><small>{post.id}</small></span>
                    <ChevronRight size={15} aria-hidden />
                  </button>
                </li>
              ))}
              {cards.map(item => (
                <li key={item.key}>
                  <button type="button" disabled={saving || !account || item.pending} data-social-lookup-card={item.key}
                    onClick={() => {
                      if (platform === 'bilibili') return;
                      setInput('');
                      setReading({ revision, cardRequest: { op: 'lookup', platform, owner, accountId,
                        requestId: crypto.randomUUID(), cardKey: item.key } });
                    }}>
                    <span><bdi>{item.title}</bdi><small>{item.publishedAt}</small></span>
                    {item.pending ? <span className={styles.pending}>{w.inReview}</span> : <ChevronRight size={15} aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          </> : <p role="status" data-social-lookup-message={reply?.status}>{listMessage}</p>)}
          {!busy && <form className={styles.lookupRow} onSubmit={event => {
            event.preventDefault();
            if (!saving && account && postId) setReading({ revision });
          }}>
            <label>{note?.idOrUrl ?? (bili ? w.bvOrUrl : w.idOrUrl)}
              <input data-social-lookup-bv={bili ? '' : undefined} data-social-lookup-id={bili ? undefined : ''} disabled={!account} value={input} aria-invalid={invalid}
                onChange={event => setInput(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
            </label>
            <button type="submit" data-social-lookup-read="" disabled={saving || !account || !postId}>
              <ChartColumn size={14} aria-hidden />{w.readStudio}
            </button>
          </form>}
          {!busy && invalid && <p role="alert" className={styles.warn}>{note?.invalid ?? (bili ? w.invalidBv : w.invalidDouyin)}</p>}
          {!busy && linked.length > 0 && <div className={styles.actions}>
            {linked.map(draft => (
              <button type="button" key={draft.id} data-social-lookup-export={draft.id} onClick={() => onExport(draft)}>
                {w.linkedExport} · {draft.common.title || draft.source.name}
              </button>
            ))}
          </div>}
          {reading && <bdi>{card ? [card.title, card.publishedAt].join(' · ') : selectedTitle || saved?.title || postId}</bdi>}
        </div>
        {reading && (request ? (
          <ReadingPreview platform={platform} standalone id={resolved?.id} changed={!cardActive}
            reply={cardRead.reply} focus={cardRead.focus} saving={saving} onCancel={() => setReading(undefined)}
            checked={resolved?.checked ?? (cardRead.reply?.status === 'read' ? { status: 'unverified' } : null)}
            onChange={rows => {
              if (!account || saving || !card || !cardActive || resolved?.checked.status !== 'ready') return;
              setInput(resolved.id);
              persist(account, resolved.id, [...resolved.history, ...rows], card.title);
            }} />
        ) : reading.revision !== revision || !account || !postId ?
          <div className={styles.actions}><p role="status">{w.changed}</p>
            <button type="button" onClick={() => setReading(undefined)}>{w.cancel}</button></div> :
          <StudioReader target={{ account, observations, link }} saving={saving}
            onChange={rows => persist(account, postId, [...observations, ...rows], selectedTitle)} onCancel={() => setReading(undefined)} />)}
      </section>
      {!busy && saved && postId && (
        <section className={styles.card} key={saved.account.id + postId} data-social-lookup-result={postId}>
          <header>
            {saved.title && <h3><bdi>{saved.title}</bdi></h3>}
            <p>{postId} · {label(saved.account)}</p>
          </header>
          <ReadingSummary account={saved.account} observations={saved.observations} />
          <HistoryList target={saved} onChange={rows => persist(saved.account, postId, rows)} />
        </section>
      )}
    </div>
  );
}
