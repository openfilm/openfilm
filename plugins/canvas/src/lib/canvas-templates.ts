/**
 * Canvas templates: parts of a board kept to be laid down again (plugins/canvas/templates.mjs keeps the person's
 * own), and the ones OpenFilm comes with, ways of working to start from. A template's board starts at 0, 0; laid down,
 * every node is new (copyOf).
 */
import { CARD_H, CUT_W, MAKE_W, NOTE_W, cardWidth, inputsKey, inputsOf, type CanvasDoc, type CanvasEdge, type CanvasNode, type GroupColor, type MediaOf } from './canvas.ts';

/**
 * `about`: what laying it down gets, in a line; `flow`: what it is made of, in order, as its card draws it (OpenFilm's
 * own); `made`: a finished one, its nodes showing files of ../../samples by name, copied into the project as it is laid down
 */
export interface CanvasTemplate { id: string; name: string; nodes: number; builtIn?: boolean; about?: string; made?: boolean; flow?: Array<'note' | 'image' | 'video' | 'cut'> }

/** where a group's nodes start in it, and the room between them */
const PAD = 32;
const HEAD = 52;
const GAP = 60;
/** every card's height: a 16:9 one is MAKE_W wide */
const MAKE_H = CARD_H;

/** between one group and the next */
const APART = 80;
/** a card and the room under it */
const ROW = MAKE_H + GAP;

type Say = (key: string) => string;

const group = (id: string, name: string, x: number, y: number, w: number, h: number): CanvasNode => ({ id, x, y, w, h, group: name, color: 'gray' });
const note = (id: string, parent: string | undefined, title: string, text: string, x: number, y: number, w: number, h: number, color?: GroupColor): CanvasNode =>
  ({ id, x, y, w, h, text, title, ...(color ? { color } : {}), ...(parent ? { parent } : {}) });
const wire = (from: string, to: string, order = 0): CanvasEdge => ({ id: `${from}-${to}`, from, to, order });
/** a making node with what it made */
const made = (id: string, parent: string, at: { x: number; y: number; w?: number; h?: number }, of: Pick<CanvasNode, 'make' | 'prompt' | 'title' | 'opts' | 'preset' | 'versions'>): CanvasNode =>
  ({ id, w: MAKE_W, h: MAKE_H, ...at, ...of, ...(of.versions ? { path: of.versions.at(-1)! } : {}), parent });

/**
 * A short film finished, from its idea to its sound: a column each for the words, the pictures, the clips made from
 * them, then the cut with the sound under it. The look is wired into every picture, each picture into its clip, the
 * clips into the cut. Only its voice-over is still to be made, in a voice the person picks.
 */
function video(say: Say, word: Say): CanvasDoc {
  const column = PAD + MAKE_W + PAD;
  const tall = HEAD + 4 * ROW - GAP + PAD;
  const ideas = PAD + NOTE_W + PAD;
  const pictures = ideas + APART;
  const clips = pictures + column + APART;
  const last = clips + column + APART;
  /* two cards side by side in it */
  const second = PAD + NOTE_W + GAP;
  const wide = second + NOTE_W + PAD;
  const shots = [
    { id: 'train', files: ['train.webp'], camera: 'film35|auto|auto|2_8', effect: 'handheld' },
    { id: 'hiker', files: ['hiker.webp'], camera: 'mirrorless|wide|auto|8', effect: 'pushIn' },
    /* made twice: the first kept as its earlier version */
    { id: 'town', files: ['town.webp', 'coast.webp'], camera: 'mirrorless|wide|auto|11', effect: 'track' },
    { id: 'sunrise', files: ['sunrise.webp'], camera: 'drone|auto|auto|auto', effect: 'timelapse' },
  ];
  const clip: Record<string, string> = { train: 'train.mp4', hiker: 'hiker.mp4', town: 'coast.mp4', sunrise: 'sunrise.mp4' };
  return {
    nodes: [
      group('ideas', say('trip.ideas'), 0, 0, ideas, tall),
      group('pictures', say('trip.pictures'), pictures, 0, column, tall),
      group('clips', say('trip.clips'), clips, 0, column, tall),
      group('film', say('trip.film'), last, 0, wide, HEAD + MAKE_H + PAD),
      group('sound', say('trip.sound'), last, HEAD + MAKE_H + PAD + APART, wide, HEAD + 2 * ROW - GAP + PAD),
      note('guide', 'ideas', say('start'), say('trip.guide'), PAD, HEAD, NOTE_W, 700, 'yellow'),
      note('story', 'ideas', say('trip.storyTitle'), say('trip.story'), PAD, HEAD + 760, NOTE_W, 480),
      note('look', 'ideas', say('trip.lookTitle'), say('trip.look'), PAD, HEAD + 1300, NOTE_W, 280),
      ...shots.map(({ id, files, camera }, i) => made(id, 'pictures', { x: PAD, y: HEAD + i * ROW },
        { make: 'image', title: say(`trip.${id}`), prompt: say(`trip.${id}Prompt`), opts: { ratio: '16:9', camera }, versions: files })),
      ...shots.map(({ id, effect }, i) => made(`${id}Clip`, 'clips', { x: PAD, y: HEAD + i * ROW },
        { make: 'video', title: word(`effects.names.${effect}`), prompt: say(`trip.${id}Move`), opts: { ratio: '16:9', effect }, versions: [clip[id]!] })),
      { id: 'cut', x: PAD, y: HEAD, w: CUT_W, h: MAKE_H, cut: true, parent: 'film' },
      note('next', 'film', say('next'), say('trip.next'), second, HEAD, NOTE_W, MAKE_H),
      made('voice', 'sound', { x: PAD, y: HEAD, w: NOTE_W }, { make: 'tts', title: say('trip.voiceTitle'), prompt: say('trip.voice') }),
      note('voicing', 'sound', say('trip.voicingTitle'), say('trip.voicing'), second, HEAD, NOTE_W, MAKE_H),
      made('sea', 'sound', { x: PAD, y: HEAD + ROW, w: NOTE_W }, { make: 'sfx', title: say('trip.seaTitle'), prompt: say('trip.sea'), versions: ['sea.mp3'] }),
      made('score', 'sound', { x: second, y: HEAD + ROW, w: NOTE_W }, { make: 'music', title: say('trip.scoreTitle'), prompt: say('trip.score'), versions: ['score.mp3'] }),
    ],
    edges: shots.flatMap(({ id }, i) => [wire('look', id), wire(id, `${id}Clip`), wire(`${id}Clip`, 'cut', i)]),
  };
}

/**
 * What can be done with a picture, each way with its results: one made from words; one worked on further (its color, its
 * shape, its subject cut out), each a picture of its own beside it; and six in six styles.
 */
function picture(say: Say, word: Say): CanvasDoc {
  const left = NOTE_W + APART;
  const wide = PAD + NOTE_W + GAP + MAKE_W + PAD;
  const below = HEAD + MAKE_H + PAD + APART;
  const right = left + wide + APART;
  /* what was made of the picture, small, under one another at its right */
  const small = PAD + MAKE_W + GAP;
  const low = Math.round((NOTE_W * 9) / 16);
  const edits = HEAD + low + GAP + NOTE_W + GAP + low;
  const styles = [
    { file: 'anime', style: 'anime' }, { file: 'watercolor', style: 'watercolor' }, { file: 'comic', style: 'comic' },
    { file: 'clay', style: 'clay' }, { file: 'papercut', style: 'papercraft' }, { file: 'tram', style: 'picturebook' },
  ];
  return {
    nodes: [
      group('words', say('looks.words'), left, 0, wide, HEAD + MAKE_H + PAD),
      group('edits', say('looks.edits'), left, below, wide, edits + PAD),
      group('styles', say('looks.styles'), right, 0, PAD + 2 * MAKE_W + GAP + PAD, HEAD + 3 * ROW - GAP + PAD),
      note('guide', undefined, say('start'), say('looks.guide'), 0, 0, NOTE_W, 860, 'yellow'),
      note('idea', 'words', say('looks.ideaTitle'), say('looks.idea'), PAD, HEAD, NOTE_W, MAKE_H),
      made('coast', 'words', { x: PAD + NOTE_W + GAP, y: HEAD }, { make: 'image', title: say('trip.town'), prompt: '', opts: { ratio: '16:9' }, versions: ['coast.webp'] }),
      made('hiker', 'edits', { x: PAD, y: HEAD }, { make: 'image', title: say('looks.original'), prompt: say('trip.hikerPrompt'), opts: { ratio: '16:9' }, versions: ['hiker.webp'] }),
      note('tools', 'edits', say('looks.toolsTitle'), say('looks.tools'), PAD, HEAD + ROW, MAKE_W, edits - HEAD - ROW),
      { id: 'color', x: small, y: HEAD, w: NOTE_W, h: low, path: 'hiker-dusk.webp', title: word('names.adjust'), parent: 'edits' },
      { id: 'square', x: small, y: HEAD + low + GAP, w: NOTE_W, h: NOTE_W, path: 'hiker-square.webp', title: word('names.crop'), parent: 'edits' },
      made('cutout', 'edits', { x: small, y: edits - low, w: NOTE_W, h: low }, { make: 'image', prompt: '', preset: 'cutout', opts: { ratio: '16:9' }, versions: ['hiker-cut.webp'] }),
      ...styles.map(({ file, style }, i) => made(file, 'styles', { x: PAD + (i % 2) * (MAKE_W + GAP), y: HEAD + Math.floor(i / 2) * ROW },
        { make: 'image', title: word(`styles.names.${style}`), prompt: say(`looks.${file}Prompt`), opts: { ratio: '16:9', style }, versions: [`${file}.webp`] })),
    ],
    edges: [wire('idea', 'coast'), wire('hiker', 'color'), wire('hiker', 'square'), wire('hiker', 'cutout')],
  };
}

/** What a file is by its name: all that is known of one before the project lists it. */
const mediaByName: MediaOf = (path) => (/\.(webp|png|jpe?g)$/i.test(path) ? 'image' : /\.(mp4|webm|mov)$/i.test(path) ? 'video' : /\.(mp3|wav|m4a)$/i.test(path) ? 'audio' : null);

/** A finished template's board, its files where they were copied to: each making node noted as asked what it says now,
 * so what is changed after is told from what is not (isStale). */
export function notedAsMade(doc: CanvasDoc): CanvasDoc {
  return { ...doc, nodes: doc.nodes.map((n) => (n.make && n.path ? { ...n, made: inputsKey(n, inputsOf(doc, n.id, mediaByName)) } : n)) };
}

/**
 * The templates OpenFilm comes with, in the person's words (`say`: a canvas.templates string; `word`: any of the
 * canvas's). The first two are finished, with everything in them to open, change and make again:
 *   · video: a short travel film, from its idea to its sound
 *   · picture: one from words, one worked on further, six styles
 * The others are ways of working whose words are left for the person to write (each note says what, from what it feeds):
 *   · character: who they are → their portrait → their front, side and back from it, to keep them the same in every shot
 *   · storyboard: three shots, a row each: an idea and its picture
 *   · episode: a character, then three shots each made with them (a picture, then its clip), cut together onto the timeline
 */
export function builtInTemplates(say: Say, word: Say = say): Array<CanvasTemplate & { doc: CanvasDoc }> {
  const film = video(say, word);
  const looks = picture(say, word);
  /* a row a shot: its idea, then its picture, so the wires run left to right */
  const row = ROW;
  const shots = [0, 1, 2];
  const storyboard: CanvasDoc = {
    nodes: [
      { id: 'g', x: 0, y: 0, w: PAD + NOTE_W + GAP + MAKE_W + PAD, h: HEAD + shots.length * row - GAP + PAD, group: say('storyboard'), color: 'gray' },
      ...shots.flatMap((i) => [
        { id: `beat${i}`, x: PAD, y: HEAD + i * row, w: NOTE_W, h: MAKE_H, text: '', parent: 'g' },
        { id: `frame${i}`, x: PAD + NOTE_W + GAP, y: HEAD + i * row, w: MAKE_W, h: MAKE_H, make: 'image' as const, prompt: '', opts: { ratio: '16:9' }, parent: 'g' },
      ]),
    ],
    edges: shots.map((i) => ({ id: `e${i}`, from: `beat${i}`, to: `frame${i}`, order: 0 })),
  };
  /* a portrait is narrower than a shot, as high */
  const PORTRAIT_W = cardWidth('3:4');
  /* who they are, their portrait, and their turnaround made from it */
  const character: CanvasDoc = {
    nodes: [
      { id: 'g', x: 0, y: 0, w: PAD + NOTE_W + GAP + PORTRAIT_W + GAP + MAKE_W + PAD, h: HEAD + MAKE_H + PAD, group: say('character'), color: 'gray' },
      { id: 'who', x: PAD, y: HEAD, w: NOTE_W, h: MAKE_H, text: '', parent: 'g' },
      { id: 'look', x: PAD + NOTE_W + GAP, y: HEAD, w: PORTRAIT_W, h: MAKE_H, make: 'image', prompt: say('portraitPrompt'), opts: { ratio: '3:4' }, parent: 'g' },
      { id: 'turn', x: PAD + NOTE_W + GAP + PORTRAIT_W + GAP, y: HEAD, w: MAKE_W, h: MAKE_H, make: 'image', prompt: say('turnaroundPrompt'), opts: { ratio: '16:9' }, parent: 'g' },
    ],
    edges: [{ id: 'e1', from: 'who', to: 'look', order: 0 }, { id: 'e2', from: 'look', to: 'turn', order: 0 }],
  };
  /*
   * the character on the first row (who, then their portrait), and under the portrait a row a shot: its idea, its
   * picture (made with the portrait), its clip; the three clips cut together at the end. Every wire runs rightwards.
   */
  const col = (i: number) => PAD + NOTE_W + GAP + i * (MAKE_W + GAP);
  const top = HEAD + MAKE_H + GAP;
  const episode: CanvasDoc = {
    nodes: [
      { id: 'g', x: 0, y: 0, w: col(3) + CUT_W + PAD, h: top + shots.length * row - GAP + PAD, group: say('episode'), color: 'gray' },
      { id: 'who', x: PAD, y: HEAD, w: NOTE_W, h: MAKE_H, text: '', parent: 'g' },
      { id: 'look', x: col(0), y: HEAD, w: PORTRAIT_W, h: MAKE_H, make: 'image', prompt: say('portraitPrompt'), opts: { ratio: '3:4' }, parent: 'g' },
      ...shots.flatMap((i) => {
        const y = top + i * row;
        return [
          { id: `beat${i}`, x: col(0), y, w: NOTE_W, h: MAKE_H, text: '', parent: 'g' },
          { id: `frame${i}`, x: col(1), y, w: MAKE_W, h: MAKE_H, make: 'image' as const, prompt: say('samePerson'), opts: { ratio: '16:9' }, parent: 'g' },
          { id: `clip${i}`, x: col(2), y, w: MAKE_W, h: MAKE_H, make: 'video' as const, prompt: '', opts: { ratio: '16:9' }, parent: 'g' },
        ];
      }),
      { id: 'cut', x: col(3), y: top + row, w: CUT_W, h: MAKE_H, cut: true, parent: 'g' },
    ],
    edges: [
      { id: 'e0', from: 'who', to: 'look', order: 0 },
      ...shots.flatMap((i) => [
        { id: `b${i}`, from: `beat${i}`, to: `frame${i}`, order: 0 },
        { id: `c${i}`, from: 'look', to: `frame${i}`, order: 1 },
        { id: `m${i}`, from: `frame${i}`, to: `clip${i}`, order: 0 },
        { id: `k${i}`, from: `clip${i}`, to: 'cut', order: i },
      ]),
    ],
  };
  return [
    { id: 'builtin:clip', name: say('clip'), about: say('clipAbout'), flow: ['note', 'image', 'video', 'cut'], nodes: film.nodes.length, builtIn: true, made: true, doc: film },
    { id: 'builtin:picture', name: say('picture'), about: say('pictureAbout'), flow: ['note', 'image', 'image'], nodes: looks.nodes.length, builtIn: true, made: true, doc: looks },
    { id: 'builtin:character', name: say('character'), about: say('characterAbout'), flow: ['note', 'image', 'image'], nodes: character.nodes.length, builtIn: true, doc: character },
    { id: 'builtin:storyboard', name: say('storyboard'), about: say('storyboardAbout'), flow: ['note', 'image'], nodes: storyboard.nodes.length, builtIn: true, doc: storyboard },
    { id: 'builtin:episode', name: say('episode'), about: say('episodeAbout'), flow: ['image', 'video', 'cut'], nodes: episode.nodes.length, builtIn: true, doc: episode },
  ];
}
