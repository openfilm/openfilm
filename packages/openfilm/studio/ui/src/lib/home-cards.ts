/**
 * The two rows of cards on Chat's home (components/chat-home/Starters): the tools worth a try, and the newest models.
 * OpenFilm chooses them, not the person: they are written in its console and change without a new version
 * (studio/server/home-cards.mjs). What stands here is what the app shows until the console says otherwise.
 *
 * A model's card is one model, not its service: pressed, it is what the film being written is made with. A card may
 * bring a name, a line and a picture; for those the app knows there is a cover (components/chat-home/covers) and a line.
 */
import * as React from 'react';
import type { Language } from '../i18n/index.ts';
import type { ThingId } from './home-page.ts';

type Said = Readonly<Record<string, string>>;
export interface HomeCard { id: ThingId; title?: Said; text?: Said; picture?: boolean }
export interface HomeCards {
  tools: readonly HomeCard[]; models: readonly HomeCard[];
  /** the activities on the home, by their ids in order; null: those running, the newest first */
  activities: readonly string[] | null;
}

/* Each default skill is followed by a connector. The console can supply its own order. */
const TOOLS: readonly ThingId[] = [
  'scene:follow-video', 'connector:blender',
  'scene:footage-to-film', 'connector:notion',
  'scene:package-talk', 'connector:davinci-resolve',
  'scene:clean-talk', 'connector:shutterstock',
  'scene:add-captions', 'connector:figma',
  'scene:make-shorter', 'connector:feishu',
  'scene:product-ad', 'connector:libtv',
  'scene:translate-video', 'connector:jianying',
];
/** What is known of a model here: its cover, and its line and first prompts, by the same name (i18n `homeModels.<it>`). */
export const MODELS = {
  'volcengine/doubao-seedance-2-6-flash-261215': 'seedance-2-6-flash',
  'volcengine/doubao-seedance-2-6-261215': 'seedance-2-6',
  'fal/kling-4.5-preview': 'kling-4-5',
  'openrouter/alibaba/happywan': 'happywan',
  'openrouter/meta/muse-video-2': 'muse-video-2',
  'openrouter/alibaba/wan-3.0': 'wan-3',
  'volcengine/doubao-seedance-2-0-fast-260128': 'seedance-2-fast',
  'volcengine/doubao-seedance-2-0-mini-260615': 'seedance-2-mini',
  'openrouter/minimax/hailuo-3': 'hailuo-3',
  'volcengine/doubao-seedream-5-5-261028': 'seedream-5-5',
  'openai/gpt-image-2.6-flare': 'gpt-image-2-6',
  'doubao/seed-tts-3.0': 'doubao-tts-3',
  'elevenlabs/eleven_v4': 'eleven-v4',
  'volcengine/doubao-seed-audio-1-5-261128': 'seed-audio-1-5',
  'elevenlabs/music_v2_5': 'eleven-music',
} as const satisfies Readonly<Record<string, string>>;
export type ModelName = (typeof MODELS)[keyof typeof MODELS];
export const modelNamed = (key: string): ModelName | undefined => (MODELS as Readonly<Record<string, ModelName>>)[key];

const OURS: HomeCards = { tools: TOOLS.map((id) => ({ id })), models: Object.keys(MODELS).map((key) => ({ id: `model:${key}` as ThingId })), activities: null };
/** The rows as the console has them, each the app's own where it says nothing. */
export const rowsOf = (told: { [row in keyof HomeCards]?: HomeCards[row] | null } | null): HomeCards => ({ tools: told?.tools ?? OURS.tools, models: told?.models ?? OURS.models, activities: told?.activities ?? null });
/** The app's own row of models puts those with a lower price first, while they are; one the console wrote stays in its order. */
export const offersFirst = <T extends { offer?: Offer | null }>(row: readonly HomeCard[], cards: readonly T[]): readonly T[] => (row === OURS.models ? [...cards.filter(({ offer }) => offer), ...cards.filter(({ offer }) => !offer)] : cards);

/* as they were read last, so that what is drawn again is there at once */
let known: HomeCards | null = null;
export function useHomeCards(): HomeCards {
  const [rows, setRows] = React.useState(() => known ?? OURS);
  React.useEffect(() => {
    let live = true;
    void fetch('/api/home-cards').then(async (res) => { if (!res.ok) throw new Error(String(res.status)); return rowsOf(await res.json() as Parameters<typeof rowsOf>[0]); })
      .then((read) => { known = read; if (live) setRows(read); }, () => { /* no line: as they were */ });
    return () => { live = false; };
  }, []);
  return rows;
}
export const cardPicture = (id: ThingId): string => `/api/home-cards/${encodeURIComponent(id)}/picture`;

/** A model at a lower price: how much of it is paid, and until when; null: no end was given. Said as openfilm.dev's list of models says
 *  it: of the price crossed out there while an offer lasts, else of its maker's. */
export interface Offer { share: number; until: string | null }
/* what is offered now, for a service that does not say it with its models yet.
   `sure`: one with no end given is not said from here after this day */
const OFFERS: Readonly<Record<string, Offer & { sure?: string }>> = {
  'volcengine/doubao-seedance-2-6-flash-261215': { share: 0.88, until: '2027-01-31T16:00:00Z' },
  'openrouter/alibaba/happywan': { share: 0.64, until: '2027-01-14T00:00:00Z' },
  'openrouter/meta/muse-video-2': { share: 0.6, until: '2027-01-01T08:00:00Z' },
  'openrouter/alibaba/wan-3.0': { share: 0.78, until: null, sure: '2027-02-01T00:00:00Z' },
  'volcengine/doubao-seedance-2-0-fast-260128': { share: 0.6, until: null, sure: '2027-02-01T00:00:00Z' },
  'volcengine/doubao-seedance-2-0-mini-260615': { share: 0.5, until: null, sure: '2027-02-01T00:00:00Z' },
};
/** What it is offered at now; `told`: as the service says it (null: it is not; undefined: it does not say). */
export function offerNow(key: string, told: Offer | null | undefined, now = Date.now()): Offer | null {
  if (told !== undefined) return told && (told.until === null || Date.parse(told.until) > now) ? told : null;
  const ours = OFFERS[key], ends = ours?.until ?? ours?.sure;
  return ours && ends && Date.parse(ends) > now ? { share: ours.share, until: ours.until } : null;
}
/** How it is written on a tag: 8.8 折 in Chinese, −12% elsewhere. Never more off than there is. */
export function offerSaid({ share }: Pick<Offer, 'share'>, language: Language): string {
  if (language === 'zh-CN') return `${String(Math.ceil(share * 100 - 1e-6) / 10)} 折`;
  return `−${Math.floor((1 - share) * 100 + 1e-6)}%`;
}
