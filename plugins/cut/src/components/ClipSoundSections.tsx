/**
 * What is done to a clip's sound past its volume and its fades (film.html's `audio`, SPEC §1; lib/clip-sound), for one
 * clip or several: music turned down while someone speaks, brought to a loudness, its speech cleaned and made clear, its
 * tone, its two sides; on a page of its own another voice, and on the next the place it is heard in.
 *
 * Everything is heard before it is kept: a slider as it is dragged, a voice, a place or a tone the pointer rests on,
 * while the film plays; let go or clicked, it is written once. The preview and an export run the same processors.
 */
import * as React from 'react';
import {
  AudioWaveform, Baby, Ban, Bath, Bot, BrickWall, Check, Church, Cog, DoorOpen, Ear, Footprints, Ghost, Glasses, Landmark, Megaphone, Mountain, Phone,
  RadioTower, Skull, Sofa, Speaker, Squirrel, UsersRound, Waves,
} from 'lucide-react';
import { AUDIO_CHANNELS, AUDIO_DUCK, AUDIO_DUCK_MAX, AUDIO_EQ_MAX, AUDIO_PITCH_MAX, AUDIO_PLACES, AUDIO_VOICES, AUDIO_WET, voiceOf, type ClipAudio, type TimelineBlock } from '@openfilm/film/page';
import type { useT } from 'openfilm/studio/react';
import { hasPitch, loudParts, mayGiveWay, sharedOf, soundEdits, TONES, toneOf, voiceChanged, withPlace, withVoice, type LoudnessAsk, type SoundClip, type SoundDraft } from '../lib/clip-sound';
import { volumeEdit, volumeOf } from '../lib/clip-volume';
import type { ClipEdit } from '../lib/film-clip-edits';
import { LOUDNESS_TARGETS, normalizeVolume, VOLUME_MAX } from '../lib/loudness';
import {
  FieldRow, Note, ResetAction, Section, SelectField, SliderField, Tile, Tiles, ToggleRow, fieldStyles, type FieldApply,
} from './inspector-fields';
import { RowsAdded, useSectionShown } from './InspectorWorkspace';

type T = ReturnType<typeof useT>;
type Change = (audio: ClipAudio) => ClipAudio;
type Commit = (edits: ClipEdit[]) => Promise<unknown> | void;

/** The clips' sound, from the film and the player (ProjectView). */
export interface ClipSoundHost {
  /** How a clip's sound is changed, by its id; null: as its file has it. */
  of: (clipId: string) => ClipAudio | null;
  /** Clips heard so, nothing written; null: as the film has them again. */
  preview: (drafts: readonly SoundDraft[] | null) => void;
  /** How loud a clip is before its own volume. */
  loudness: (block: TimelineBlock) => LoudnessAsk;
  /** Whether two clips sound the same way, their volumes apart: pieces of one shot are then measured as one. */
  alike: (a: TimelineBlock, b: TimelineBlock) => boolean;
}

const soundClips = (blocks: readonly TimelineBlock[], host: ClipSoundHost): SoundClip[] => (
  blocks.map((b) => ({ loc: b.loc!, id: b.clipId!, audio: host.of(b.clipId!) }))
);

const PART = 'plugin.cut.inspector.sound';
/** What a switch goes on at, and the strongest a slider goes. */
const HALF = 0.5;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function ClipSoundSections({ t, blocks, host, commit, change }: {
  t: T;
  blocks: readonly TimelineBlock[];
  host: ClipSoundHost;
  commit: Commit;
  /** The voice changed by a service, a section of its own: first on the voices' page. */
  change?: React.ReactNode;
}) {
  const clips = soundClips(blocks, host);
  const rest = useRest(host);
  const hear = (how: Change) => host.preview(clips.map((c) => ({ clip: c.id, audio: how(c.audio ?? {}) })));
  const keep = (how: Change) => { rest.keep(); void commit(soundEdits(clips, how)); };
  /** A slider's: heard as it is dragged, written as it is let go, given up. */
  const field = (how: (apply: FieldApply) => Change) => ({
    onPreview: (_: number, apply: FieldApply) => hear(how(apply)),
    onCommit: (_: number, apply: FieldApply) => keep(how(apply)),
    onRevert: () => host.preview(null),
  });
  const share = (key: 'enhance' | 'denoise' | 'dereverb') => sharedOf(clips, (a) => Math.round((a[key] ?? 0) * 100));
  const tone = sharedOf(clips, toneOf);
  const channels = sharedOf(clips, (a) => a.channels ?? 'as-is');
  const balance = sharedOf(clips, (a) => Math.round((a.balance ?? 0) * 100));
  const voice = sharedOf(clips, (a) => a.voice ?? null);
  const place = sharedOf(clips, (a) => a.place ?? null);
  const own = typeof voice === 'string' ? AUDIO_VOICES[voice] : undefined;
  const lifted = (key: 'pitch' | 'formant', label: string) => (
    <SliderField label={label} value={sharedOf(clips, (a) => voiceOf(a)[key])} min={-12} max={12} neutral={0} reset={own?.[key] ?? 0} step={0.5}
      fieldMin={-AUDIO_PITCH_MAX} fieldMax={AUDIO_PITCH_MAX}
      {...field((apply) => (a) => ({ ...a, [key]: clamp(apply(voiceOf(a)[key]), -AUDIO_PITCH_MAX, AUDIO_PITCH_MAX) }))} />
  );
  const ducks = clips.every((c) => (c.audio?.duck ?? 0) > 0);
  return (
    <>
      {ducks || blocks.every(mayGiveWay) ? (
        <Section id="duck" title={t(`${PART}.duck`)} bare>
          <ToggleRow label={t(`${PART}.duck`)} on={ducks} onChange={(on) => keep((a) => ({ ...a, duck: on ? a.duck || AUDIO_DUCK : 0 }))}>
            <SliderField label={t(`${PART}.duckBy`)} value={sharedOf(clips, (a) => a.duck ?? 0)} min={1} max={AUDIO_DUCK_MAX} reset={AUDIO_DUCK} unit="dB"
              onCommit={(_, apply) => keep((a) => ({ ...a, duck: clamp(Math.round(apply(a.duck ?? 0)), 1, AUDIO_DUCK_MAX) }))} />
          </ToggleRow>
        </Section>
      ) : null}
      <LoudnessSection t={t} blocks={blocks} host={host} commit={commit} />
      <Section id="speech" title={t(`${PART}.speech`)}>
        {(['enhance', 'denoise', 'dereverb'] as const).map((key) => (
          <ToggleRow key={key} label={t(`${PART}.${key}`)} on={clips.every((c) => (c.audio?.[key] ?? 0) > 0)}
            onChange={(on) => keep((a) => ({ ...a, [key]: on ? a[key] || HALF : 0 }))}>
            <SliderField label={t(`${PART}.strength`)} value={share(key)} min={1} max={100} reset={HALF * 100} unit="%"
              {...field((apply) => (a) => ({ ...a, [key]: clamp(apply((a[key] ?? 0) * 100), 1, 100) / 100 }))} />
          </ToggleRow>
        ))}
        <RowsAdded id="speech" />
      </Section>
      <Section id="equalizer" title={t(`${PART}.equalizer`)} aside={<ResetAction show={tone !== 'flat'} onClick={() => keep((a) => ({ ...a, eq: [0, 0, 0] }))} />}>
        <FieldRow label={t(`${PART}.tone`)}>
          <SelectField label={t(`${PART}.tone`)} value={tone}
            options={[...['flat', ...Object.keys(TONES)], ...(tone === 'own' ? ['own'] : [])].map((name) => ({ value: name, label: t(`${PART}.tones.${name}`) }))}
            onPreview={(name) => { if (name !== 'own') hear((a) => ({ ...a, eq: [...(TONES[name] ?? [0, 0, 0])] })); }}
            onRevert={() => host.preview(null)}
            onCommit={(name) => { if (name !== 'own') keep((a) => ({ ...a, eq: [...(TONES[name] ?? [0, 0, 0])] })); }} />
        </FieldRow>
        {(['low', 'mid', 'high'] as const).map((band, i) => (
          <SliderField key={band} label={t(`${PART}.${band}`)} value={sharedOf(clips, (a) => a.eq?.[i] ?? 0)} min={-AUDIO_EQ_MAX} max={AUDIO_EQ_MAX} neutral={0} step={0.5} unit="dB"
            {...field((apply) => (a) => {
              const eq: [number, number, number] = [...(a.eq ?? [0, 0, 0])];
              eq[i] = clamp(apply(eq[i]!), -AUDIO_EQ_MAX, AUDIO_EQ_MAX);
              return { ...a, eq };
            })} />
        ))}
      </Section>
      <Section id="sides" title={t(`${PART}.sides`)}
        aside={<ResetAction show={channels !== 'as-is' || balance !== 0} onClick={() => keep(({ channels: _channels, balance: _balance, ...a }) => a)} />}>
        <FieldRow label={t(`${PART}.mode`)}>
          <SelectField label={t(`${PART}.sides`)} value={channels}
            options={['as-is', ...AUDIO_CHANNELS].map((name) => ({ value: name, label: t(`${PART}.channel.${name}`) }))}
            onPreview={(name) => hear((a) => withChannels(a, name))}
            onRevert={() => host.preview(null)}
            onCommit={(name) => keep((a) => withChannels(a, name))} />
        </FieldRow>
        <SliderField label={t(`${PART}.balance`)} value={balance} min={-100} max={100} neutral={0}
          {...field((apply) => (a) => ({ ...a, balance: clamp(apply((a.balance ?? 0) * 100), -100, 100) / 100 }))} />
      </Section>

      {change}
      <Section id="voices" title={t(`${PART}.voices`)} bare>
        <Tiles label={t(`${PART}.voices`)} data-voices="">
          {([null, ...Object.keys(AUDIO_VOICES)]).map((name) => (
            <Tile key={name ?? 'none'} label={t(name ? `${PART}.voice.${name}` : `${PART}.none`)} on={name ? voice === name : !clips.some((c) => voiceChanged(c.audio ?? {}))}
              onPick={() => keep((a) => withVoice(a, name))} onHover={(over) => rest.over(over ? () => hear((a) => withVoice(a, name)) : null)} data-voice={name ?? 'none'}>
              {name ? VOICE_FACES[name] : <Ban size={18} strokeWidth={1.4} />}
            </Tile>
          ))}
        </Tiles>
        <div className={`${fieldStyles.gallery} ${fieldStyles.rows}`}>
          {clips.every((c) => hasPitch(c.audio ?? {})) ? lifted('pitch', t(`${PART}.pitch`)) : null}
          {lifted('formant', t(`${PART}.timbre`))}
        </div>
      </Section>
      <Section id="scene" title={t(`${PART}.scene`)} bare>
        <Tiles label={t(`${PART}.scene`)} data-places="">
          {([null, ...AUDIO_PLACES]).map((name) => (
            <Tile key={name ?? 'none'} label={t(name ? `${PART}.place.${name}` : `${PART}.none`)} on={place === name}
              onPick={() => keep((a) => withPlace(a, name))} onHover={(over) => rest.over(over ? () => hear((a) => withPlace(a, name)) : null)} data-place={name ?? 'none'}>
              {name ? PLACE_FACES[name] : <Ban size={18} strokeWidth={1.4} />}
            </Tile>
          ))}
        </Tiles>
        {clips.every((c) => c.audio?.place) ? (
          <div className={`${fieldStyles.gallery} ${fieldStyles.rows}`}>
            <SliderField label={t(`${PART}.strength`)} value={sharedOf(clips, (a) => Math.round((a.wet ?? AUDIO_WET) * 100))} min={1} max={100} reset={AUDIO_WET * 100} unit="%"
              {...field((apply) => (a) => ({ ...a, wet: clamp(apply((a.wet ?? AUDIO_WET) * 100), 1, 100) / 100 }))} />
          </div>
        ) : null}
      </Section>
    </>
  );
}

function withChannels({ channels: _was, ...audio }: ClipAudio, name: string): ClipAudio {
  return name === 'as-is' ? audio : { ...audio, channels: name as NonNullable<ClipAudio['channels']> };
}

/** With the speed: its sound's pitch goes with it, as a tape's; off, it is kept. */
export function PitchWithSpeed({ t, blocks, host, commit }: { t: T; blocks: readonly TimelineBlock[]; host: ClipSoundHost; commit: Commit }) {
  const clips = soundClips(blocks, host);
  return (
    <ToggleRow label={t(`${PART}.pitchWithSpeed`)} on={clips.every((c) => c.audio?.preservesPitch === false)}
      onChange={(on) => { void commit(soundEdits(clips, ({ preservesPitch: _was, ...a }) => (on ? { ...a, preservesPitch: false } : a))); }} />
  );
}

/** How long the pointer rests on a voice or a place before it is heard: what it only passes is not. */
const REST_MS = 180;

/** What the pointer rests on is heard, and what the clips have again once it leaves; what is clicked stays. */
function useRest(host: ClipSoundHost) {
  const at = React.useRef<{ timer: number | null; heard: boolean }>({ timer: null, heard: false });
  const preview = React.useRef(host.preview);
  preview.current = host.preview;
  const quiet = React.useCallback((back: boolean) => {
    const now = at.current;
    if (now.timer != null) window.clearTimeout(now.timer);
    if (back && now.heard) preview.current(null);
    at.current = { timer: null, heard: false };
  }, []);
  React.useEffect(() => () => quiet(true), [quiet]);
  return {
    over: (hear: (() => void) | null) => {
      quiet(!hear);
      if (hear) at.current.timer = window.setTimeout(() => { at.current = { timer: null, heard: true }; hear(); }, REST_MS);
    },
    keep: () => quiet(false),
  };
}

/* ───────────────────────────── loudness ───────────────────────────── */

const TARGET_KEY = 'openfilm.inspector.loudness';
/** The target last picked, for the next clip too. */
function useTarget(): [string, (id: string) => void] {
  const [target, setTarget] = React.useState(() => {
    try { const kept = localStorage.getItem(TARGET_KEY); if (LOUDNESS_TARGETS.some((x) => x.id === kept)) return kept!; } catch { /* the first */ }
    return LOUDNESS_TARGETS[0].id as string;
  });
  return [target, (id) => { setTarget(id); try { localStorage.setItem(TARGET_KEY, id); } catch { /* for this time only */ } }];
}

/** What is measured without being asked for: so many seconds of files read through take a few seconds. */
const BY_ITSELF = 600;
/** Loudness is told to a tenth: nearer the target than this is there. */
const NEAR = 0.15;
const said = (lufs: number) => `${lufs < 0 ? '−' : ''}${Math.abs(lufs).toFixed(1)}`;

/** How loud the clips are heard, measured once the panel rests on them, and their volume set to bring each to a target. */
function LoudnessSection({ t, blocks, host, commit }: { t: T; blocks: readonly TimelineBlock[]; host: ClipSoundHost; commit: Commit }) {
  const shown = useSectionShown('loudness');
  const [target, setTarget] = useTarget();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [, told] = React.useReducer((n: number) => n + 1, 0);
  const parts = loudParts(blocks, host.alike);
  const asks = parts.map((part) => host.loudness(part.whole));
  const latest = React.useRef(asks);
  latest.current = asks;
  const key = asks.map((a) => a.key).join('\n');
  const short = asks.reduce((n, a) => n + a.work, 0) <= BY_ITSELF;
  React.useEffect(() => {
    setFailed(null);
    if (!shown || !short) return undefined;
    let live = true;
    /* a slider of its sound just let go, a clip picked on the way to another: once it is left alone */
    const timer = window.setTimeout(() => {
      void Promise.allSettled(latest.current.map((a) => a.ask())).then(() => { if (live) told(); });
    }, 500);
    return () => { live = false; window.clearTimeout(timer); };
  }, [key, shown, short]);

  const lufs = LOUDNESS_TARGETS.find((x) => x.id === target)!.lufs;
  /* each clip as it is heard at its volume; null: silent */
  const known = asks.every((a) => a.known !== undefined);
  const heard = parts.flatMap((part, i) => part.pieces.map((b) => ({ at: volumeOf(b), of: asks[i]!.known })))
    .map(({ at, of }) => ({ lufs: of == null || !(at > 0) ? null : of + 20 * Math.log10(at), full: at >= VOLUME_MAX - 1e-3 }));
  const loud = heard.flatMap((c) => (c.lufs == null ? [] : [c.lufs]));
  const least = Math.min(...loud), most = Math.max(...loud);
  const lacking = Math.max(0, ...heard.map((c) => (c.lufs != null && c.full ? lufs - c.lufs : 0)));
  const there = known && loud.length > 0 && heard.every((c) => c.lufs == null || Math.abs(c.lufs - lufs) < NEAR || (c.lufs < lufs && c.full));
  const match = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const measured = await Promise.all(asks.map((a) => a.ask()));
      const edits = parts.flatMap((part, i) => part.pieces.flatMap((b): ClipEdit[] => {
        const plan = normalizeVolume(measured[i]!, lufs);
        /* one that is silent at its volume stays so */
        const edit = 'silent' in plan || !(volumeOf(b) > 0) ? null : volumeEdit(b, plan.volume);
        return edit ? [edit] : [];
      }));
      if (edits.length) await commit(edits); else told();
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section id="loudness" title={t(`${PART}.loudness`)} aside={(
      <span data-loudness="" className="tabular-nums text-[var(--text-faint)]">
        {known ? (loud.length ? `${most - least >= 0.1 ? `${said(least)} … ` : ''}${said(most)} LUFS` : t(`${PART}.loudnessSilent`)) : short || busy ? t(`${PART}.loudnessMeasuring`) : null}
      </span>
    )}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <SelectField label={t(`${PART}.loudnessTarget`)} value={target} onCommit={setTarget}
          options={LOUDNESS_TARGETS.map((x) => ({ value: x.id, label: t(`plugin.cut.editorTools.target.${x.id}`).replace('{lufs}', String(x.lufs)) }))} />
        <button type="button" data-loudness-match="" className={fieldStyles.button} disabled={busy || there || (known && !loud.length)} onClick={() => { void match(); }}>
          {there ? <Check size={14} aria-hidden /> : null}
          {t(there ? `${PART}.loudnessDone` : `${PART}.loudnessSet`)}
        </button>
      </div>
      {failed ? <Note bad role="alert">{failed}</Note> : there && lacking >= NEAR ? <Note>{t(`${PART}.loudnessShort`).replace('{n}', lacking.toFixed(1))}</Note> : null}
    </Section>
  );
}

/* ───────────────────────────── pictures of the voices and the places ───────────────────────────── */

const icon = { size: 19, strokeWidth: 1.4 } as const;
const drawn = (children: React.ReactNode) => (
  <svg width={icon.size} height={icon.size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={icon.strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);

const VOICE_FACES: Readonly<Record<string, React.ReactNode>> = {
  deep: <Speaker {...icon} />,
  man: drawn(<><circle cx="10" cy="14" r="5.5" /><path d="m14 10 6-6M15 4h5v5" /></>),
  woman: drawn(<><circle cx="12" cy="8.5" r="5.5" /><path d="M12 14v7M9 18h6" /></>),
  child: <Baby {...icon} />,
  elder: <Glasses {...icon} />,
  chipmunk: <Squirrel {...icon} />,
  giant: <Footprints {...icon} />,
  monster: <Skull {...icon} />,
  robot: <Bot {...icon} />,
  mecha: <Cog {...icon} />,
  alien: drawn(<><path d="M12 3c4.6 0 7 2.9 7 6.8 0 5-4.2 11.2-7 11.2S5 14.8 5 9.8C5 5.9 7.4 3 12 3Z" /><path d="m8.2 10.5 2.4 2.2M15.8 10.5l-2.4 2.2" /></>),
  ghost: <Ghost {...icon} />,
  whisper: <Ear {...icon} />,
  tremble: <AudioWaveform {...icon} />,
  crowd: <UsersRound {...icon} />,
};

const PLACE_FACES: Readonly<Record<string, React.ReactNode>> = {
  room: <Sofa {...icon} />,
  bathroom: <Bath {...icon} />,
  corridor: <DoorOpen {...icon} />,
  hall: <Landmark {...icon} />,
  church: <Church {...icon} />,
  cave: drawn(<><path d="M3 20v-6a9 9 0 0 1 18 0v6" /><path d="M8 20v-5a4 4 0 0 1 8 0v5M2 20h20" /></>),
  valley: <Mountain {...icon} />,
  stadium: drawn(<><ellipse cx="12" cy="12" rx="9.5" ry="6.5" /><ellipse cx="12" cy="12" rx="5" ry="2.8" /><path d="M12 5.5v3.7M12 14.8v3.7M2.5 12H7M17 12h4.5" /></>),
  phone: <Phone {...icon} />,
  intercom: drawn(<><rect x="7" y="8" width="10" height="13" rx="2" /><path d="M9.5 8V3M10.5 12h3M10.5 15h3" /></>),
  radio: drawn(<><path d="m7 8 10-5" /><rect x="3" y="8" width="18" height="12" rx="2" /><circle cx="8.5" cy="14" r="2.5" /><path d="M14.5 12h3M14.5 16h3" /></>),
  megaphone: <Megaphone {...icon} />,
  announcement: <RadioTower {...icon} />,
  underwater: <Waves {...icon} />,
  wall: <BrickWall {...icon} />,
};
