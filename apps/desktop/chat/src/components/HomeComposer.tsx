/**
 * The composer of Chat's home (Studio's components/chat-home), which Studio's page draws where its sentence is written
 * (lib/host.ts `composer`): a project's composer with nothing in it of a project yet. Its buttons are the same ones
 * (ComposerTools, the agent's ModelPopover), on a line of their own under the words: what goes into it at the left (files,
 * the assets, the tools), the model that makes it and Send at the right. `slim`, the words begin one line high. What is
 * typed after `/` or `@` is asked of the page (`asks`), and the agent and model picked here are what the film's
 * conversation begins with, as a new conversation takes those picked last.
 *
 * What it says is given to the page as it is written: the film is begun there, and its conversation sends the words.
 */
import React from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';
import type { HostComposerProps, Reference } from 'openfilm/studio-ui/lib/host.ts';
import { useT } from '@/i18n';
import { conversationAgent } from '@/lib/conversation-agent';
import { refFromPill, refPill } from '../studio-refs';
import { useSkillNames } from '@/lib/skill-names';
import { isSpeaking, useSpoken } from '@/lib/voice';
import { currentAgent, useLocalAgents } from '@/state/local-agent-store';
import { app } from '../app-bridge';
import { AddMenu } from './ComposerTools';
import { PlanModeSwitch } from './PlanModeSwitch';
import { RunBar } from './RunBar';
import { Tooltip } from '@/components/Tooltip';
import { ModelPopover } from './ModelPopover';
import { VoiceButton, voicePlaceholder } from './VoiceButton';
import { VoiceRow } from './VoiceRow';
import { activatedSkillIds, type PromptReference, PromptEditor, stripPromptReferenceTokens, type PromptEditorHandle, type PromptEditorState } from './prompt-editor';

/* a line of what is written, in px */
const LINE = 26;

/** `card` goes from the height it was seen with to the one it has now. */
function useGrowing(card: React.RefObject<HTMLElement | null>) {
  const last = React.useRef<number | null>(null), going = React.useRef<Animation | null>(null);
  React.useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const seen = going.current ? el.offsetHeight : last.current;
    going.current?.cancel();
    going.current = null;
    const now = last.current = el.offsetHeight;
    if (seen === null || Math.abs(seen - now) < 4 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const grows = going.current = el.animate([{ height: `${seen}px`, overflow: 'clip' }, { height: `${now}px`, overflow: 'clip' }], { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    grows.onfinish = () => { if (going.current === grows) going.current = null; };
  });
}

export function HomeComposer({ draft, onDraft, placeholder, label, sendLabel, busy, wordless = false, slim = false, tools, actions, assets, onAssets, onFiles, onFolder, onSend, control, asks, children }: HostComposerProps) {
  const t = useT();
  const editor = React.useRef<PromptEditorHandle>(null);
  const agents = useLocalAgents();
  React.useEffect(() => { agents.hydrate(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { listing, nameable, words, pill, pills } = useSkillNames('', conversationAgent(undefined, agents.roster, currentAgent(agents)), draft.skills);
  const [resources, setResources] = React.useState<PromptReference[]>(() => (draft.refs ?? []).map(ref => refPill(undefined, ref)));
  const references = React.useMemo(() => [...pills, ...resources], [pills, resources]);
  const pillsOf = (refs: Reference[]) => {
    const added = refs.map(ref => refPill(undefined, ref));
    setResources(kept => [...kept, ...added.filter(row => !kept.some(other => other.id === row.id))]);
    return added;
  };
  React.useImperativeHandle(control, () => ({
    focus: () => editor.current?.focus(),
    say: (text) => { editor.current?.setText(text); editor.current?.focus(); },
    take: () => editor.current?.takeAsk(),
    write: (text) => editor.current?.insertText(text),
    refer: (refs) => editor.current?.insertReferences(pillsOf(refs)),
    name: (skill) => editor.current?.insertReference(pill(skill)),
  }), [pill]); // eslint-disable-line react-hooks/exhaustive-deps
  /* what the agent brings itself is found with the page's own skills */
  const own = listing?.own;
  React.useEffect(() => {
    if (own) asks?.own(own.skills.filter((skill) => !own.filtered || skill.allowed).map(({ name, description }) => ({ name, description })));
  }, [own, asks]);

  const latest = React.useRef({ nameable, words, onDraft });
  latest.current = { nameable, words, onDraft };
  const changed = React.useCallback(({ text, references }: PromptEditorState) => {
    const now = latest.current;
    now.onDraft({
      text,
      refs: references.flatMap(pill => refFromPill(pill) ?? []),
      words: stripPromptReferenceTokens(text).replace(/\s+/g, ' ').trim(),
      skills: activatedSkillIds(references).map((name) => ({
        name, description: now.nameable.find((skill) => skill.name === name)?.description ?? '', title: now.words(name).title,
      })),
    });
  }, []);
  const written = Boolean(draft.text.trim());
  const ready = (wordless || written) && !busy;
  /* spoken instead of typed: what was said, where one writes (lib/voice) */
  const voice = useSpoken(editor, draft.text, () => { if (ready) onSend(); });
  const spoken = voicePlaceholder(voice, t);
  const card = React.useRef<HTMLDivElement>(null);
  useGrowing(card);
  const pickFolder = async () => {
    const path = await app.pickFolder?.({ title: t('project.addFolder') });
    if (path) onFolder(path);
  };
  return (
    /* the chat's styles, without the ground it stands on: the page's own shows round the card */
    <div className="of-chat text-left" style={{ background: 'none' }}>
      {/* the plan workbench in the chat: the goal-mode capsule and the run bar, over the card (both draw nothing
         where no project is open — the home's composer has none; a project's composer mounts them too) */}
      <RunBar />
      <div ref={card} data-prompt-shell="" data-home-composer=""
        className="cursor-text border border-[var(--border)] bg-[var(--chat-composer-bg)]"
        onMouseDown={(event) => {
          /* anywhere on the card is the sentence, but what is pressed on it */
          if ((event.target as Element).closest('button, input, [data-prompt-editor]')) return;
          event.preventDefault();
          editor.current?.focus();
        }}>
        {children}
        <div data-home-layout="" data-speaking={isSpeaking(voice) || undefined}>
          <div data-home-input="">
            <PromptEditor
              ref={editor}
              defaultValue={draft.text}
              references={references}
              onChange={changed}
              onSubmit={() => { if (ready) onSend(); }}
              onPasteFiles={onFiles}
              removeLabel={t('library.removeReference')}
              placeholder={spoken ?? placeholder}
              placeholderContent={spoken ?? (slim || wordless ? placeholder : placeholder.split(/([/@])/).map((part, index) =>
                part === '/' || part === '@' ? <kbd key={index}>{part}</kbd> : part))}
              ariaLabel={label}
              multilinePlaceholder={!slim}
              minHeight={slim ? LINE : 72}
              maxHeight={LINE * 9}
              contentClassName="text-[14px] leading-[26px] text-[var(--text)]"
              asks={asks}
            />
          </div>
          <div data-home-options="">
            <PlanModeSwitch />
            <AddMenu placement="auto" onFiles={onFiles} {...(app.pickFolder ? { onFolder: pickFolder } : {})} />
            {assets}
            {tools}
          </div>
          <div data-home-actions="">
            {actions}
            <ModelPopover placement="auto" align="end" compact />
            <VoiceButton voice={voice} round also={!busy}>
              {busy || wordless || written || !voice.available ? (
                <Tooltip label={sendLabel} shortcut="Enter">
                  <button type="button" aria-label={sendLabel} disabled={!ready} onClick={onSend} data-home-send=""
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg-panel)] transition-[opacity,scale] duration-150 hover:opacity-85 active:scale-95 disabled:cursor-not-allowed disabled:bg-[var(--bg-field)] disabled:text-[var(--text-faint)] disabled:hover:opacity-100 disabled:active:scale-100">
                    {busy ? <Loader2 size={18} className="animate-spin" /> : <ArrowUp size={19} strokeWidth={2.1} />}
                  </button>
                </Tooltip>
              ) : null}
            </VoiceButton>
          </div>
          {isSpeaking(voice) ? <VoiceRow voice={voice} round /> : null}
        </div>
      </div>
    </div>
  );
}
