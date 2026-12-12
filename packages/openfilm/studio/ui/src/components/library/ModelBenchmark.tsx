/**
 * The Community's model leaderboard (lib/model-boards): for each part of making a film, the models that do it best by
 * independent evaluations, what each costs, and three picks read from the two.
 *
 * Its page, as the Community's other places are (FilmsPage): its name and a line, then its boards as chips (All first).
 * All is a card a board, its first five and its best value, and a card on where the figures come from and how the
 * picks are made. A board: how it scores, where from and as of when; its picks (the strongest, the best value, the
 * cheapest worth having), each saying in a line why it was picked and taking the person to its row; its first models
 * side by side in bars, as Arena draws them (CompareChart); then every model in a table that is searched, narrowed to a
 * maker (an agent, on the agents board), and ordered by any figure it shows, its head staying in view; the agents board
 * also compares the agents alone (one model in each); last, how the picks are made. On the Community's first page, a
 * shelf of the first boards' cards.
 *
 * A maker is its mark or its logo (BrandIcon, lib/maker-logos) and its name, never a colour of its own or an initial;
 * the picks are words, not badges of colour (only the chart's bars take the strongest's and the best value's).
 */
import * as React from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronRight, Coins, ListFilter, Scale, Search, Trophy } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import {
  BOARDS, boardOf, harnessTable, HARNESS_MODELS, makerWordKey, markOfMaker, picksOf, ranked,
  type Board, type BoardKey, type BoardRow, type BoardView, type Picks,
} from '@/lib/model-boards';
import { logoOf } from '@/lib/maker-logos';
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
    /** a price as it is quoted: whole dollars bare ($8), cents ($1.49), the first figures of a fraction of a cent */
    const dollars = (n: number) => `$${Number.isInteger(n) ? decimals(n, 0) : n >= 0.1 ? decimals(n, 2) : n >= 0.01 ? decimals(n, 3)
      : n.toLocaleString(language, { maximumSignificantDigits: 2 })}`;
    return {
      t, w, language,
      maker: (name: string) => { const key = `modelBoards.maker_${makerWordKey(name)}`; const said = t(key); return said === key ? name : said; },
      /* an Elo is a figure of its own, not a quantity: no thousands' separator (1822, not 1,822) */
      score: (board: Board, n: number) => (board.metric === 'elo' ? n.toLocaleString(language, { useGrouping: false, maximumFractionDigits: 0 })
        : board.metric === 'index' ? decimals(n, 1) : `${decimals(n, 2)}%`),
      gap: (board: Board, best: number, n: number) => (board.metric === 'elo' ? decimals(best - n, 0) : board.metric === 'index' ? decimals(best - n, 1) : decimals(n - best, 2)),
      price: (n: number | null) => (n == null ? '—' : n === 0 ? w('free') : dollars(n)),
      /** a board's price: one without is said as the board means it (no API yet, or not costed by the board) */
      cost: (board: Board, n: number | null) => (n == null ? w(board.unpriced === 'noData' ? 'noData' : 'noApi') : n === 0 ? w('free') : dollars(n)),
      count: (n: number) => n.toLocaleString(language),
      compact: (n: number) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n),
      day: (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(language, { month: 'short', day: 'numeric' }),
      month: (iso: string) => new Date(`${iso.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString(language, { year: 'numeric', month: 'short' }),
      decimals,
    };
  }, [t, w, language]);
}

/** What a row is drawn with: its agent's mark or logo on the agents board, its maker's elsewhere. */
function iconOf(row: BoardRow): { id: string; name: string; logo: ReturnType<typeof logoOf> } {
  if (row.agent) {
    const id = row.agent.id ? agentMark(row.agent.id) : markOfMaker(row.agent.maker);
    return { id, name: row.agent.name, logo: logoOf(row.agent.name) ?? logoOf(row.agent.maker) };
  }
  return { id: markOfMaker(row.maker), name: row.name, logo: logoOf(row.maker) };
}
const titleOf = (row: BoardRow) => (row.agent ? row.agent.name : row.name);

/** A row's mark, its name, the setting it was ranked at; below, its maker (on the agents board, the model in it). */
function Who({ row, size = 28, compact = false, picked, runs = false }: {
  row: BoardRow; size?: number; compact?: boolean; picked?: PickKind | undefined;
  /** say that OpenFilm runs its agent (a pick's card; the table leaves it to its filter, where nearly every row would say it) */
  runs?: boolean;
}) {
  const words = useWords();
  const icon = iconOf(row);
  return (
    <span className={styles.who} data-compact={compact || undefined}>
      <BrandIcon id={icon.id} name={icon.name} logo={icon.logo} size={size} />
      <span className={styles.whoText}>
        <span className={styles.whoName}>
          <b title={titleOf(row)}>{titleOf(row)}</b>
          {/* in a card's line the agent's model follows its name; elsewhere a model's setting does */}
          {compact && row.agent ? <span className={styles.whoModel}>{row.name}</span> : null}
          {!row.agent && row.variant ? <i className={styles.variant}>{row.variant}</i> : null}
          {row.estimate ? <span className={styles.tag} title={words.w('estimateTip')}>{words.w('estimate')}</span> : null}
          {runs && row.agent?.id ? <span className={styles.tag}>{words.w('openFilm')}</span> : null}
          {picked ? <span className={styles.pickTag} data-pick={picked}>{words.w(`pick_${picked}`)}</span> : null}
        </span>
        {compact ? null : (
          <span className={styles.whoMeta}>
            {row.agent ? <><span>{row.name}</span>{row.variant ? <i className={styles.variant}>{row.variant}</i> : null}</>
              : <><span>{words.maker(row.maker)}</span>{row.open ? <span>{words.w('open')}</span> : null}</>}
          </span>
        )}
      </span>
    </span>
  );
}

/** Where a board's figures are from, as of when, and how many: one line, the source's name its way there. */
function Source({ board, view }: { board: Board; view: BoardView }) {
  const words = useWords();
  const { source } = board;
  return (
    <a className={styles.source} href={view.url ?? source.url} target="_blank" rel="noreferrer" data-board-source={board.key}
      title={words.w('openSource', { source: source.name })}>
      <b>{source.name}<ArrowUpRight size={12} strokeWidth={2.2} aria-hidden /></b>
      <span>{words.w('sourceDate', { date: words.day(source.date) })}</span>
      {source.votes ? <span>{words.w('votes', { n: words.compact(source.votes) })}</span> : null}
      <span>{words.w('models', { n: words.count(view.rows.length) })}</span>
    </a>
  );
}

/** A board on the first view: its first rows and its best value, the whole of it a way in (its name's ::after). */
function BoardCard({ board, top = 5 }: { board: Board; top?: number }) {
  const words = useWords();
  const view = board.views[0]!;
  const rows = ranked(board.metric, view.rows).slice(0, top);
  const picks = picksOf(board.metric, view.rows);
  return (
    <article className={styles.card} data-board-card={board.key}>
      <h3 className={styles.cardHead}>
        <button type="button" className={styles.cardLink} onClick={() => showPluginsLine('benchmark', board.key)}>
          <b>{words.w(`board_${board.key}`)}</b><small>{words.w(`about_${board.key}`)}</small>
        </button>
        <ChevronRight size={16} aria-hidden />
      </h3>
      <ol className={styles.cardRows}>
        {rows.map(row => (
          <li key={row.key}>
            <span className={styles.cardRank}>{row.rank}</span>
            <Who row={row} size={22} compact />
            <span className={styles.cardScore}>{words.score(board, row.score)}</span>
            {board.unit ? <span className={styles.cardPrice} data-none={row.price == null || undefined}>{words.cost(board, row.price)}</span> : null}
          </li>
        ))}
      </ol>
      <footer className={styles.cardFoot}>
        {picks.value ? (
          <span className={styles.cardValue}>
            <span className={styles.cardValueLabel}><Scale size={12} strokeWidth={2.2} aria-hidden />{words.w('pick_value')}</span>
            <b>{titleOf(picks.value)}</b>
            <span>{words.cost(board, picks.value.price)} {words.w(`unit_${board.unit}`)}</span>
          </span>
        ) : <span className={styles.cardNone}>{board.unit ? null : words.w('whyFirstOnly')}</span>}
        <span className={styles.cardSource}>{board.source.name} · {words.day(board.source.date)}</span>
      </footer>
    </article>
  );
}

const PICK_ICONS: Record<PickKind, React.ReactNode> = {
  best: <Trophy size={13} strokeWidth={2.2} aria-hidden />,
  value: <Scale size={13} strokeWidth={2.2} aria-hidden />,
  budget: <Coins size={13} strokeWidth={2.2} aria-hidden />,
};

/** Where the figures come from, and how each board's three are picked. */
function About() {
  const words = useWords();
  const sources = [
    { name: 'Arena', url: 'https://arena.ai/leaderboard', what: words.w('aboutArena') },
    { name: 'Artificial Analysis', url: 'https://artificialanalysis.ai', what: words.w('aboutAA') },
  ];
  return (
    <section className={styles.about} aria-label={words.w('aboutTitle')}>
      <h2>{words.w('aboutTitle')}</h2>
      <ul className={styles.aboutSources}>
        {sources.map(source => (
          <li key={source.name}>
            <a href={source.url} target="_blank" rel="noreferrer"><b>{source.name}</b><ArrowUpRight size={12} strokeWidth={2.2} aria-hidden /></a>
            <span>{source.what}</span>
          </li>
        ))}
      </ul>
      <h2>{words.w('aboutPicksTitle')}</h2>
      <ul className={styles.aboutPicks}>
        {(['best', 'value', 'budget'] as const).map(kind => (
          <li key={kind} data-pick={kind}><span>{PICK_ICONS[kind]}{words.w(`pick_${kind}`)}</span>{words.w(`pickBrief_${kind}`)}</li>
        ))}
      </ul>
      <p>{words.w('aboutNote')}</p>
    </section>
  );
}

/** All the boards, and where their figures come from. */
function Overview() {
  return (
    <div className={styles.overview}>
      {BOARDS.map(board => <BoardCard key={board.key} board={board} />)}
      <About />
    </div>
  );
}

/** The three picks, each with why in a line; pressed, its row in the table. A pick the board has none for keeps its
 * place, saying why; a board without prices shows its first three instead. */
function PickCards({ board, rows, picks, onPick }: { board: Board; rows: readonly Ranked[]; picks: Picks; onPick: (key: string) => void }) {
  const words = useWords();
  const { best } = picks;
  const gapWords = (row: BoardRow) => words.w(board.metric === 'wer' ? 'gapWer' : board.metric === 'index' ? 'gapIndex' : 'gapScore', { n: words.gap(board, best!.score, row.score) });
  /* how much less it costs than the strongest: a share saved, or, past 99% (Writing's answers at a fraction of a cent),
     the fraction of its price, never "100% cheaper" */
  const cheaper = (row: BoardRow & { price: number }) => {
    const saved = Math.round((1 - row.price / best!.price) * 100);
    return row.price === 0 ? words.w('free') : saved < 100 ? words.w('save', { n: `${saved}%` }) : words.w('share', { n: `1/${Math.round(best!.price / row.price)}` });
  };
  type Card = { kind: PickKind | 'place'; label: string; row?: BoardRow; why: string };
  const cards: Card[] = [];
  if (!best) {
    rows.slice(0, 3).forEach((row, i) => cards.push({
      kind: 'place', label: words.w('place', { n: i + 1 }), row,
      why: i === 0 ? words.w('whyFirstOnly') : words.w('behindFirst', { n: words.gap(board, rows[0]!.score, row.score) }),
    }));
  } else {
    cards.push({ kind: 'best', label: words.w('pick_best'), row: best, why: picks.first && picks.first.key !== best.key
      ? words.w(board.unpriced === 'noData' ? 'whyBestElseNoData' : 'whyBestElse', { name: titleOf(picks.first) }) : words.w('whyBest') });
    cards.push(picks.value
      ? { kind: 'value', label: words.w('pick_value'), row: picks.value, why: `${cheaper(picks.value)}${words.w('and')}${gapWords(picks.value)}` }
      : { kind: 'value', label: words.w('pick_value'), why: words.w('pickNone_value') });
    cards.push(picks.budget
      ? { kind: 'budget', label: words.w('pick_budget'), row: picks.budget, why: `${picks.budget.price === 0 ? words.w('free') : words.w('share', { n: `1/${Math.round(best.price / picks.budget.price)}` })}${words.w('and')}${gapWords(picks.budget)}` }
      : { kind: 'budget', label: words.w('pick_budget'), why: words.w('pickNone_budget') });
  }
  return (
    <div className={styles.picks} data-board-picks={board.key}>
      {cards.map(({ kind, label, row, why }) => row ? (
        <button key={`${kind}${label}`} type="button" className={styles.pick} data-pick={kind} onClick={() => onPick(row.key)} title={words.w('pickFind')}>
          <span className={styles.pickLabel}>{kind === 'place' ? null : PICK_ICONS[kind]}{label}</span>
          <Who row={row} size={36} runs />
          <span className={styles.pickFigures}>
            <span><b>{words.score(board, row.score)}</b><small>{words.w(`scoreLabel_${board.metric}`)}</small></span>
            {board.unit ? <span><b>{words.cost(board, row.price)}</b><small>{words.w(`unit_${board.unit}`)}</small></span> : null}
          </span>
          <span className={styles.pickWhy}>{why}</span>
        </button>
      ) : (
        <div key={`${kind}${label}`} className={styles.pick} data-pick={kind} data-none="">
          <span className={styles.pickLabel}>{kind === 'place' ? null : PICK_ICONS[kind]}{label}</span>
          <span className={styles.pickWhy}>{why}</span>
        </div>
      ))}
    </div>
  );
}

const CHART_MOST = 15;
/** the width a model's bar and name want at least */
const CHART_COLUMN = 80;

/** A tidy step for a scale: 1, 2, 2.5 or 5 times a power of ten, the first that makes at most `parts` steps of `span`. */
function stepOf(span: number, parts: number): number {
  const rough = span / parts;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  return [1, 2, 2.5, 5, 10].map(m => m * power).find(step => step >= rough)!;
}

/** The board's first models side by side, as Arena draws its own: a bar each up from a floor under them all, its score
 * on top and its 95% interval a whisker, an estimate hatched, the strongest and the best value in their colours; below
 * each, its mark, name and setting. Pressed, its row in the table. As many as the width holds, fifteen at most. */
function CompareChart({ board, rows, picks, onPick }: { board: Board; rows: readonly Ranked[]; picks: Picks; onPick: (key: string) => void }) {
  const words = useWords();
  const frame = React.useRef<HTMLDivElement>(null);
  const [fits, setFits] = React.useState(12);
  React.useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return undefined;
    const measure = () => setFits(Math.max(4, Math.min(CHART_MOST, Math.floor(el.clientWidth / CHART_COLUMN))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const shown = rows.slice(0, fits);
  const low = (row: BoardRow) => row.score - (row.ci ?? 0);
  const high = (row: BoardRow) => row.score + (row.ci ?? 0);
  const lo = Math.min(...shown.map(low));
  const hi = Math.max(...shown.map(high));
  /* the floor is under them all by as much again as they span (Arena's: 1600 under 1723–1829), so the last bar still
     stands tall enough to be read against the first; never under nothing */
  const step = stepOf(hi - Math.max(0, lo - (hi - lo)), 3);
  const floor = Math.max(0, Math.floor((lo - (hi - lo)) / step) * step);
  const at = (n: number) => Math.max(0, Math.min(1, (n - floor) / (hi - floor || 1)));
  const ticks: number[] = [];
  for (let i = 0; floor + i * step <= hi + 1e-9; i += 1) ticks.push(floor + i * step);
  const tick = (n: number) => `${n.toLocaleString(words.language, { useGrouping: false, maximumFractionDigits: 2 })}${board.metric === 'wer' ? '%' : ''}`;
  const pickOf = (row: BoardRow): PickKind | undefined => (picks.best?.key === row.key ? 'best' : picks.value?.key === row.key ? 'value' : undefined);
  const has = {
    ci: shown.some(row => row.ci), estimate: shown.some(row => row.estimate),
    best: shown.some(row => pickOf(row) === 'best'), value: shown.some(row => pickOf(row) === 'value'),
  };
  const sayOf = (row: Ranked) => [
    [titleOf(row), row.agent ? row.name : '', row.variant, row.estimate ? words.w('estimate') : ''].filter(Boolean).join(' · '),
    `${words.w(`scoreLabel_${board.metric}`)} ${words.score(board, row.score)}${row.ci ? ` ±${row.ci}` : ''}`,
    board.unit ? `${words.w(`unit_${board.unit}`)} ${words.cost(board, row.price)}` : '',
    row.ranks && row.ranks[0] !== row.ranks[1] ? words.w('ranks', { a: row.ranks[0], b: row.ranks[1] }) : '',
  ].filter(Boolean).join('\n');
  return (
    <section className={styles.chart} aria-label={words.w('chartTitle', { n: shown.length })} data-board-chart={board.key}>
      <header className={styles.chartHead}>
        <h2>{words.w('chartTitle', { n: shown.length })}</h2>
        <ul className={styles.legend}>
          {board.metric === 'wer' ? <li>{words.w('chartLower')}</li> : null}
          {has.best ? <li><i className={styles.swatch} data-pick="best" />{words.w('pick_best')}</li> : null}
          {has.value ? <li><i className={styles.swatch} data-pick="value" />{words.w('pick_value')}</li> : null}
          {has.estimate ? <li><i className={styles.swatch} data-estimate="" />{words.w('estimate')}</li> : null}
          {has.ci ? <li><i className={styles.swatch} data-ci="" />{words.w('chartCi')}</li> : null}
        </ul>
      </header>
      <div ref={frame} className={styles.chartFrame}>
        <div className={styles.chartGrid} aria-hidden>
          {ticks.map(t => <span key={t} style={{ '--t': at(t) } as React.CSSProperties}><i>{tick(t)}</i></span>)}
        </div>
        <ol className={styles.chartCols} style={{ '--n': shown.length } as React.CSSProperties}>
          {shown.map(row => {
            const v = at(row.score);
            const icon = iconOf(row);
            return (
              <li key={row.key}>
                <button type="button" className={styles.col} data-pick={pickOf(row)} data-estimate={row.estimate || undefined}
                  title={sayOf(row)} aria-label={sayOf(row)} onClick={() => onPick(row.key)}
                  style={{ '--v': v, '--lo': row.ci ? at(low(row)) : v, '--hi': row.ci ? at(high(row)) : v } as React.CSSProperties}>
                  <span className={styles.colPlot} aria-hidden>
                    <b className={styles.colValue}>{words.score(board, row.score)}</b>
                    <span className={styles.colBar} />
                    {row.ci ? <span className={styles.colWhisker} /> : null}
                  </span>
                  <span className={styles.colWho} aria-hidden>
                    <BrandIcon id={icon.id} name={icon.name} logo={icon.logo} size={20} />
                    <b>{titleOf(row)}</b>
                    {row.agent ? <small>{row.name}</small> : row.variant ? <small>{row.variant}</small> : null}
                    {row.estimate ? <small className={styles.colTag}>{words.w('estimate')}</small> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

type SortKey = 'rank' | 'price' | 'extra' | 'released';
const FIRST_ROWS = 30;
/** what a board's table is narrowed by: an agent on the agents board, a maker on the others */
const facetOf = (row: BoardRow) => (row.agent ? row.agent.name : row.maker);

/** Every model: searched, narrowed to a maker (an agent), ordered by a figure; its score with a short bar. */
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

  /* the score's bar: between the board's fifth from the bottom (the stronger four fifths get the length) and its best;
     fewer words wrong is longer */
  const reach = React.useMemo(() => {
    const scores = rows.map(row => row.score).sort((a, b) => a - b);
    const at = (q: number) => scores[Math.min(scores.length - 1, Math.max(0, Math.round(q * (scores.length - 1))))]!;
    const [floor, ceiling] = board.metric === 'wer' ? [at(0.8), scores[0]!] : [at(0.2), scores[scores.length - 1]!];
    return (n: number) => (0.04 + 0.96 * Math.max(0, Math.min(1, (n - floor) / (ceiling - floor || 1)))) * 100;
  }, [rows, board.metric]);
  const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

  const cols = ['40px', 'minmax(240px, 2.6fr)', 'minmax(150px, 1.2fr)', board.unit ? 'minmax(88px, .75fr)' : '', board.extra ? 'minmax(88px, .75fr)' : '', released ? '88px' : ''].filter(Boolean).join(' ');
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
        <span className={styles.toolsCount}>{words.w('models', { n: words.count(list.length) })}</span>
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
            <span role="cell" className={styles.whoCell}><Who row={row} picked={pickOf(row)} /></span>
            <span role="cell" className={styles.score}>
              <b>{words.score(board, row.score)}</b>
              {row.ci ? <small title={words.w('ci', { n: row.ci })}>±{row.ci}</small> : <small />}
              <span className={styles.meter} data-estimate={row.estimate || undefined} aria-hidden>
                <i style={{ width: pct(reach(row.score)) }} />
                {/* its 95% interval, as Arena's table draws it */}
                {row.ci ? <b style={{ left: pct(reach(row.score - row.ci)), width: pct(reach(row.score + row.ci) - reach(row.score - row.ci)) }} /> : null}
              </span>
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
        {table.map(({ agent, cells, mean }, i) => {
          const icon = iconOf({ ...cells[0]!, agent });
          return (
            <div key={agent.name} role="row" className={styles.hRow}>
              <span role="cell" className={styles.who}>
                <span className={styles.hRank}>{i + 1}</span>
                <BrandIcon id={icon.id} name={icon.name} logo={icon.logo} size={24} />
                <span className={styles.whoName}><b>{agent.name}</b>{agent.id ? <span className={styles.tag}>{words.w('openFilm')}</span> : null}</span>
              </span>
              {cells.map((cell, j) => (
                <span key={j} role="cell" className={styles.hCell}>
                  <b>{cell ? words.decimals(cell.score, 1) : '—'}</b>
                  <span className={styles.meter} aria-hidden><i style={{ width: cell ? bar(cell.score) : 0 }} /></span>
                </span>
              ))}
              <span role="cell" className={styles.num}><b>{words.decimals(mean, 1)}</b></span>
            </div>
          );
        })}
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
    ...(board.views.some(view => view.rows.some(row => row.estimate)) ? [words.w('noteEstimate')] : []),
    ...(board.key === 'writing' ? [words.w('noteStyle')] : []),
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
      <PickCards board={board} rows={rows} picks={picks} onPick={setFocus} />
      <CompareChart key={`chart ${view.key}`} board={board} rows={rows} picks={picks} onPick={setFocus} />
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
