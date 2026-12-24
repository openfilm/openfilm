/**
 * The composer of Chat's home (Studio's components/chat-home), which Studio's page draws where its sentence is written
 * (lib/host.ts `composer`): a project's composer with nothing in it of a project yet. Its buttons are the same ones
 * (ComposerTools, the agent's ModelPopover), on a line of their own under the words: what to add at its left, who
 * makes it and Send at its right. `slim`, all of it is on one line, until what is written needs more of them. `/` names a
 * skill, and the agent and model picked here are what the film's conversation begins with, as a new conversation takes
 * those picked last.
 *
 * What it says is given to the page as it is written: the film is begun there, and its conversation sends the words.
 */
import React from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';
import type { AddMode, HostComposerProps } from 'openfilm/studio-ui/lib/host.ts';
import { useT } from '@/i18n';
import { conversationAgent } from '@/lib/conversation-agent';
import { useRoleMentions } from '@/lib/role-mentions';
import { useLibraryMentions } from '@/lib/library-mentions';
import { refFromPill, refPill } from '../studio-refs';
import { useSkillNames } from '@/lib/skill-names';
import { currentAgent, useLocalAgents } from '@/state/local-agent-store';
import { app } from '../app-bridge';
import { AddMenu } from './ComposerTools';
import { Tooltip } from '@/components/Tooltip';
import { ModelPopover } from './ModelPopover';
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

export function HomeComposer({ draft, onDraft, placeholder, label, sendLabel, busy, wordless = false, slim = false, tools, assets, onAssets, onFiles, onFolder, onSend, control, children }: HostComposerProps) {
  const t = useT();
  const editor = React.useRef<PromptEditorHandle>(null);
  const agents = useLocalAgents();
  React.useEffect(() => { agents.hydrate(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { nameable, words, pills, menu } = useSkillNames('', conversationAgent(undefined, agents.roster, currentAgent(agents)), draft.skills);
  const roles = useRoleMentions({ write: (said) => editor.current?.insertText(said) });
  const [resources, setResources] = React.useState<PromptReference[]>(() => (draft.refs ?? []).map(ref => refPill(undefined, ref)));
  const references = React.useMemo(() => [...pills, ...resources], [pills, resources]);
  const librarySearch = useLibraryMentions(menu, refs => {
    const added = refs.map(ref => refPill(undefined, ref));
    setResources(kept => [...kept, ...added.filter(row => !kept.some(other => other.id === row.id))]);
    return added;
  }, file => { onAssets([file]); return null; }, true);
  React.useImperativeHandle(control, () => ({
    focus: () => editor.current?.focus(),
    say: (text) => { editor.current?.setText(text); editor.current?.focus(); },
  }), []);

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
  const ready = (wordless || Boolean(draft.text.trim())) && !busy;
  /* once a line is full the words have the card's width, and keep it till they are gone: taken back and forth, what is
     written would jump about under the caret */
  const card = React.useRef<HTMLDivElement>(null);
  const [full, setFull] = React.useState(false);
  React.useLayoutEffect(() => {
    if (!draft.text) setFull(false);
    else if (slim && !full && (draft.text.includes('\n') || (card.current?.querySelector('[data-prompt-editor]')?.scrollHeight ?? 0) > LINE * 1.6)) setFull(true);
  }, [draft.text, slim, full]);
  const line = slim && !full;
  useGrowing(card);
  const search = () => { editor.current?.focus(); editor.current?.insertText('@'); };
  const pickFolder = async (mode: AddMode) => {
    const path = await app.pickFolder?.({ title: t('project.addFolder') });
    if (path) onFolder(path, mode);
  };
  return (
    /* the chat's styles, without the ground it stands on: the page's own shows round the card */
    <div className="of-chat text-left" style={{ background: 'none' }}>
      <div ref={card} data-prompt-shell="" data-home-composer="" data-slim={line || undefined}
        className="cursor-text border border-[var(--border)] bg-[var(--chat-composer-bg)]"
        onMouseDown={(event) => {
          /* anywhere on the card is the sentence, but what is pressed on it */
          if ((event.target as Element).closest('button, input, [data-prompt-editor]')) return;
          event.preventDefault();
          editor.current?.focus();
        }}>
        {children}
        {/* the same three in both shapes, only placed otherwise: the caret stays where it is */}
        <div className="grid items-center" style={{ gridTemplateColumns: 'auto minmax(0, 1fr) auto', gridTemplateAreas: line ? '"add words send"' : '"words words words" "add . send"' }}>
          <div className={line ? 'px-2' : 'px-5 pt-[18px]'} style={{ gridArea: 'words' }}>
            <PromptEditor
              ref={editor}
              defaultValue={draft.text}
              references={references}
              onChange={changed}
              onSubmit={() => { if (ready) onSend(); }}
              onPasteFiles={onFiles}
              removeLabel={t('library.removeReference')}
              placeholder={placeholder}
              ariaLabel={label}
              multilinePlaceholder={!line}
              minHeight={line ? LINE : LINE * 2}
              maxHeight={LINE * 9}
              contentClassName="text-[16px] leading-[26px] text-[var(--text)]"
              mentions={{ providers: [...roles.groups, ...librarySearch.providers], onMention: () => { librarySearch.load(); return roles.load(); }, label: t('mention.menu') }}
            />
          </div>
          <div className={`flex min-w-0 flex-wrap items-center gap-1 ${line ? 'h-[62px] pl-3' : 'min-h-[60px] py-3 pl-3'}`} style={{ gridArea: 'add' }}>
            <AddMenu placement="auto" onFiles={onFiles} {...(app.pickFolder ? { onFolder: pickFolder } : {})} onReference={search} />
            {assets}
            {tools}
          </div>
          <div className={`flex items-center gap-2 pr-[11px] ${line ? '' : 'self-end pb-[11px]'}`} style={{ gridArea: 'send' }}>
            <ModelPopover placement="auto" align="end" />
            <Tooltip label={sendLabel} shortcut="Enter">
              <button type="button" aria-label={sendLabel} disabled={!ready} onClick={onSend} data-home-send=""
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg-panel)] transition duration-150 hover:opacity-85 active:scale-95 disabled:cursor-not-allowed disabled:bg-[var(--bg-field)] disabled:text-[var(--text-faint)] disabled:hover:opacity-100 disabled:active:scale-100">
                {busy ? <Loader2 size={18} className="animate-spin" /> : <ArrowUp size={19} strokeWidth={2.1} />}
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}
