/**
 * Something of one's own made by OpenFilm (a piece of music, a transition, a filter…): said here in a line, then a
 * conversation of its own in which it is made. The person's words go as they are written; what the agent is told beside
 * them, as a tag, is what such a thing is made of and where it belongs, so that it is under 「我的」 once it is there.
 */
import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { materialWords, type Material } from '@/i18n/materials';
import { folderOnDisk } from '@/lib/own-packs';
import { projectNameFrom } from '@/lib/project-name';
import type { Reference } from '@/lib/references';
import { useBegin } from '../chat-home/use-begin';
import bits from '../chat-home/tools/bits.module.css';
import css from '../chat-home/tools/Bring.module.css';
import { packOfKind } from './material-in';
import { fillIn } from './words';

const PAGE = 'One .html file with all it needs in it: style and script in the page, pictures and fonts as data: URLs, nothing loaded from anywhere (no src, href, import or url() to another file; it is played with no network). It sets `window.film = { duration, frame(t) }`, where frame(t) draws the whole picture for t seconds and the same t always draws the same (no animation loop). Lay it out for any size with vw and vh.';
const OVER = 'It lies over the film\'s picture: leave the background transparent.';
/** What a thing of each kind is made of, for the agent. */
export const FORMS: Readonly<Record<Material, string>> = {
  music: 'A finished piece of music as .m4a, .mp3 or .wav, made with one of the music models the person has (`openfilm media` says which there are and what they cost).',
  sound: 'A finished sound effect as .m4a, .mp3 or .wav, cut close at its beginning and its end, made with one of the sound models the person has (`openfilm media` says which there are and what they cost) or written as samples by a small script when it is that simple.',
  sticker: 'A .png or .webp with a transparent background, at least 800 pixels on its longer side and at most 4096, nothing cut off at its edges.',
  text: 'A .json file: `{ "vars": { … } }`, values for the variables of OpenFilm\'s line of text, at most 24 of them, each plain ASCII of at most 200 characters, with no url() and no var(): --font, --weight, --italic, --spacing, --color, --fill (a gradient over the letters), --stroke (the outline, a length as 0.08em), --stroke-color, --shadow (as text-shadow, in em), --glow, --box (a background behind the words), --box-pad, --box-radius. `openfilm media get my-media --take library:text/text` shows how the line reads them.',
  template: `${PAGE} It is a shot of its own between the film's shots: it fills the picture, with a background of its own. It lasts 2 to 10 seconds, and keeps every word a person will want to change in an element of its own.`,
  effect: `${PAGE} ${OVER} It goes round: its last frame leads into its first. 2 to 6 seconds.`,
  transition: `${PAGE} ${OVER} It goes over a cut: nothing is seen at its first and last frame, and in its middle it covers the picture whole, where one shot gives way to the next. 0.5 to 1.2 seconds.`,
  filter: 'A .cube file (LUT_3D_SIZE 33, red changing fastest), written by a small script from the colors asked for. Bend the tone curve of each channel and mix the channels: a change to one hue alone can not be kept exactly.',
};
/** The tag beside the person's words: where one's own of the kind are, and what one is. */
export const mineReference = (kind: Material, label: string, folder: string): Reference => ({
  id: `library:own:${kind}`, owner: 'library', kind: 'own-pack', label, icon: 'folder', shows: false,
  facts: [
    `Where the person keeps the ${kind === 'text' ? 'text style' : kind}s of their own${folder ? `: ${JSON.stringify(folder)}` : ''}. What is asked for here is one more of these for later use, not a film: do not build one for it.`,
    FORMS[kind],
    `When it is good, put the one finished file into that folder under a short name in the person's language that says what it is; never write over a file that is there. It is in their Library at once, under ${JSON.stringify(label)}. Show it to them first when you can, and tell them it is there.`,
  ].join(' '),
});

/* what is written stays while one looks elsewhere */
const kept = new Map<Material, string>();

export function MaterialNew({ kind, onBegun }: { kind: Material; onBegun: () => void }) {
  const t = useT();
  const words = materialWords(useLanguage());
  const { busy, failed, begin } = useBegin();
  const [said, setSaid] = React.useState(kept.get(kind) ?? '');
  const field = React.useRef<HTMLTextAreaElement>(null);
  const write = (next: string) => { kept.set(kind, next); setSaid(next); };
  const what = said.trim();
  const start = () => {
    if (!what || busy) return;
    begin(packOfKind(kind).then((path) => ({
      name: projectNameFrom(what, t('project.untitled')), text: fillIn(words.say[kind], { what }), skills: [], files: [], refs: [mineReference(kind, words.mine[kind], folderOnDisk(path))],
    })), () => { kept.delete(kind); onBegun(); });
  };
  return (
    <div className={css.create} data-material-create={kind}>
      <h3>{words.ask[kind]}</h3>
      <textarea ref={field} className={css.say} value={said} maxLength={2000} autoFocus aria-label={words.ask[kind]} placeholder={words.hint[kind]} onChange={({ target }) => write(target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); start(); } }} />
      {what ? null : <div className={css.tries}>{words.tries[kind].split('|').map((one) => <button key={one} type="button" onClick={() => { write(one); field.current?.focus(); }}>{one}</button>)}</div>}
      {failed ? <p role="alert" className={bits.wrong}>{failed}</p> : null}
      <div className={css.go}><small>{t('homeTools.createNote')}</small><button type="button" className={bits.main} data-round="" data-material-go="" disabled={!what || busy} onClick={start}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : null}{t('homeTools.createGo')}</button></div>
    </div>
  );
}
