// @ts-check
/**
 * Where `openfilm media get` gets media from: services the person connects with their own key, each paid directly, with the
 * model the person chose for each kind of media. Each provider is a module
 * whose default export is a `Provider`; `get.mjs` picks one per verb (`--via`, else the person's choice in Settings;
 * nothing is picked for them) and lands what it returns in the project.
 *
 * Verbs (the same flags whoever serves them; a provider takes the ones it can honor and says so for the rest):
 *   voice         list voices                  --language --gender --prompt --limit
 *   tts           voice-over                   --out --text --voice
 *   sts           a recording's voice changed   --out --src --voice --from --to --track (speech to speech: its words,
 *                 for another's                pace, pauses and feeling kept, as long as the part it changes)
 *   sfx           sound effect                 --out --prompt --sec
 *   music         music                        --out --prompt --sec
 *   asr           transcribe a project file    --src --force
 *   cutout        a picture's background out   --src --out
 *   image-search  find pictures on the web     --out --prompt --n
 *   video-search  find video clips on the web  --out --prompt --n --orientation
 *   image         make a picture               --out --prompt --ratio --quality --transparent
 *   video         make a video clip            --out --prompt --duration --aspect-ratio --first-frame --last-frame
 *                                              --input-reference --video
 *   web-search    search the web               --query (up to 3)
 *   web-fetch     read web pages               --url (up to 3)
 * and `translate` (subtitles: `{ lines, language }` → translated lines), which is not a CLI verb. Its args also carry
 * the voice it comes from (`src`, `text`, `words`, `dur`) and each line's `times` ({ startSec, endSec }); the lines come
 * back as `receipt.lines`, one string per line asked.
 */

/**
 * @typedef {'voice' | 'tts' | 'sts' | 'sfx' | 'music' | 'asr' | 'cutout' | 'image-search' | 'video-search' | 'image' | 'video' | 'translate' | 'web-search' | 'web-fetch'} Verb
 */

/**
 * What a run says about a file it made or heard: `{ src, kind, text?, dur?, words?:
 * [{ token, start, end }], cast?, voice?, ... }`. Speech whose words are timed gets its transcript from it (get.mjs).
 * @typedef {Record<string, unknown> & { src: string }} IndexRow
 */

/**
 * Something a search found, to be looked at before it is taken: `pick`, what gets this one and no other (`run`'s
 * `pick` argument); whose it is and under what, as a found file says it (common.mjs Found); `thumb`, a small picture of
 * it, and `preview`, to look at it large (a picture that fills a window, a small file of a clip that a page plays), both
 * on the web and asked for with no key.
 * @typedef {{
 *   pick: string, title: string, page: string, credit: string, license?: string, note?: string,
 *   thumb: string, preview?: string, dur: number | null, w: number | null, h: number | null,
 * }} Find
 */

/**
 * What a run gives back. Files go under `assets/` only (no `..`); `index` says what is in them. A file is its bytes,
 * or, when the run was asked to hand results off (`RunContext.handOff`), the web address it can be fetched from without
 * any key, for whoever ran it to fetch (`type`, its media type, when known).
 * @typedef {{
 *   files: ({ path: string, bytes: Uint8Array } | { path: string, url: string, type?: string } | {path:string,commit:(target:string)=>Promise<void>})[],
 *   index: IndexRow[],
 *   receipt: Record<string, unknown>,
 *   cost?: { note?: string },
 *   complete?: () => Promise<void>,
 *   cleanup?: () => Promise<void>,
 * }} RunResult
 */

/**
 * What spending needs the person's go-ahead for: a video clip before it is made (the provider, the model's name, how
 * long, at which resolution, what it shows), whoever makes it.
 * @typedef {{
 *   kind: 'video',
 *   provider: string,
 *   model?: string,
 *   seconds?: number,
 *   resolution?: string,
 *   prompt?: string,
 * }} Spend
 */

/**
 * `door`: what its requests go through (door.mjs): the person's key is put where a request writes `{key}`, and only
 * for an address of the service's own; a service never has the key itself (`key` is for callers that hand one, as
 * OpenFilm's cloud does, and is never read by the service: `service()` makes a door of it). `door.account`: what was
 * pasted beside the key that is not secret (a region, a host, a plan), by the names the service's key shape gives.
 * `read`: a project file's bytes (for `asr`, the speech alone: a small mono copy, in `speechFormat` when requested; for
 * `sts`, the part of its sound changed: 16-bit mono PCM at 16 kHz in a WAV, STS_SPEECH).
 * `link`: a temporary web (https) address of a project file, for a service that fetches what it is given from an
 * address only; there only when the run can make one (OpenFilm's service: kept until the run ends, then deleted).
 * `model`: the id of the model, one of the provider's `models` for the verb, the person chose (a provider uses its first
 * when there is none). `handOff`: whoever ran it fetches a made file itself from a web address that needs no key (a
 * signed address of the service's own storage), so the file need not pass through the run (OpenFilm's service: the
 * person's computer fetches it straight from there). `checkpoint`: told the job a provider took (its own answer), right
 * after it is taken, so whoever ran it can keep it; `resume`: that job, given back when the same run starts again (a
 * restart): the provider waits for it instead of submitting it again and charging twice. `scope`: whose run it is, where
 * one key runs for many people (OpenFilm's service): a voice cloned from a run's recording is kept apart by it.
 * @typedef {{
 *   door: import('./door.mjs').Door,
 *   key?: string,
 *   model?: string,
 *   root: string,
 *   signal: AbortSignal,
 *   networkTimeoutMs?: number,
 *   patience?: number,
 *   say: (line: string) => void,
 *   read: (path: string) => Promise<Uint8Array>,
 *   inputSize?: (path: string) => number | undefined,
 *   link?: (path: string) => Promise<string>,
 *   handOff?: boolean,
 *   keep?: (path: string, response: Response) => Promise<{ path: string, url: string, type?: string, bytes: number }>,
 *   openInput?: (path:string) => Promise<{size:number,version:string,stream:()=>ReadableStream,verify?:()=>Promise<void>,dispose?:()=>Promise<void>}>,
 *   fresh?: boolean,
 *   about?: Record<string, unknown>,
 *   recoverOnly?: boolean,
 *   resume?: any,
 *   checkpoint?: (job: any) => Promise<void>,
 *   scope?: string,
 * }} RunContext
 */

/**
 * What a picture or clip model makes, as Studio's canvas offers it (nothing said: the canvas offers the usual):
 * `ratios`, its shapes; `seconds`, a clip's lengths (a range in whole seconds) or `only` some; `refs`, the most pictures
 * it is made from (`--ref` for a picture, `--input-reference` for a clip; 0: none); `frames`, a clip from a first (and
 * last) frame, or just a first frame (optional or required); `qualities`, a picture's `--quality`, the finest last;
 * `needs`, a clip made only from another clip (`--video`) or a recording spoken (`--audio`); `voice`, a clip that also takes a recording of whose voice speaks in it
 * (`--voice`); `clip`, one that also takes a clip to continue or change (`--video`); `sizes`, a picture's `--size` or
 * a clip's `--resolution`, as it makes them; `transparent`, a picture with no background (`--transparent`); `formats`,
 * a picture's `--format` beyond PNG (gif, svg); `mask` and `markup`, a picture redrawn where a mask leaves it clear
 * (`--mask`) or where changes are drawn on it (`--markup`).
 * @typedef {{
 *   workflowAudio?: boolean,
 *   ratios?: string[],
 *   seconds?: [number, number],
 *   only?: number[],
 *   refs?: number,
 *   frames?: boolean | 'first' | 'first-required',
 *   qualities?: string[],
 *   needs?: 'clip' | 'audio',
 *   voice?: boolean | number,
 *   voiceNeedsVisual?: boolean,
 *   clip?: boolean | number,
 *   framedMaxSeconds?: number,
 *   referenceMaxSeconds?: number,
 *   sizes?: string[],
 *   defaultResolution?: string,
 *   transparent?: boolean,
 *   formats?: string[],
 *   mask?: boolean,
 *   markup?: boolean,
 * }} ModelSpec
 */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   env: string,
 *   key?: import('./door.mjs').KeySpec,
 *   checkAccount?: (account: Readonly<Record<string, string>>) => void,
 *   keysUrl: string,
 *   billingUrl: string,
 *   pricingUrl?: string,
 *   verbs: Verb[],
 *   models?: Partial<Record<Verb, { id: string, name: string, spec?: ModelSpec, dialogue?: boolean, legacy?: boolean }[]>>,
 *   checkKey?: (key: string) => void | Promise<void>,
 *   signIn?: import('../sign-in.mjs').SignIn,
 *   refresh?: (options?: { force?: boolean }) => Promise<void>,
 *   keyless?: boolean,
 *   takes?: Partial<Record<Verb, string[]>>,
 *   ready?: () => boolean,
 *   speechFormat?: 'mp3',
 *   run: (verb: Verb, args: Record<string, unknown>, ctx: RunContext) => Promise<RunResult>,
 *   look?: (verb: Verb, args: { prompt: string, page: number, n: number, language: string }, ctx: RunContext) => Promise<{ finds: Find[], more: boolean }>,
 *   quote?: (verb: Verb, args: Record<string, unknown>, ctx: RunContext) => Promise<{ credits: number, settles: boolean } | null>,
 *   clones?: import('./common.mjs').VoiceClones | true,
 *   renewResult?: (receipt: any, ctx: RunContext) => Promise<{ path: string, url: string, type?: string } | null>,
 *   libraryVoices?: Record<string, unknown>[],
 *   modelSpec?: (verb: Verb, model: string) => ModelSpec | undefined,
 *   samples?: string[],
 *   added?: boolean,
 * }} Provider
 * `models`: the models it can make each kind of media with, its default first, each with the name people know it by
 * (Settings → Services shows "ElevenLabs · Eleven v4") and, for pictures and clips, what it makes (`spec`), so the
 * canvas offers only that. A voice-over model with `dialogue` speaks two voices taking turns, and only so.
 * One with `legacy` had its place taken by a newer model: no menu lists it, and it still runs where it is named.
 * `look`: what a search of pictures or clips finds, shown before anything is downloaded, a page of `n` at a time (the
 * Library's free footage); one of them is then got by `run` with its `pick`. `language`: what the words are written in.
 * `quote`: what a run would cost before it runs, in the person's credits (OpenFilm's service): the most it holds, and
 * whether it is settled to what it made afterwards; null when the service gives none.
 * `key`: how its key is used (door.mjs KeySpec): the hosts it goes to, the OPENFILM_<NAME>_URL variables that may
 * point it elsewhere, the shape of what is pasted (Azure's `<region>:<key>`), a pattern the key matches, a signature
 * the door makes with it. Its code writes `{key}` where the key goes and sends through `ctx.door`.
 * `checkAccount`: throws a sentence when what was pasted beside the key cannot work (Azure's region), shown where it is
 * pasted instead of at the first run. Only for what the provider knows without calling anyone: it must not fetch.
 * `checkKey`: the whole pasted key held to the provider's rules (`service()` makes it from `key` and `checkAccount`);
 * one whose code runs in the plugin host is asked there for `checkAccount` alone, never given the key.
 * `signIn`: connected by signing in on the provider's website instead of pasting a key (sign-in.mjs); the key it
 * gives is kept like a pasted one.
 * `refresh`: its `models` (and `verbs`) are what its service offers now, asked again before they are shown or used
 * (`force`: now, not when last asked a while ago); it never throws, and keeps what it had when the service cannot be
 * reached.
 * `keyless`: it also works with no key (a free tier), so the person can connect it with one click and add a key for
 * higher limits. Connected without one, its `key` is ''. One whose `key.hosts` are none takes no key at all (a public
 * collection). Like every provider, it serves nothing until it is connected.
 * `takes`: the opt-in options of a verb it takes, by verb (`{ 'web-search': ['objective'] }`). An opt-in option (get.mjs
 * `optIn`; service-manifest.mjs OPT_IN lists them) is shown to the agent, and sent in `args`, only while the provider that
 * serves the verb takes it; a provider that says nothing never sees it, and its schema and requests stay as they were.
 * `ready`: it takes no key at all (Local services): connected while it can run, which it says.
 * `clones`: it clones voices (Studio's own voices, and `tts --voice-sample`, a voice from a recording); `true` where its
 * code runs in the plugin host (service-programs.mjs), which clones them there.
 * `added`: one the person added in their shared home (added.mjs), not built in; set when it is read.
 * `modelSpec`: what one of its models makes, for one its `models` do not list with a spec (OpenRouter's many video
 * models, from what it knows of each): OpenFilm's service asks it of a model it runs there and says nothing of. Where
 * its code runs in the plugin host, its manifest's models say it (`linkedSpec`).
 * `libraryVoices`: voices of its own the resource library lists beside the stock ones library/voices.json has (Doubao's
 * podcast pairs, two voices that speak a dialogue together), each as that file writes a voice (`provider` its id): data,
 * so Studio lists them without running its code.
 * `samples`: the https folders its official recordings are in (Doubao's stock voices'): the library plays a voice's
 * recording, the `sampleSource` it keeps of it, only from a file right in one of them (library.mjs).
 * `pricingUrl`: the provider's own pricing page, linked as "Pricing" in Settings → Providers. Only the link: what is free
 * and what is paid changes on the provider's side. None for OpenFilm's own service (no price is shown in the app) and for
 * Local services (free).
 * `billingUrl`: the provider's own page where the person tops up its balance. A run that fails because the account has
 * no balance left throws an Error with `code: 'balance'` (common.mjs `noBalance`), the same for every provider: the
 * person is told in Studio, with this page, and the agent is told to stop.
 */

export {};
