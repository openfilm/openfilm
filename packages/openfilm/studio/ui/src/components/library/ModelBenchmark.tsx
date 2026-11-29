/**
 * The Community's model leaderboard (lib/model-boards): for each part of making a film, the models that do it best by
 * independent evaluations, what each costs, and three picks read from the two.
 *
 * Its page, as the Community's other places are (FilmsPage): its name and a line, then its boards as chips (All first).
 * All is a card a board, its first five and its best value, and a card on where the figures come from. A board: how
 * it scores, where from and as of when; its picks (the strongest, the best value, the cheapest worth having), each
 * saying in a line why it was picked and taking the person to its row; then every model in a table that is searched,
 * narrowed to a maker (an agent, on the agents board), and ordered by any figure it shows; the agents board also
 * compares the agents alone (one model in each); last, how the picks are made. On the Community's first page, a shelf
 * of the first boards' cards.
 *
 * A maker is its mark (BrandIcon) and its name, never a colour of its own; the picks are words, not badges of colour.
 */
import * as React from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronRight, Coins, ListFilter, Scale, Search, Trophy } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import {
  BOARDS, boardOf, harnessTable, HARNESS_MODELS, makerWordKey, markOfMaker, picksOf, ranked,
  type Board, type BoardKey, type BoardRow, type BoardView, type Picks,
} from '@/lib/model-boards';
import { showPluginsLine, usePluginsWindow } from '@/lib/plugins-window';
import { agentMark } from '@/lib/provider-marks';
import { SidePageMenuButton } from '../SidePage';
import { BrandIcon } from './BrandIcon';
import home from './CommunityHome.module.css';
import styles from './ModelBenchmark.module.css';

type Ranked = BoardRow & { rank: number };
type PickKind = 'best' | 'value' | 'budget';

function useWords() {
  const t = useT();
  const language = useLanguage();
  const w = React.useCallback((key: string, values?: Record<string, string | number>) => {
    const said = t(`modelBoards.${key}`);
    return values ? said.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : said;
  }, [t]);
  return React.useMemo(() => {
    const decimals = (n: number, digits: number) => n.toLocaleString(language, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    /** a price as it is quoted: whole dollars, cents, or the first figures of a fraction of a cent */
    const dollars = (n: number) => `$${n >= 100 ? decimals(n, 0) : n >= 0.1 ? decimals(n, 2) : n >= 0.01 ? decimals(n, 3)
      : n.toLocaleString(language, { maximumSignificantDigits: 2 })}`;
    return {
      t, w, language,
      maker: (name: string) => { const key = `modelBoards.maker_${makerWordKey(name)}`; const said = t(key); return said === key ? name : said; },
      score: (board: Board, n: number) => (board.metric === 'elo' ? decimals(n, 0) : board.metric === 'index' ? decimals(n, 1) : `${decimals(n, 2)}%`),
      gap: (board: Board, best: number, n: number) => (board.metric === 'elo' ? decimals(best - n, 0) : board.metric === 'index' ? decimals(best - n, 1) : decimals(n - best, 2)),
      price: (n: number | null) => (n == null ? '—' : n === 0 ? w('free') : dollars(n)),
      /** a board's price: one without is said as the board means it (no API yet, or not costed by the board) */
      cost: (board: Board, n: number | null) => (n == null ? w(board.unpriced === 'noData' ? 'noData' : 'noApi') : n === 0 ? w('free') : dollars(n)),
      dollars,
      count: (n: number) => n.toLocaleString(language),
      compact: (n: number) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n),
      day: (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(language, { month: 'short', day: 'numeric' }),
      month: (iso: string) => new Date(`${iso.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString(language, { year: 'numeric', month: 'short' }),
      decimals,
    };
  }, [t, w, language]);
}

/** The mark a row is drawn with: its agent's on the agents board, its maker's elsewhere. */
const markOf = (row: BoardRow) => (row.agent ? (row.agent.id ? agentMark(row.agent.id) : markOfMaker(row.agent.maker)) : markOfMaker(row.maker));
const titleOf = (row: BoardRow) => (row.agent ? row.agent.name : row.name);

/** Its place, then its name, the setting it was ranked at, and its maker's mark. */
function Who({ row, size = 28, meta = true, picked }: { row: BoardRow; size?: number; meta?: boolean; picked?: PickKind | undefined }) {
  const words = useWords();
  return (
    <span className={styles.who}>
      <BrandIcon id={markOf(row)} name={titleOf(row)} size={size} />
      <span className={styles.whoText}>
        <span className={styles.whoName}>
          <b title={titleOf(row)}>{titleOf(row)}</b>
          {!row.agent && row.variant ? <i className={styles.variant}>{row.variant}</i> : null}
          {row.agent?.id ? <span className={styles.tag}>{words.w('openFilm')}</span> : null}
          {picked ? <span className={styles.pickTag} data-pick={picked}>{words.w(`pick_${picked}`)}</span> : null}
        </span>
        {meta ? (
          <span className={styles.whoMeta}>
            {row.agent ? <>{row.name}{row.variant ? <i className={styles.variant}>{row.variant}</i> : null}<span aria-hidden>·</span>{words.maker(row.maker)}</>
              : <>{words.maker(row.maker)}{row.open ? <><span aria-hidden>·</span>{words.w('open')}</> : null}</>}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** Where a board's figures are from, how many, and as of when. */
function Source({ board, view }: { board: Board; view: BoardView }) {
  const words = useWords();
  const { source } = board;
  const size = source.models && source.models > view.rows.length
    ? words.w('topOf', { n: view.rows.length, total: words.count(source.models) }) : words.w('models', { n: view.rows.length });
  return (
    <a className={styles.source} href={view.url ?? source.url} target="_blank" rel="noreferrer" data-board-source={board.key}>
      <b>{source.name}</b>
      <span>{words.w('sourceDate', { date: words.day(source.date) })}</span>
      {source.votes ? <span>{words.w('votes', { n: words.compact(source.votes) })}</span> : null}
      <span>{size}</span>
      <ArrowUpRight size={13} aria-hidden />
    </a>
  );
}

/** A board on the first view: its first rows and its best value, the whole of it a way in. */
function BoardCard({ board, top = 5 }: { board: Board; top?: number }) {
  const words = useWords();
  const view = board.views[0]!;
  const rows = ranked(board.metric, view.rows).slice(0, top);
  const picks = picksOf(board.metric, view.rows);
  return (
    <article className={styles.card} data-board-card={board.key}>
      <h3 className={styles.cardHead}>
        {/* the whole card is pressed through its name (the button's ::after covers it) */}
        <button type="button" className={styles.cardLink} onClick={() => showPluginsLine('benchmark', board.key)}>
          <b>{words.w(`board_${board.key}`)}</b><small>{words.w(`about_${board.key}`)}</small>
        </button>
        <ChevronRight size={16} aria-hidden />
      </h3>
      <ol className={styles.cardRows}>
        {rows.map(row => (
          <li key={row.key}>
            <span className={styles.cardRank}>{row.rank}</span>
            <Who row={row} size={22} meta={false} />
            <span className={styles.cardScore}>{words.score(board, row.score)}</span>
            {board.unit ? <span className={styles.cardPrice} data-none={row.price == null || undefined}>{words.cost(board, row.price)}</span> : null}
          </li>
        ))}
      </ol>
      <footer className={styles.cardFoot}>
        {picks.value ? (
          <span className={styles.cardValue}>
            <Scale size={13} aria-hidden />{words.w('pick_value')}<b>{titleOf(picks.value)}</b>
            <span>{words.cost(board, picks.value.price)} {words.w(`unit_${board.unit}`)}</span>
          </span>
        ) : <span>{board.unit ? null : words.w('whyFirstOnly')}</span>}
        <span className={styles.cardSource}>{board.source.name} · {words.day(board.source.date)}</span>
      </footer>
    </article>
  );
}

/** All the boards, and where their figures come from. */
function Overview() {
  const words = useWords();
  return (
    <div className={styles.overview}>
      {BOARDS.map(board => <BoardCard key={board.key} board={board} />)}
      <section className={styles.about} aria-label={words.w('aboutTitle')}>
        <h2>{words.w('aboutTitle')}</h2>
        <p>{words.w('aboutText')}</p>
        <p>{words.w('aboutPicks')}</p>
        <span className={styles.aboutLinks}>
          <a href="https://arena.ai/leaderboard" target="_blank" rel="noreferrer">Arena<ArrowUpRight size={13} aria-hidden /></a>
          <a href="https://artificialanalysis.ai" target="_blank" rel="noreferrer">Artificial Analysis<ArrowUpRight size={13} aria-hidden /></a>
        </span>
      </section>
    </div>
  );
}

const PICK_ICONS: Record<PickKind, React.ReactNode> = {
  best: <Trophy size={14} strokeWidth={2} aria-hidden />,
  value: <Scale size={14} strokeWidth={2} aria-hidden />,
  budget: <Coins size={14} strokeWidth={2} aria-hidden />,
};

/** The three picks, each with why in a line; pressed, its row in the table. */
function PickCards({ board, picks, onPick }: { board: Board; picks: Picks; onPick: (key: string) => void }) {
  const words = useWords();
  const { best } = picks;
  const gapWords = (row: BoardRow) => words.w(board.metric === 'wer' ? 'gapWer' : board.metric === 'index' ? 'gapIndex' : 'gapScore', { n: words.gap(board, best!.score, row.score) });
  const cards: { kind: PickKind | 'first'; row: BoardRow; why: string }[] = [];
  if (!best) {
    if (picks.first) cards.push({ kind: 'first', row: picks.first, why: words.w('whyFirstOnly') });
  } else {
    cards.push({ kind: 'best', row: best, why: picks.first && picks.first.key !== best.key
      ? words.w(board.unpriced === 'noData' ? 'whyBestElseNoData' : 'whyBestElse', { name: titleOf(picks.first) }) : words.w('whyBest') });
    if (picks.value) {
      const save = words.w('save', { n: `${Math.round((1 - picks.value.price / best.price) * 100)}%` });
      cards.push({ kind: 'value', row: picks.value, why: `${save}${words.w('and')}${gapWords(picks.value)}` });
    }
    if (picks.budget) {
      const cost = picks.budget.price === 0 ? words.w('free') : words.w('share', { n: `1/${Math.round(best.price / picks.budget.price)}` });
      cards.push({ kind: 'budget', row: picks.budget, why: `${cost}${words.w('and')}${gapWords(picks.budget)}` });
    }
  }
  return (
    <div className={styles.picks} data-board-picks={board.key}>
      {cards.map(({ kind, row, why }) => (
        <button key={kind} type="button" className={styles.pick} data-pick={kind} onClick={() => onPick(row.key)}>
          <span className={styles.pickLabel}>{kind === 'first' ? null : PICK_ICONS[kind]}{words.w(`pick_${kind}`)}</span>
          <Who row={row} size={36} />
          <span className={styles.pickFigures}>
            <span><b>{words.score(board, row.score)}</b><small>{words.w(`scoreLabel_${board.metric}`)}</small></span>
            {board.unit ? <span><b>{words.cost(board, row.price)}</b><small>{words.w(`unit_${board.unit}`)}</small></span> : null}
          </span>
          <span className={styles.pickWhy}>{why}</span>
        </button>
      ))}
    </div>
  );
}

type SortKey = 'rank' | 'price' | 'extra' | 'released';
const FIRST_ROWS = 30;
/** what a board's table is narrowed by: an agent on the agents board, a maker on the others */
const facetOf = (row: BoardRow) => (row.agent ? row.agent.name : row.maker);

/** Every model: searched, narrowed to a maker (an agent), ordered by a figure; its score as a bar. */
function BoardTable({ board, rows, picks, focus, onFocused }: {
  board: Board; rows: readonly Ranked[]; picks: Picks; focus: string | null; onFocused: () => void;
}) {
  const words = useWords();
  const [query, setQuery] = React.useState('');
  const [only, setOnly] = React.useState<string | null>(null);
  const [sort, setSort] = React.useState<{ key: SortKey; up: boolean }>({ key: 'rank', up: true });
  const [all, setAll] = React.useState(false);
  const facets = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(facetOf(row), (counts.get(facetOf(row)) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [rows]);
  const released = rows.some(row => row.released);
  const needle = query.trim().toLowerCase();
  const pickOf = (row: BoardRow): PickKind | undefined => (picks.best?.key === row.key ? 'best' : picks.value?.key === row.key ? 'value' : picks.budget?.key === row.key ? 'budget' : undefined);
  const value = (row: Ranked): number | null => (sort.key === 'price' ? row.price : sort.key === 'extra' ? row.extra ?? null : sort.key === 'released' ? (row.released ? Date.parse(row.released) : null) : row.rank);
  const list = rows.filter(row => (!only || facetOf(row) === only)
    && (!needle || [row.name, row.variant, row.maker, words.maker(row.maker), row.agent?.name ?? ''].join(' ').toLowerCase().includes(needle)))
    .sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (x == null || y == null) return x == null && y == null ? a.rank - b.rank : x == null ? 1 : -1;
      return (sort.up ? x - y : y - x) || a.rank - b.rank;
    });
  const shown = all ? list : list.slice(0, FIRST_ROWS);

  /* a pick pressed: its row shown (the whole board, in its own order), brought into view once drawn, lit a moment */
  const table = React.useRef<HTMLDivElement>(null);
  const focused = React.useRef(onFocused);
  focused.current = onFocused;
  React.useEffect(() => {
    if (!focus) return;
    setQuery(''); setOnly(null); setSort({ key: 'rank', up: true });
    if ((rows.find(row => row.key === focus)?.rank ?? 0) > FIRST_ROWS) setAll(true);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        table.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    });
    const done = window.setTimeout(() => focused.current(), 1800);
    return () => { cancelAnimationFrame(frame); window.clearTimeout(done); };
  }, [focus, rows]);

  /* the score's bar: where it sits between the board's lowest and highest (fewer words wrong is further) */
  const scores = rows.map(row => row.score);
  const [low, high] = [Math.min(...scores), Math.max(...scores)];
  const reach = (n: number) => {
    const span = board.metric === 'wer' ? Math.min(high, low * 4) - low : high - low;
    const at = board.metric === 'wer' ? 1 - (Math.min(n, low * 4) - low) / span : (n - low) / span;
    return `${Math.round((0.06 + 0.94 * Math.max(0, Math.min(1, at))) * 100)}%`;
  };

  const cols = ['44px', 'minmax(220px, 2.4fr)', 'minmax(140px, 1.3fr)', board.unit ? 'minmax(84px, .8fr)' : '', board.extra ? 'minmax(84px, .8fr)' : '', released ? '84px' : ''].filter(Boolean).join(' ');
  const header = (key: SortKey, label: string, tip?: string) => {
    const on = sort.key === key;
    return (
      <span role="columnheader" aria-sort={on ? (sort.up ? 'ascending' : 'descending') : 'none'} className={key === 'rank' ? undefined : styles.end} data-col={key}>
        {/* first pressed: the cheapest, the quickest, the fastest transcriber, the newest first */}
        <button type="button" title={tip} onClick={() => setSort(on ? { key, up: !sort.up } : { key, up: key === 'released' ? false : key === 'extra' ? board.extra !== 'speed' : true })}>
          {label}{on && key !== 'rank' ? (sort.up ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />) : null}
        </button>
      </span>
    );
  };
  const facetWord = board.key === 'agents' ? 'allAgents' : 'allMakers';
  return (
    <section className={styles.tableCard} aria-label={words.w(`board_${board.key}`)}>
      <div className={styles.tools}>
        <label className={styles.find}>
          <Search size={14} strokeWidth={1.8} aria-hidden />
          <input type="search" value={query} placeholder={words.w('search')} aria-label={words.w('search')} onChange={event => setQuery(event.target.value)} />
        </label>
        <SidePageMenuButton icon={<ListFilter size={15} aria-hidden />} label={only ? (board.key === 'agents' ? only : words.maker(only)) : words.w(facetWord)} data={{ 'data-board-filter': board.key }}
          items={[
            { id: 'all', label: words.w(facetWord), checked: !only, onSelect: () => setOnly(null) },
            { id: 'sep', separator: true },
            ...facets.map(([name, n]) => ({ id: name, label: board.key === 'agents' ? name : words.maker(name), shortcut: String(n), checked: only === name, onSelect: () => setOnly(name) })),
          ]} />
      </div>
      <div ref={table} role="table" aria-label={words.w(`board_${board.key}`)} className={styles.table} style={{ '--cols': cols } as React.CSSProperties}>
        <div role="row" className={styles.tHead}>
          {header('rank', words.w('col_rank'))}
          <span role="columnheader">{words.w(board.key === 'agents' ? 'col_agent' : 'col_model')}</span>
          <span role="columnheader">{words.w(`scoreLabel_${board.metric}`)}</span>
          {board.unit ? header('price', words.w(`unit_${board.unit}`)) : null}
          {board.extra ? header('extra', words.w(`extra_${board.extra}`), words.w(`extraTip_${board.extra}`)) : null}
          {released ? header('released', words.w('col_released')) : null}
        </div>
        {shown.map(row => (
          <div key={row.key} role="row" className={styles.tRow} data-row-key={row.key} data-focus={focus === row.key || undefined}>
            <span role="cell" className={styles.rank} data-top={row.rank <= 3 || undefined}
              title={row.ranks && row.ranks[0] !== row.ranks[1] ? words.w('ranks', { a: row.ranks[0], b: row.ranks[1] }) : undefined}>{row.rank}</span>
            <span role="cell"><Who row={row} picked={pickOf(row)} /></span>
            <span role="cell" className={styles.score}>
              <span className={styles.scoreLine}>
                <b>{words.score(board, row.score)}</b>
                {row.ci ? <small title={words.w('ci', { n: row.ci })}>±{row.ci}</small> : null}
              </span>
              <span className={styles.meter} aria-hidden><i style={{ width: reach(row.score) }} /></span>
            </span>
            {board.unit ? <span role="cell" className={styles.num} data-none={row.price == null || undefined}>{words.cost(board, row.price)}</span> : null}
            {board.extra ? (
              <span role="cell" className={styles.num} data-none={row.extra == null || undefined}
                title={board.extra === 'tokenPrice' && row.io ? words.w('io', { in: words.price(row.io[0]), out: words.price(row.io[1]) }) : undefined}>
                {row.extra == null ? '—' : board.extra === 'minutes' ? words.w('minutes', { n: Math.round(row.extra) })
                  : board.extra === 'speed' ? words.w('speed', { n: words.count(Math.round(row.extra)) }) : words.price(row.extra)}
              </span>
            ) : null}
            {released ? <span role="cell" className={styles.num} data-faint="">{row.released ? words.month(row.released) : '—'}</span> : null}
          </div>
        ))}
        {!list.length ? <p className={styles.none}>{words.w('none')}</p> : null}
      </div>
      {list.length > FIRST_ROWS ? (
        <button type="button" className={styles.more} onClick={() => setAll(a => !a)}>
          {all ? words.w('showLess') : words.w('showAll', { n: list.length })}
        </button>
      ) : null}
    </section>
  );
}

/** The agents alone: the same two models in each, at the same setting; first the agent with the highest mean. */
function HarnessCompare({ rows }: { rows: readonly BoardRow[] }) {
  const words = useWords();
  const table = harnessTable(rows);
  if (!table.length) return null;
  const top = Math.max(...table.flatMap(entry => entry.cells.map(cell => cell?.score ?? 0)));
  const bar = (n: number) => `${Math.round((n / top) * 100)}%`;
  const variantOf = (i: number) => table[0]!.cells[i]?.variant;
  return (
    <section className={styles.harness} aria-label={words.w('harnessTitle')} data-board-harness="">
      <h2>{words.w('harnessTitle')}</h2>
      <p>{words.w('harnessNote')}</p>
      <div role="table" className={styles.harnessTable}>
        <div role="row" className={styles.hHead}>
          <span role="columnheader">{words.w('col_agentOnly')}</span>
          {HARNESS_MODELS.map((model, i) => <span key={model} role="columnheader">{model}{variantOf(i) ? <i className={styles.variant}>{variantOf(i)}</i> : null}</span>)}
          <span role="columnheader" className={styles.end}>{words.w('harnessMean')}</span>
        </div>
        {table.map(({ agent, cells, mean }) => (
          <div key={agent.name} role="row" className={styles.hRow}>
            <span role="cell" className={styles.who}>
              <BrandIcon id={agent.id ? agentMark(agent.id) : markOfMaker(agent.maker)} name={agent.name} size={24} />
              <span className={styles.whoName}><b>{agent.name}</b>{agent.id ? <span className={styles.tag}>{words.w('openFilm')}</span> : null}</span>
            </span>
            {cells.map((cell, i) => (
              <span key={i} role="cell" className={styles.hCell}>
                <b>{cell ? words.decimals(cell.score, 1) : '—'}</b>
                <span className={styles.meter} aria-hidden><i style={{ width: cell ? bar(cell.score) : 0 }} /></span>
              </span>
            ))}
            <span role="cell" className={styles.num}><b>{words.decimals(mean, 1)}</b></span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** How the board's picks are made, what its ± means, and as of when. */
function Notes({ board }: { board: Board }) {
  const words = useWords();
  const lines = [
    ...(board.unit ? [words.w('noteBest'), words.w(`noteValue_${board.metric}`), words.w('noteBudget')] : []),
    ...(board.metric === 'elo' ? [words.w('noteCi')] : []),
    ...(board.key === 'agents' ? [words.w('noteAgents')] : []),
    words.w('noteSnapshot', { date: words.day(board.source.date), source: board.source.name }),
  ];
  return (
    <section className={styles.notes} aria-label={words.w('notesTitle')}>
      <h2>{words.w('notesTitle')}</h2>
      <ul>{lines.map(line => <li key={line}>{line}</li>)}</ul>
    </section>
  );
}

/** One board: how it scores and where from, its picks, its table (and the agents alone), how to read it. */
function BoardPage({ board }: { board: Board }) {
  const words = useWords();
  const [viewKey, setViewKey] = React.useState(board.views[0]!.key);
  const view = board.views.find(v => v.key === viewKey) ?? board.views[0]!;
  const rows = React.useMemo(() => ranked(board.metric, view.rows), [board, view]);
  const picks = React.useMemo(() => picksOf(board.metric, view.rows), [board, view]);
  const [focus, setFocus] = React.useState<string | null>(null);
  return (
    <div className={styles.board} data-board={board.key}>
      <div className={styles.intro}>
        <p>{words.w(`how_${board.key}`)}</p>
        <Source board={board} view={view} />
      </div>
      {board.views.length > 1 ? (
        <div className={styles.views}>
          <div className={styles.segment} role="radiogroup" aria-label={words.w(`board_${board.key}`)}>
            {board.views.map(v => (
              <button key={v.key} type="button" role="radio" aria-checked={v.key === view.key} onClick={() => { setViewKey(v.key); setFocus(null); }}>{words.w(`view_${v.key}`)}</button>
            ))}
          </div>
          <span>{words.w(`viewNote_${view.key}`)}</span>
        </div>
      ) : null}
      <PickCards board={board} picks={picks} onPick={setFocus} />
      <BoardTable key={view.key} board={board} rows={rows} picks={picks} focus={focus} onFocused={() => setFocus(null)} />
      {board.key === 'agents' ? <HarnessCompare rows={view.rows} /> : null}
      <Notes board={board} />
    </div>
  );
}

/** Its own place: All (a card a board) or one board, chosen by the place's sub-level (`benchmark`, a board's key). */
export function BenchmarkPage() {
  const words = useWords();
  const { sub } = usePluginsWindow();
  const board = boardOf(sub);
  const scroller = React.useRef<HTMLDivElement>(null);
  const shown: BoardKey | 'all' = board?.key ?? 'all';
  React.useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [shown]);
  const chips: (BoardKey | 'all')[] = ['all', ...BOARDS.map(b => b.key)];
  return (
    <div ref={scroller} className={styles.page} data-community-scroll="" data-model-benchmark-page="">
      <div className={styles.column}>
        <header className={styles.head}>
          <h1>{words.t('communityHome.benchmark')}</h1>
          <p>{words.w('note')}</p>
        </header>
        <div className={styles.chips} role="tablist" aria-label={words.t('communityHome.benchmark')}>
          {chips.map(key => (
            <button key={key} type="button" role="tab" aria-selected={shown === key} className={styles.chip} data-board-chip={key}
              onClick={() => showPluginsLine('benchmark', key === 'all' ? null : key)}>
              {words.w(key === 'all' ? 'all' : `board_${key}`)}
            </button>
          ))}
        </div>
        {board ? <BoardPage key={board.key} board={board} /> : <Overview />}
      </div>
    </div>
  );
}

/** The first boards' cards on the Community's first page, a few of each board's first; its name the way to all. */
export function BenchmarkPanel({ top = 3, onAll }: { /** how many of each board's first (three at most here) */ top?: number; onAll: () => void }) {
  const words = useWords();
  const title = words.t('communityHome.benchmark');
  return (
    <section className={`${home.shelf} ${styles.shelf}`} data-community-shelf={title} data-model-benchmark="">
      <header>
        <h2><button type="button" className={home.shelfLink ?? styles.shelfLink} onClick={onAll}>{title}<ChevronRight size={17} aria-hidden /></button></h2>
      </header>
      <div className={styles.shelfCards}>
        {BOARDS.slice(0, 4).map(board => <BoardCard key={board.key} board={board} top={Math.min(top, 3)} />)}
      </div>
    </section>
  );
}
