/** The acts of the drawn samples (Sample), each by the name a card's `shows` begins with; their rules are in Sample.module.css. */
import * as React from 'react';
import { ArrowRight, Check, Mic, Music2, MousePointer2, Play } from 'lucide-react';
import type { Stage } from './Sample';
import styles from './Sample.module.css';

type Vars = React.CSSProperties & Record<`--${string}`, string | number>;
const nth = (i: number): Vars => ({ '--i': i });
const parts = (text: string): string[] => text.split('|');
/* how wide words are, in letters of Chinese: how large they can be beside something */
const wide = (text: string): number => [...text].reduce((n, letter) => n + (letter > '\u2e7f' ? 1 : 0.66), 0);

/* what the person wrote, part by part: "Harbour Garden, 89 m², facing south" is a name and what is said of it */
const phrases = (text: string): string[] => text.split(/[，、。；;!！?？\n]+|,(?!\d)|\.(?=\s|$)/).map((part) => part.trim()).filter(Boolean);
/* the places of a journey, however they are parted */
const places = (text: string): string[] => text.split(/\s*(?:→|[-—=]+>|[—–~～]+|[，、,;；\n]|\s-\s|\sto\s|(?<=\S)到(?=\S))\s*/).map((place) => place.replace(/^从/, '').trim()).filter(Boolean).slice(0, 4);
const short = (text: string, most: number): string => {
  let said = '';
  for (const letter of text) { if (wide(said + letter) > most) return `${said.trimEnd()}…`; said += letter; }
  return said;
};
/**
 * Words of any length where `room` letters stand large, `line` of them in a row of a tall frame: longer ones are
 * smaller, and four times as many are all there is. Where every phrase fits a row, rows end with phrases.
 */
const Fit = ({ of, room, line }: { of: string; room: number; line: number }) => {
  const text = short(of, room * 4), longest = Math.max(1, ...text.split(/(?<=[，、。；！？\n])/).map(wide)), tight = line / longest;
  const size = Math.min(1, Math.sqrt(room / Math.max(1, wide(text))), tight > 0.68 ? tight : 1);
  return <span className={styles.fit} data-phrases={longest * size < line + 0.1 || undefined} style={{ fontSize: `${size.toFixed(2)}em` }}>{text}</span>;
};

/** Words that come one after another. */
const Parts = ({ of, as: As = 'span' }: { of: string; as?: 'span' | 'b' | 'li' }) => <>{(of ? parts(of) : []).map((part, i) => <As key={i} style={nth(i)}>{part}</As>)}</>;

/* a voice, or a piece of music, as bars: the same ones each time */
const LEVELS = Array.from({ length: 64 }, (_, i) => Math.round(18 + 78 * Math.abs(Math.sin(i * 1.73) * Math.cos(i * 0.61 + 0.4))));
const Bars = ({ count = 40, className, quiet }: { count?: number; className?: string | undefined; quiet?: (i: number) => boolean }) => (
  <div className={`${styles.bars} ${className ?? ''}`}>{LEVELS.slice(0, count).map((level, i) => <i key={i} data-quiet={quiet?.(i) || undefined} style={{ '--i': i, '--h': `${quiet?.(i) ? 9 : level}%` } as Vars} />)}</div>
);

/** Before and after in one frame, the line between them at `--split`. */
const Compare = ({ before, after }: { before: React.ReactNode; after: React.ReactNode }) => (
  <>
    <div className={styles.after}>{after}</div>
    <div className={styles.beforeSide}>{before}</div>
    <i className={styles.splitLine} />
  </>
);

/* the year that ends, or just did, and the one wished a happy one */
const YEARS = ((now) => { const over = now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear(); return { over, next: over + 1 }; })(new Date());

/* the near ones large and out of focus, the far ones many and small */
const Snow = ({ count = 34 }: { count?: number }) => (
  <div className={styles.snow}>{Array.from({ length: count }, (_, i) => {
    const near = i % 9 === 4;
    return <i key={i} data-near={near || undefined} style={{ '--x': `${(i * 61.8 + 7) % 100}%`, '--y': `${(i * 41.4 + 4) % 100}%`, '--s': `${near ? 3.2 + (i % 4) * 0.7 : 0.8 + ((i * 29) % 17) / 10}cqmin`, '--d': `${near ? 4 + (i % 3) : 6 + ((i * 13) % 7)}s`, '--o': near ? 0.5 : 0.55 + ((i * 7) % 5) / 10 } as Vars} />;
  })}</div>
);

/** A card of wishes: a photo, the feast's own words with the person's under them, and what it is dressed with. */
const Wishes = (s: Stage, feast: string, { words = feast, line = `${feast}Line`, parted = false }: { words?: string; line?: string; /** their line is facts, each apart */ parted?: boolean } = {}, dress?: React.ReactNode) => {
  const title = s.say(words), [who = '', ...facts] = parted ? phrases(s.told) : [s.told], told = [who, facts.join(' · ')].filter(Boolean).join('\n');
  /* a wish that says the feast's words itself needs them once */
  const alone = told.toLowerCase().includes(title.replace('\u200b', '').toLowerCase()), under = alone ? '' : told || s.ours(line);
  return (
    <div className={styles.wishes} data-feast={feast}>
      <div className={styles.wishesPic}>{s.pic()}</div>
      {dress}
      <div className={styles.wishesWords}><b>{alone ? <Fit of={told} room={10} line={5.6} /> : title}</b>{under ? <small><Fit of={under} room={26} line={14} /></small> : null}</div>
    </div>
  );
};
const Confetti = () => <div className={styles.confetti}>{Array.from({ length: 22 }, (_, i) => <i key={i} style={{ '--x': `${(i * 41 + 5) % 100}%`, '--y': `${(i * 23 + 3) % 62}%`, '--r': `${(i * 67) % 180}deg`, '--c': ['#ffd45c', '#ff6b5e', '#5fd0c5', '#ff9fc6', '#8f9bff'][i % 5]!, '--d': `${3 + (i % 5) * 0.6}s` } as Vars} />)}</div>;
const Baubles = () => (
  <div className={styles.baubles}>{[[7, 30, 11, '#c9363f'], [17, 16, 8, '#e0b45a'], [80, 12, 8, '#e0b45a'], [91, 24, 12, '#c9363f']].map(([x, y, size, colour], i) => <i key={i} style={{ '--x': `${x}%`, '--y': `${y}cqh`, '--s': `${size}cqmin`, '--c': String(colour), '--i': i } as Vars} />)}</div>
);
const FIREWORKS = [[17, 24, 14], [83, 18, 17], [94, 50, 8], [6, 52, 7]] as const;
const Fireworks = () => (
  <svg className={styles.fireworks} viewBox="0 0 100 62" preserveAspectRatio="xMidYMin slice">
    {FIREWORKS.map(([x, y, r], k) => (
      <g key={x} transform={`translate(${x} ${y})`} style={nth(k)}>
        {Array.from({ length: 22 }, (_, i) => {
          const turn = (i / 22) * Math.PI * 2, far = [1, 0.66, 0.86][i % 3]! * r, [cos, sin] = [Math.cos(turn), Math.sin(turn)];
          return <React.Fragment key={i}><path d={`M${cos * far * 0.34} ${sin * far * 0.34}L${cos * far * 0.9} ${sin * far * 0.9 + r * 0.04}`} /><circle cx={cos * far} cy={sin * far + r * 0.06} r={r * 0.026} /></React.Fragment>;
        })}
      </g>
    ))}
  </svg>
);

/* a map and the way across it, with its stops: one for a wide frame, one for a tall */
const MAPS = {
  wide: { box: [160, 100], water: 'M-10 78Q22 60 48 78T104 84 180 66V150H-10z', river: 'M122 -20Q112 16 126 34T118 74', wood: 'M58 -20q22 14 44 6t40 4V-40H58zM-10 8q18-6 26 10T6 46h-20z', roads: 'M-10 18Q50 6 80 24T180 12M-10 34Q50 22 80 40T180 28M-10 52Q50 40 80 58T180 46M40 -20Q52 30 36 110M96 -20Q84 40 104 110', way: 'M26 66C40 40 52 62 66 48S92 22 106 34 124 20 136 24', stops: [[26, 66], [66, 48], [106, 34], [136, 24]] },
  tall: { box: [100, 178], water: 'M-10 130Q18 118 40 132T110 124V200H-10z', river: 'M84 -10Q70 30 82 60T66 128', wood: 'M-10 20q26-10 34 14T10 70h-24zM70 78q22-6 40 8v34q-30 6-40-14z', roads: 'M-10 36Q30 24 54 44T120 34M-10 84Q30 72 54 92T120 82M30 -10Q44 60 26 140M68 -10Q58 70 74 140', way: 'M30 142C58 128 70 122 64 106S26 92 34 74 74 66 66 44', stops: [[30, 142], [64, 106], [34, 74], [66, 44]] },
} as const;
const Way = ({ shape, stops, day }: { shape: keyof typeof MAPS; stops: readonly string[]; day: string }) => {
  const { box: [w, h], water, river, wood, roads, way, stops: at } = MAPS[shape];
  return (
    <div className={styles.map} data-shape={shape}>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none"><path data-water="" d={water} /><path data-river="" d={river} /><path data-wood="" d={wood} /><path data-road="" d={roads} /><path data-way="" d={way} /><path data-way="" data-on="" pathLength="1" d={way} /></svg>
      <ol>{stops.map((stop, i) => <li key={i} style={{ '--i': i, '--x': `${(at[i]![0] / w) * 100}%`, '--y': `${(at[i]![1] / h) * 100}%` } as Vars}><i /><span><small>{day.replace('{n}', String(i + 1))}</small>{stop}</span></li>)}</ol>
    </div>
  );
};

/* a number from 0 to 1, the same each time */
const chance = (i: number, k: number): number => { const n = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return n - Math.floor(n); };
/* the way a light took through a room, in from the window and down to the floor */
const TRAILS = {
  wide: { box: [160, 100], at: (t: number) => [16 + 98 * t - 9 * Math.sin(t * 6.6), 7 + 70 * t ** 1.2 + 8 * Math.sin(t * 6.6 + 0.4)] },
  tall: { box: [100, 178], at: (t: number) => [50 + 24 * Math.sin(t * 7.2 + 0.4) * (1 - t * 0.35), -4 + 160 * t - 10 * Math.sin(t * 7.2)] },
} as const;
/** Someone was here: the light he left, and what still falls from it. */
const Trail = ({ shape }: { shape: keyof typeof TRAILS }) => {
  const id = React.useId().replace(/\W/g, '');
  const { box: [w, h], at } = TRAILS[shape], [x, y] = at(1);
  const way = `M${Array.from({ length: 72 }, (_, i) => at(i / 71).map((n) => n!.toFixed(1)).join(' ')).join('L')}`;
  return (
    <svg className={styles.trail} data-shape={shape} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`${id}w`} gradientUnits="userSpaceOnUse" x2={w * 0.8} y2={h * 0.9}><stop stopColor="#ffca66" stopOpacity="0" /><stop offset=".35" stopColor="#ffca66" stopOpacity=".55" /><stop offset="1" stopColor="#fff0c2" /></linearGradient>
        <radialGradient id={`${id}g`}><stop stopColor="#fff1c9" /><stop offset=".24" stopColor="#ffc861" stopOpacity=".66" /><stop offset="1" stopColor="#ff9a3d" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse data-glow="" cx={x} cy={y} rx="30" ry="19" fill={`url(#${id}g)`} />
      {['soft', 'fine'].map((line) => <path key={line} data-line={line} pathLength="1" d={way} stroke={`url(#${id}w)`} />)}
      {Array.from({ length: 96 }, (_, i) => {
        const t = chance(i, 1) ** 0.8, [u, v] = at(t), off = 3 + 9 * t;
        return <circle key={i} cx={(u! + off * (chance(i, 2) * 2 - 1)).toFixed(1)} cy={(v! + off * (chance(i, 3) * 2 - 1) + 3 * chance(i, 6)).toFixed(1)} r={(0.2 + chance(i, 4) ** 3 * 1.1).toFixed(2)} fill={chance(i, 5) > 0.45 ? '#fff2cc' : '#ffc861'} style={{ '--o': (0.35 + 0.65 * chance(i, 7)).toFixed(2), '--t': t.toFixed(2), '--i': i % 7 } as Vars} />;
      })}
    </svg>
  );
};

/** A page of an app, drawn: what is on a screen, or a website's. */
const Screen = () => (
  <div className={styles.screen}>
    <div data-bar=""><i /><i /><i /><span /></div>
    <div data-side=""><b /><i /><i /><i /><i /></div>
    <div data-main=""><h6 /><em />{[64, 46, 78, 52, 70, 38].map((w, i) => <span key={i} style={{ '--w': `${w}%`, '--i': i } as Vars}><i /><u /></span>)}</div>
  </div>
);

/** A letter out of its envelope, sealed. */
const Letter = ({ s, from }: { s: Stage; from: string }) => {
  /* "Leo, 5. Learned to ride a bike": whose it is, and what it tells them */
  const [name = s.say('letterName'), ...about] = phrases(s.told);
  return (
    <>
      <div className={styles.envelope} />
      <div className={styles.letter}>
        <b><Fit of={s.say('letter').replace('{name}', short(name, 12))} room={9} line={7} /></b>
        {about.length ? <p><Fit of={about.join(/^\p{Script=Latin}/u.test(name) ? ', ' : '，')} room={22} line={10} /></p> : null}
        {[94, 88, 96, 74].slice(about.length ? 2 : 0).map((w, i) => <i key={i} style={{ '--w': `${w}%`, '--i': i } as Vars} />)}
        <small>{from}</small><span />
      </div>
    </>
  );
};

/* the pictures of ours a film to remember has, by whom or what it is of */
const REMEMBERED: Readonly<Record<string, readonly string[]>> = { family: ['family', 'picnic', 'toast'], love: ['rings', 'beach', 'wedding'], child: ['cake', 'picnic', 'family'], trip: ['coast', 'alley', 'hiker'], graduation: ['crowd', 'team', 'toast'], farewell: ['train', 'sunrise', 'street'] };

export const ACTS: Readonly<Record<string, (s: Stage) => React.ReactNode>> = {
  /* ── a video, better ── */
  captions: (s) => <>{s.pic()}<p className={styles.cap} style={{ '--fit': Math.min(1, Math.sqrt(9 / wide(s.say('captions')))).toFixed(2) } as Vars}><Parts of={s.say('captions')} /></p></>,
  /* two words either side of who talks, or a title beside them, as large as its longest word has room for: by its look */
  package: (s) => (
    <>
      {s.pic()}
      {s.look === 'bold' || s.look === 'tech'
        ? <div className={styles.behind} data-pair="" style={{ '--f': Math.min(44, 60 / Math.max(...parts(s.say('talkPair')).map(wide))) } as Vars}><b><Parts of={s.say('talkPair')} /></b><small>{s.say('talkSmall')} {s.say('talkBig')}</small></div>
        : <div className={styles.behind} style={{ '--n': (Math.max(...s.say('talkBig').split(' ').map(wide)) * 1.1).toFixed(2) } as Vars}><small>{s.say('talkSmall')}</small><b>{s.say('talkBig')}</b></div>}
      {s.cut(styles.front)}
      <ol className={styles.points}><Parts of={s.say('talkPoints')} as="li" /></ol>
    </>
  ),
  trim: (s) => (
    <>
      {s.pic()}
      <div className={styles.desk}>
        <p>{parts(s.say('trim')).map((word, i) => <span key={word} data-out={word.startsWith('~') || undefined} style={nth(i)}>{word.replace(/^~/, '')}</span>)}</p>
        <Bars count={46} quiet={(i) => (i > 9 && i < 15) || (i > 26 && i < 33)} />
        <i className={styles.head} />
      </div>
    </>
  ),
  shorts: (s) => (
    <>
      {s.pic(0, styles.dim)}
      <div className={styles.frames}>{[1, 0, 2].map((i) => <figure key={i} style={nth(i)}>{s.pic(i)}<figcaption>{parts(s.say('shorts'))[i]}</figcaption></figure>)}</div>
    </>
  ),
  script: (s) => (
    <>
      {s.pic(0, styles.aside)}
      <div className={styles.paper}>
        <h6>{s.say('script')}</h6>
        {parts(s.say('scriptLines')).map((line, i) => <p key={line} style={nth(i)} data-on={i === 1 || undefined}>{line}<small>{[0, 1, 2].map((k) => <i key={k} data-on={k === (i + 1) % 3 || undefined} />)}</small></p>)}
      </div>
      <b className={styles.chip} data-at="end"><Check strokeWidth={3} />{s.say('take').replace('{n}', '3')}</b>
    </>
  ),
  notes: (s) => (
    <>
      {s.pic(0, styles.dim)}
      <div className={styles.notes}>{parts(s.say('notes')).map((note, i) => <p key={note} style={nth(i)}><time>{['04:12', '18:36', '41:05'][i]}</time>{note}</p>)}</div>
      <Bars count={56} className={styles.foot} quiet={(i) => !(i > 4 && i < 12) && !(i > 22 && i < 31) && !(i > 43 && i < 52) && i % 3 !== 0} />
    </>
  ),
  montage: (s) => (
    <>
      <div className={styles.cuts}>{Array.from({ length: 4 }, (_, i) => <div key={i} style={nth(i)}>{s.pic(i)}</div>)}</div>
      <div className={styles.strip}>{Array.from({ length: 4 }, (_, i) => <span key={i} style={nth(i)}>{s.pic(i)}</span>)}</div>
      <Bars count={44} className={styles.beat} />
    </>
  ),
  reframe: (s) => (
    <>
      {s.pic(0, styles.dim)}
      <div className={styles.window}>{s.pic()}<i /><i /><i /><i /></div>
      <b className={styles.ratio}><i />16:9<ArrowRight strokeWidth={2.4} /><i data-tall="" />9:16</b>
    </>
  ),
  /* with no look picked it is as the person wrote: their words, on no place of ours */
  background: (s) => <Compare before={s.pic()} after={<><div className={styles.place}>{!s.look ? <b><Fit of={s.told} room={18} line={6.6} /></b> : s.look === 'plain' ? null : s.pic({ cafe: 'cafe', city: 'neon', sunset: 'sunrise' }[s.look] ?? 'cafe')}</div>{s.cut() ?? (s.look ? s.pic() : null)}</>} />,
  /* ours are made worse for it; the person's is as it is */
  beauty: (s) => <Compare before={s.pic(0, s.own ? undefined : styles.dull)} after={s.pic(0, styles.glow)} />,
  grade: (s) => <Compare before={s.pic(0, s.own ? undefined : styles.flat)} after={s.pic(0, styles.graded)} />,
  steady: (s) => (
    <>
      {s.pic(0, styles.drift)}
      <svg className={styles.paths} viewBox="0 0 160 100" preserveAspectRatio="none">
        <path d="M0 63L7 55 13 69 21 52 28 66 35 50 43 68 50 54 58 71 66 51 73 65 80 48" data-rough="" />
        <path d="M80 48C104 40 132 47 160 38" />
      </svg>
      <i className={styles.knot} />
    </>
  ),
  screen: (s) => <div className={styles.recorded}>{s.own ? s.pic() : <Screen />}<i className={styles.ring} /><MousePointer2 className={styles.pointer} strokeWidth={1.6} /><b className={styles.callout}><em>1</em>{s.say('screenStep')}</b></div>,
  translate: (s) => {
    const into = s.pick('language') ?? 'en';
    const from = into === 'en' ? 'zh-CN' : 'en';
    return (
      <>
        {s.pic()}
        <b className={styles.tongues}><span>{from.slice(0, 2).toUpperCase()}</span><ArrowRight strokeWidth={2.6} /><span data-on="">{into.slice(0, 2).toUpperCase()}</span></b>
        <p className={styles.said}><small lang={from}>{s.say(`speech_${from}`)}</small><span key={into} lang={into}>{s.say(`speech_${into}`)}</span></p>
      </>
    );
  },
  voice: (s) => <>{s.pic()}<p className={styles.cap}>{s.told ? <Fit of={s.told} room={24} line={11} /> : <Parts of={s.say('voice')} />}</p><div className={styles.pill}><span><Mic strokeWidth={2.2} /></span><Bars count={20} /></div></>,
  music: (s) => <>{s.pic()}<Bars count={52} className={styles.tune} /><b className={styles.chip} data-at="start"><Music2 strokeWidth={2.4} /><i /><i /><i /><i /></b></>,

  /* ── one photo ── */
  alive: (s) => (
    <>
      <div className={styles.moving}>{s.pic()}{s.cut(styles.nearer)}</div>
      <figure className={styles.print}>{s.pic()}<figcaption>{s.say('original')}</figcaption></figure>
    </>
  ),
  old: (s) => <Compare before={s.own ? s.pic() : <>{s.pic(0, styles.faded)}<svg className={styles.scratches} viewBox="0 0 160 100" preserveAspectRatio="none"><path d="M22 0q4 40-3 100M58 0q-3 52 4 100M9 30l38 44M50 12l-30 26" /></svg></>} after={s.pic(0, styles.restored)} />,
  snow: (s) => <>{s.pic(0, styles.cold)}<i className={styles.frost} /><Snow count={72} /></>,
  santa: (s) => <>{s.pic(0, styles.night)}<Trail shape="wide" /><Trail shape="tall" /><div className={styles.rec}><i />REC<time>00:24:07</time></div></>,
  style: (s) => {
    const all = ['anime', 'watercolor', 'clay', 'comic', 'poster', 'papercut'];
    return s.look ? <>{s.pic(s.look)}{s.own ? <figure className={styles.print}>{s.pic()}<figcaption>{s.say('yourPhoto')}</figcaption></figure> : null}</> : <div className={styles.slices}>{all.slice(0, 5).map((name, i) => <div key={name} style={nth(i)}>{s.pic(name)}</div>)}</div>;
  },

  /* ── made from scratch ── */
  product: (s) => (
    <div className={styles.ground}>
      <b className={styles.huge}><Fit of={phrases(s.told)[0] ?? s.say('product')} room={8} line={s.own ? 3.4 : 4.4} /></b>
      <div className={styles.thing}>{s.cut() ?? <div className={styles.framed}>{s.pic()}</div>}</div>
      <ul className={styles.tags}><Parts of={s.told ? phrases(s.told).slice(1, 4).map((point) => short(point, 10)).join('|') : s.ours('productPoints')} as="li" /></ul>
    </div>
  ),
  site: (s) => (
    <div className={styles.ground}>
      <div className={styles.browser}><div data-bar=""><i /><i /><i /><span>yourbrand.com</span></div><div data-main="">{s.pic('speaker')}<b>{s.say('site')}</b></div></div>
      <ul className={styles.tags}><Parts of={s.say('sitePoints')} as="li" /></ul>
    </div>
  ),
  app: (s) => (
    <div className={styles.ground}>
      <b className={styles.beside}><Fit of={s.said('appStep')} room={14} line={4.8} /></b>
      <div className={styles.phone}>{s.own ? s.pic() : <><h6>{s.say('appName')}</h6><div>{Array.from({ length: 21 }, (_, i) => <i key={i} data-on={i === 11 || undefined}>{i + 4}</i>)}</div><p /><p data-on="" /><p /><em><Check strokeWidth={3} /></em></>}<i className={styles.ring} /></div>
    </div>
  ),
  shop: (s) => <><div className={styles.slices}>{[1, 0, 2].map((i) => <div key={i} style={nth(i)}>{s.pic(i)}</div>)}</div><div className={styles.sign}>{(([name = s.say('shop'), ...line]) => <><b><Fit of={name} room={11} line={4.8} /></b>{line.length || s.ours('shopLine') ? <small><Fit of={line.join(' · ') || s.ours('shopLine')} room={24} line={14} /></small> : null}</>)(phrases(s.told))}</div></>,
  house: (s) => (
    <>
      <div className={styles.cuts}>{[0, 1, 2].map((i) => <div key={i} style={nth(i)}>{s.pic(i)}</div>)}</div>
      <svg className={styles.plan} viewBox="0 0 60 44"><path data-on="" d="M2 2h24v22H2z" /><path d="M26 2h32v26H36M26 24v18H2V24M26 42h32V28" /><path d="M26 30v5M36 28h8M14 24h6" data-door="" /></svg>
      <p className={styles.lower}>{(([name = s.say('house'), ...facts]) => <><b><Fit of={name} room={14} line={9} /></b>{facts.length || s.ours('houseLine') ? <small><Fit of={facts.join(' · ') || s.ours('houseLine')} room={26} line={16} /></small> : null}</>)(phrases(s.told))}</p>
    </>
  ),
  logo: (s) => <div className={styles.ground}><div className={styles.mark}>{s.own ? s.pic() : <svg viewBox="0 0 48 48"><path d="M24 4a20 20 0 1 0 20 20" /><path d="M24 14a10 10 0 1 0 10 10" /><circle cx="38" cy="10" r="5" /></svg>}<i /></div></div>,
  pages: (s) => (
    <div className={styles.ground}>
      <div className={styles.deck}><i /><i /><div><div><b>{s.say('slides')}</b><Parts of={s.say('slidesPoints')} /></div>{s.pic()}</div></div>
      <div className={styles.pill}><span><Mic strokeWidth={2.2} /></span><Bars count={20} /></div>
    </div>
  ),
  report: (s) => (
    <div className={styles.ground}>
      <b className={styles.numeral}>{YEARS.over}</b>
      <div className={styles.counts}><b>{s.say('report')}</b>{s.told ? <em><Fit of={s.told} room={14} line={4.4} /></em> : ['1,284', '36', '9'].map((n, i) => <p key={n} style={nth(i)}><strong>{n}</strong><span>{parts(s.say('reportPoints'))[i]}</span></p>)}</div>
    </div>
  ),
  chart: (s) => (
    <div className={styles.ground}>
      <p className={styles.headline}>{s.told ? <b><Fit of={s.told} room={5} line={3.6} /></b> : <><small>{s.say('chart')}</small><b>+186%</b></>}</p>
      <div className={styles.columns}>{[18, 24, 22, 34, 41, 38, 54, 66, 82, 100].map((h, i) => <i key={i} style={{ '--h': `${h}%`, '--i': i } as Vars} />)}</div>
    </div>
  ),
  gala: (s) => <><div className={styles.ground}>{s.pic()}</div><div className={styles.gala}><small>{YEARS.over}</small>{(([name = s.say('gala'), ...line]) => <><b><Fit of={name} room={8} line={4.4} /></b>{s.told && !line.length ? null : <p><Fit of={line.join(' · ') || s.say('galaLine')} room={22} line={14} /></p>}</>)(phrases(s.told))}</div></>,
  explain: (s) => (
    <div className={styles.board}>
      <svg viewBox="0 0 160 90">
        <circle cx="24" cy="18" r="21" data-glow="" /><circle cx="24" cy="18" r="9.5" data-sun="" />
        <path data-air="" d="M-40 130Q80 -2 200 130z" /><path data-air="" d="M-40 138Q80 16 200 138z" /><path data-earth="" d="M-40 146Q80 24 200 146z" />
        {/* white light is every colour; the blue of it is thrown about, the rest goes on */}
        <g data-beam="">{['#ff6b5e', '#ffb03a', '#ffe66b', '#6fd79a', '#4aa3ff'].map((colour, i) => <path key={colour} d="M33 22L90 46" transform={`translate(${(i - 2) * -0.62} ${(i - 2) * 1.45})`} stroke={colour} />)}</g>
        <g data-rest="">{['#ff6b5e', '#ffb03a', '#ffe66b', '#6fd79a'].map((colour, i) => <path key={colour} d="M90 46L128 62" transform={`translate(${(i - 2) * -0.62} ${(i - 2) * 1.45})`} stroke={colour} />)}</g>
        <g data-blue="">{Array.from({ length: 12 }, (_, i) => <path key={i} d={`M8 0H${i % 2 ? 19 : 25}`} transform={`translate(90 47) rotate(${i * 30 - 4})`} style={nth(i)} />)}<circle cx="90" cy="47" r="4.4" /></g>
      </svg>
      <p><b><Fit of={s.said('explain')} room={18} line={7.6} /></b></p>
      <ul><Parts of={s.ours('explainPoints')} as="li" /></ul>
    </div>
  ),
  article: (s) => (
    <div className={styles.ground}>
      <div className={styles.page}><b>{s.say('article')}</b>{[96, 88, 93, 70].map((w, i) => <i key={i} style={{ '--w': `${w}%` } as Vars} />)}<mark>{s.say('articleLine')}</mark>{[90, 97, 62].map((w, i) => <i key={i} style={{ '--w': `${w}%` } as Vars} />)}</div>
      <figure className={styles.shot}>{s.pic()}<figcaption>{s.say('articleLine')}</figcaption></figure>
    </div>
  ),
  book: (s) => (
    <div className={styles.board}>
      <div className={styles.book}><div className={styles.cover}><b><Fit of={s.said('book')} room={14} line={5.6} /></b><i /></div><div className={styles.leaf}>{[92, 84, 95].map((w, i) => <i key={i} style={{ '--w': `${w}%` } as Vars} />)}{s.told ? null : <mark>{s.say('bookLine')}</mark>}{[88, 60].map((w, i) => <i key={i} style={{ '--w': `${w}%` } as Vars} />)}</div></div>
    </div>
  ),
  route: (s) => <>{(['wide', 'tall'] as const).map((shape) => <Way key={shape} shape={shape} stops={places(s.told).length ? places(s.told) : parts(s.say('route'))} day={s.say('routeDays')} />)}</>,

  /* ── for someone ── */
  birthday: (s) => Wishes(s, 'birthday', {}, <Confetti />),
  wedding: (s) => Wishes(s, 'wedding', { parted: true }),
  christmas: (s) => Wishes(s, 'christmas', {}, <><Baubles /><Snow count={22} /></>),
  newyear: (s) => Wishes(s, 'newyear', { words: 'newYear', line: 'newYearLine' }, <><b className={styles.next}>{YEARS.next}</b><Fireworks /></>),
  spring: (s) => Wishes(s, 'spring'),
  letter: (s) => <><Letter s={s} from={s.say('letterFrom')} /><Snow count={16} /></>,
  kings: (s) => <><svg className={styles.star} viewBox="-20 -20 40 40"><path d="M0-18 2.4-2.4 18 0 2.4 2.4 0 18-2.4 2.4-18 0-2.4-2.4z" /><path d="M0-9 1.4-1.4 9 0 1.4 1.4 0 9-1.4 1.4-9 0-1.4-1.4z" transform="rotate(45)" /></svg><Letter s={s} from={s.say('letterKings')} /></>,
  prints: (s) => {
    const of = s.pick('occasion') ?? 'family', dated = of === 'family' && s.ours('memoryLine');
    return <div className={styles.table}>{[2, 1, 0].map((i) => <figure key={`${of} ${i}`} style={nth(i)}>{s.pic(s.own ? i : REMEMBERED[of]?.[i] ?? i)}{i || !dated ? null : <figcaption>{dated}</figcaption>}</figure>)}<p><b><Fit of={s.said(`memory_${of}`)} room={13} line={9} /></b></p></div>;
  },
  year: (s) => <div className={styles.months}>{Array.from({ length: 12 }, (_, i) => <div key={i} style={nth(i)}>{s.pic(i)}<small>{i + 1}</small></div>)}<p><b>{YEARS.over}</b><small><Fit of={s.said('year')} room={16} line={11} /></small></p></div>,
  story: (s) => <div className={styles.pair}><div>{s.pic(0)}</div><div>{s.pic(1)}</div>{s.told || s.own ? <p data-told=""><b>{s.say('story')}</b>{s.told ? <small><Fit of={s.told} room={26} line={15} /></small> : null}</p> : <p><small>{YEARS.over - 7}</small><b>{s.say('story')}</b><small>{YEARS.over}</small></p>}</div>,

  /* ── music ── */
  lyrics: (s) => <>{s.pic()}<p className={styles.lines}><Parts of={s.say('lyrics')} as="b" /></p></>,
  rings: (s) => (
    <div className={styles.disc}>
      {s.pic(0, styles.dim)}
      <svg viewBox="-50 -50 100 100">{LEVELS.map((level, i) => <path key={i} d={`M0 -27V${-29 - level * 0.14}`} transform={`rotate(${(i / LEVELS.length) * 360})`} style={nth(i)} />)}</svg>
      <div>{s.pic()}</div>
    </div>
  ),
  song: (s) => <div className={styles.sleeve}>{s.pic(0, styles.dim)}<i className={styles.vinyl}><u /></i><div data-front="">{s.pic()}</div><div data-words=""><b><Fit of={s.said('song')} room={14} line={8} /></b><small>{s.say('songLine')}</small><Bars count={26} /></div></div>,

  /* ── someone's video, followed ── */
  remake: (s) => (
    <div className={styles.twice}>
      {s.pic(1, styles.dim)}
      <figure><div>{s.pic('ramen')}<p><Parts of={s.say('remake')} /></p><Play strokeWidth={0} fill="currentColor" /></div><figcaption>{s.say('reference')}</figcaption></figure>
      <ArrowRight className={styles.then} strokeWidth={2.4} />
      <figure data-yours="" data-shape={s.pick('shape')}><div>{s.own ? s.pic() : s.pic('latte')}<p>{s.told ? <Fit of={s.told} room={10} line={5} /> : <Parts of={s.say('remakeYours')} />}</p></div><figcaption>{s.say('yours')}</figcaption></figure>
    </div>
  ),
};
