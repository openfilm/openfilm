/**
 * The chat where no project is open (the window's home, the Library shown over it): a conversation is begun here as
 * anywhere, and needs no project first. Its first message makes it one: a folder in the projects library, named from
 * what was said (projectNameFrom), which Studio has as a project from then on; the project opens in its tab with a new
 * conversation, whose chat sends the message (App.tsx `firstMessage`), and the agent works in that folder as in any:
 * the one picked under the composer here, as in a project.
 */
import React from 'react';
import { ArrowUp, FolderPlus, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { HOME_CHAT } from 'openfilm/studio-ui/lib/host.ts';
import { projectNameFrom } from 'openfilm/studio-ui/lib/project-name.ts';
import { app } from '../app-bridge';
import { ComposerAction } from './ComposerTools';
import { PlanModeSwitch, RunBar } from './ComposerTools';
import { ModelPopover } from './ModelPopover';
import { PromptEditor, type PromptEditorHandle } from './prompt-editor';
import { VoiceButton, voicePlaceholder } from './VoiceButton';
import { VoiceRow } from './VoiceRow';
import { isSpeaking, useSpoken } from '@/lib/voice';

/** A project made in the projects library for a conversation (Studio's createProject: a taken name gets a number). */
async function newProjectFor(name: string): Promise<{ id: string }> {
  const res = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const body = await res.json().catch(() => ({})) as { project?: { id: string }; error?: string };
  if (!res.ok || !body.project) throw new Error(body.error ?? `Studio answered ${res.status}`);
  return body.project;
}

export function HomeChat({ banners }: { banners: React.ReactNode }) {
  const t = useT();
  const editor = React.useRef<PromptEditorHandle>(null);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const start = async () => {
    const said = text.trim();
    if (!said || busy || !app.openConversation) return;
    setBusy(true);
    setError(null);
    try {
      const project = await newProjectFor(projectNameFrom(said, t('home.untitled')));
      await app.openConversation(project.id, null, { text: said });
      editor.current?.clear();
      setText('');
    } catch (e) {
      setError(t('home.failed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };
  /* a new chat asked for where no project is open (the sidebar's, the search's): the words go here */
  React.useEffect(() => {
    const take = () => requestAnimationFrame(() => editor.current?.focus());
    window.addEventListener(HOME_CHAT, take);
    return () => window.removeEventListener(HOME_CHAT, take);
  }, []);
  /* words Studio wrote for the person (the Library's 让 AI 做): here, for them to finish and send */
  React.useEffect(() => app.onAsk?.((request) => { requestAnimationFrame(() => { editor.current?.setText(request.text); editor.current?.focus(); }); }), []);
  /* spoken instead of typed: what was said, where one writes (lib/voice) */
  const voice = useSpoken(editor, text, () => void start());
  const canStart = Boolean(text.trim()) && !busy && Boolean(app.openConversation);
  return (
    <aside data-home-chat="" className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--bg-panel)] px-4">
      <div className="m-auto flex w-full max-w-[656px] shrink-0 flex-col gap-2 py-6">
        <h2 className="mb-4 text-center text-[28px] font-medium tracking-tight text-[var(--text)]">{t('home.title')}</h2>
        {banners}
        {error ? <p role="alert" className="px-1 text-[12px] leading-snug text-[var(--danger,#e5484d)]">{error}</p> : null}
        <div data-prompt-shell="" className="flex flex-col items-end gap-2 rounded-[16px] border border-[var(--border)] bg-[var(--chat-composer-bg)] p-2 transition-colors duration-150 focus-within:border-[var(--border-strong)]">
          <div className="w-full px-2 pt-1.5">
            <PromptEditor
              ref={editor}
              defaultValue=""
              references={[]}
              onChange={(state) => setText(state.text)}
              onSubmit={() => void start()}
              removeLabel={t('library.removeReference')}
              placeholder={voicePlaceholder(voice, t) ?? t('home.placeholder')}
              minHeight={52}
              maxHeight={158}
              contentClassName="text-[15px] leading-[24px] text-[var(--text)]"
            />
          </div>
          {isSpeaking(voice) ? <VoiceRow voice={voice} /> : <div className="flex items-center">
            <VoiceButton voice={voice} also={!busy}>
              {busy || text.trim() || !voice.available ? (
                <ComposerAction label={t('home.send')} shortcut="Enter" look="send" data-home-send="" onClick={() => void start()} disabled={!canStart}>
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={17} strokeWidth={2.2} />}
                </ComposerAction>
              ) : null}
            </VoiceButton>
          </div>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 pl-2">
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <FolderPlus size={15} aria-hidden />{t('home.note')}
          </span>
          <ModelPopover placement="auto" align="end" />
        </div>
        {/* the plan workbench in the chat: nothing here yet — no project is open in the Library's home, and both
           draw themselves only for one. Mounted so a project opened here later has them like any composer. */}
        <RunBar />
        <PlanModeSwitch />
      </div>
    </aside>
  );
}
