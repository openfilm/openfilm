/**
 * The chat where no project is open (the window's home, the Library shown over it): a conversation is begun here as
 * anywhere, and needs no project first. Its first message makes it one: a folder in the projects library, named from
 * what was said (projectNameFrom), which Studio has as a project from then on; the project opens in its tab with a new
 * conversation, whose chat sends the message (App.tsx `firstMessage`), and the agent works in that folder as in any:
 * the one picked under the composer here, as in a project.
 */
import React from 'react';
import { CornerDownLeft, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { HOME_CHAT } from 'openfilm/studio-ui/lib/host.ts';
import { projectNameFrom } from 'openfilm/studio-ui/lib/project-name.ts';
import { app } from '../app-bridge';
import { ComposerAction } from './ComposerTools';
import { ModelPopover } from './ModelPopover';
import { PromptEditor, type PromptEditorHandle } from './prompt-editor';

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
  const canStart = Boolean(text.trim()) && !busy && Boolean(app.openConversation);
  return (
    <aside data-home-chat="" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-panel)]">
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <h2 className="text-[17px] font-semibold text-[var(--text)]">{t('home.title')}</h2>
        <p className="max-w-[300px] text-[12.5px] leading-relaxed text-[var(--text-muted)]">{t('home.note')}</p>
      </div>
      {/* the chat fills the place right of the sidebar at the home (shell/desktop-home): the composer keeps a width one reads */}
      <div className="mx-auto flex w-full shrink-0 flex-col gap-2 px-3 pb-3" style={{ maxWidth: 760 }}>
        {banners}
        {error ? <p role="alert" className="px-1 text-[12px] leading-snug text-[var(--danger,#e5484d)]">{error}</p> : null}
        <div data-prompt-shell="" className="rounded-[14px] border border-[var(--border)] bg-[var(--chat-composer-bg)] transition-colors duration-150 focus-within:border-[var(--border-strong)]">
          <div className="flex items-end gap-1.5 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <PromptEditor
                ref={editor}
                defaultValue=""
                references={[]}
                onChange={(state) => setText(state.text)}
                onSubmit={() => void start()}
                removeLabel={t('library.removeReference')}
                placeholder={t('home.placeholder')}
                minHeight={22}
                maxHeight={158}
                contentClassName="text-[13.5px] leading-[22px] text-[var(--text)]"
              />
            </div>
            <ComposerAction label={t('home.send')} shortcut="Enter" data-home-send="" onClick={() => void start()} disabled={!canStart}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <CornerDownLeft size={14} />}
            </ComposerAction>
          </div>
        </div>
        <div className="-mt-1 flex items-center px-0.5"><ModelPopover placement="top" align="start" /></div>
      </div>
    </aside>
  );
}
