/**
 * The chat beside Studio: a conversation with an agent (the app's own, or the person's own Claude Code or Codex) about
 * the project Studio shows; switching projects there switches the conversations here.
 *
 * Kept on this Mac: the sessions per project folder (lib/local-sessions), each turn and what the agent did in it
 * (lib/local-agent-run's saved turns).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { hasMessages, navigationSessions } from '../../src/session-navigation.mjs';
import { ArrowDown, ArrowUp, ChevronLeft, FolderOpen, Loader2, Play, Square, Undo2, X } from 'lucide-react';
import { buildPromptDisplay, type Turn } from '@openfilm/shared';
import { translate, useT } from '@/i18n';
import { ChatBoundary } from '@/components/ChatBoundary';
import type { ConversationWords, OwnSkill, ToolsTyped } from 'openfilm/studio-ui/lib/conversation-tools.ts';
import { ToolsIcon } from 'openfilm/studio-ui/components/ToolsIcon.tsx';
import { LibraryIcon } from 'openfilm/studio-ui/components/LibraryIcon.tsx';
import { ConversationManager, ConversationTitle } from '@/components/ConversationSessionBar';
import { ProjectConversation, TurnUndoContext, primeStoredTranscript } from '@/components/ProjectConversation';
import { ChatSelectionQuote } from '@/components/ChatSelectionQuote';
import { chatReferencesText, toChatQuoteItems, withChatReferences, type ChatQuoteDraftItem, type ChatQuoteItem, type TurnChatQuotes } from '@/lib/chat-quotes';
import { ConversationMenuProvider, type ConversationTarget } from '@/components/ConversationMenu';
import type { ProjectVersion } from '@/components/project-version';
import { ProjectStarters } from '@/components/ProjectStarters';
import { AttachmentPreview, type AttachmentPreviewItem } from '@/components/AttachmentPreview';
import { ModelPopover } from '@/components/ModelPopover';
import { HeldAttachments } from './components/HeldAttachments';
import { useOneLine } from './lib/use-one-line';
import { AddMenu, ComposerAction } from '@/components/ComposerTools';
import { VoiceButton, voicePlaceholder } from '@/components/VoiceButton';
import { VoiceRow } from '@/components/VoiceRow';
import { AddSkillDialog, type PickedSkill } from '@/components/AddSkill';
import { useAppMode } from 'openfilm/studio-ui/lib/app-mode.ts';
import { ConfirmDialog } from 'openfilm/studio-ui/components/ConfirmDialog.tsx';
import { continueConversationView } from 'openfilm/studio-ui/lib/workbench-start.ts';
import { setChatStart, useChatStart } from 'openfilm/studio-ui/lib/side-page.ts';
import { SKILLS_CHANGED } from 'openfilm/studio-ui/lib/project-sources.ts';
import { CardButton } from '@/components/ComposerCard';
import { AppControls } from '@/components/AppAccess';
import { SpendAskCard } from '@/components/SpendAskCard';
import { LocalAgentQuestionCard } from '@/components/TurnQuestionCard';
import { Tooltip } from '@/components/Tooltip';
import { StickToBottomContext, useLiveTurnHold, useStickToBottom } from '@/components/useStickToBottom';
import { PromptEditor, PromptPill, PromptPillHoverContext, PromptPillRevealContext, activatedSkillIds, fileReferenceId, fileReferencePath, promptReferenceToken, resolvePromptReferences, skillReferencePackage, splitPromptReferenceText, stripPromptReferenceTokens, type MentionProvider, type PromptEditorHandle, type PromptEditorState, type PromptPillHover, type PromptReference } from '@/components/prompt-editor';
import { filesFromTransfer, transferHasFiles } from '@/lib/composer-attachments';
import { PROMPT_PICTURES_MAX, attachedPictures, attachmentBlocker, formatFileSize, turnAttachments, useDesktopAttachments, type DesktopAttachment } from '@/lib/desktop-attachments';
import { attachmentPill, attachmentsInText, attachmentWords, canResumeAttachments, foldersToRestore, isAttachmentPill, liftHeld, projectFilePath, sentPill, withHeld } from '@/lib/attachment-pills';
import { deriveProjectTurns } from '@/lib/project-versions';
import { makePlaceholder, mergeAssetLists } from '@/lib/asset-lists';
import { isEmptyBackgroundTurn } from '@/lib/unprompted';
import {
  answerLocalAgentQuestion,
  closeLocalAgentQuestion,
  cancelLocalAgentTurn,
  createLocalAgentTurn,
  finishRunningLocalTurn,
  latestQueuedInput,
  loadLocalAgentTurns,
  localAgentTurn,
  makeLocalAgentTurnId,
  onUnpromptedTurn,
  recallLocalAgentInput,
  recoverLocalAgentTurns,
  registerRunningLocalTurn,
  runLocalAgentTurn,
  steerLocalAgentTurn,
  runningLocalTurns,
  recoverLoggedTurns,
  restingItems,
  saveLocalAgentTurn,
  undoLocalAgentTurn,
  useLocalAgentTurn,
  useRunningLocalTurns,
  useWaitingLocalTurns,
  waitForRunningLocalTurn,
  type LocalAgentTurn,
  type LocalTranscriptStore,
} from '@/lib/local-agent-run';
import { desktopBridge, type LocalAgentFailure, type LocalAgentId, type LocalAgentTurnMeta, type ModelConnectionFailure, type PromptImage } from '@/lib/desktop-bridge';
import { interruptedPrompt, videoHandoff, withConversationSoFar, withInterruptedTask } from '@/lib/conversation-so-far';
import { undoNotes } from '@/lib/undo-notes';
import { forkConversation, forkTitle } from '../../src/conversation-fork.mjs';
import { referencePictures } from '@/lib/ref-pictures';
import type { TurnFileChanges } from '@/lib/file-changes';
import { readBalance, type TurnBalance } from '@/lib/balance';
import { BalanceNotice } from '@/components/BalanceNotice';
import { deepSeekPause } from '../../src/deepseek-offer.mjs';
import { useFestival } from 'openfilm/studio-ui/components/festival/campaign.ts';
import { DeepSeekPause, ResumeAfterOffer } from '@/components/DeepSeekPause';
import { CopyDiagnostics } from '@/components/CopyDiagnostics';
import { Notice, type NoticeTone } from '@/components/NoticeCard';
import { ModelConnectionDetails } from '@/components/ModelConnectionDetails';
import { assistantReference } from '@/lib/assistant-reference';
import { accountName, accountTrouble } from '@/lib/account-trouble';
import { accountModel, accountModelOf, routeWithoutKey } from '@/lib/route-without-key';
import { keptNote } from '@/lib/studio-film';
import { partsNote } from '@/lib/shown-part';
import { partsLastChanged, partsMeant, usePartTabsOfChat } from '@/lib/part-tabs';
import { studioRefsFromTransfer, transferHasStudioRefs } from '@/lib/studio-transfer';
import { agentModelSummary, agentOptions, currentAgent, effectivePrefs, offeredOption, useLocalAgents } from '@/state/local-agent-store';
import { useLiveActivityFromStore } from '@/lib/live-activity';
import { loadLastSession, loadSessions, newSession, saveLastSession, updateSessions, useSessions } from '@/lib/local-sessions';
import { renewForLocalSources, type ProjectSessionItem } from '@/lib/project-sessions';
import { conversationAgent, conversationAgentOverrides, conversationPrefs, conversationPrefsAfterTurn, keptPrefs } from '@/lib/conversation-agent';
import { AGENT_DEFINITIONS, isAgentId } from '../../src/agent-definitions.mjs';
import { agentMark } from '@/components/AgentIcons';
import type { TranscriptItem } from '@/lib/agent-transcript';
import type { HostAsks, HostConversationEdit } from 'openfilm/studio-ui/lib/host.ts';
import { app, type FfmpegState, type FirstMessage, type Project, type Reference, type ReferenceSelection } from './app-bridge';
import { handToChat } from 'openfilm/studio-ui/lib/chat-hand.ts';
import { plainReference } from 'openfilm/studio-ui/lib/references.ts';
import { sideHistory } from 'openfilm/studio-ui/lib/side-history.ts';
import { referenceOf } from 'openfilm/studio-ui/lib/own-references.ts';
import { LOCAL_MEDIA_DRAG, localMediaOf, SAID_DRAG, saidOf } from 'openfilm/studio-ui/lib/resource-drag.ts';
import { Divider } from './components/Divider';
import { draftRefs, linkOfRef, localReferences, localReferencesText, withLocalReferences, pillCard, refFromPill, refPill, sameStudioThing, selectionMoment, selectionRange, selectionRefs, studioReferencesText } from './studio-refs';
import { inChat } from './lib/chat-layer';
import { escStopper } from './lib/esc-stop';
import { chatTurns, dropChatTurns, putChatTurn, useProjectChat } from './lib/chat-store';
import { useRoleMentions } from './lib/role-mentions';
import { useLibraryMentions } from './lib/library-mentions';
import { parts as given } from './lib/parts';
import { namedSkill, useSkillNames } from './lib/skill-names';
import { useComposerDrafts, useDraftBook } from './lib/use-composer-drafts';
import { readDrafts, storeDraft, type ComposerDraft, type DraftBook } from './lib/composer-drafts';
import { askOf } from './lib/tag-asks';
import { useWatchedLinks } from './lib/use-watched-links';
import { isSpeaking, useSpoken } from './lib/voice';
import { givenAfter, prepareSkillPages } from './lib/skill-pages';
import { colorNoticeDisplay, COLOR_NOTICE_MERGE_MS, buildColorNoticeMessage, shouldAutoReplyColorNotice, type ColorNoticeInput } from './lib/color-notice';
import { ChatProjectContext, WaitingContext } from './lib/developer';

const NO_ITEMS: TranscriptItem[] = [];
const EMPTY_STORE: LocalTranscriptStore = { get: () => NO_ITEMS, subscribe: () => () => {} };
const QUEUE_KEY = /mac/i.test(navigator.platform) ? '⌥ Enter' : 'Alt+Enter';

// The available width depends on both the sidebar and which controls are next to the editor.
function ComposerHint({ text, compact }: { text: string; compact: string }) {
  const line = React.useRef<HTMLSpanElement>(null);
  const [short, setShort] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = line.current!;
    const measure = () => setShort(el.scrollWidth > el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return <>
    <span ref={line} className={short ? 'invisible absolute block w-full overflow-hidden' : 'block'}>{text}</span>
    {/* a block: smaller words in a line of larger ones make it a little higher than the line, and there was a scrollbar */}
    {short && <span className="block truncate text-[12px]">{compact}</span>}
  </>;
}

function QueuedInputs({ turn, disabled, onRecall }: {
  turn: LocalAgentTurn; disabled: boolean; onRecall: (id: string) => void;
}) {
  const t = useT();
  const items = React.useSyncExternalStore(turn.store.subscribe, turn.store.get);
  const waiting = items.filter(item => item.kind === 'input' && item.inputState === 'followUp');
  if (!waiting.length) return null;
  return (
    <ol data-queued-inputs="" aria-label={t('activityInput.followUp')} aria-live="polite"
      className="max-h-36 overflow-y-auto rounded-[12px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1">
      {waiting.map((item, index) => {
        const id = item.id.slice('input:'.length);
        return (
          <li key={id} data-input-state="followUp" className="flex min-h-7 items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
            <span className="min-w-4 text-right tabular-nums text-[var(--text-faint)]" aria-hidden>{index + 1}.</span>
            <span className="min-w-0 flex-1 truncate" title={item.text}>{item.text}</span>
            {turn.queuedDrafts.get(id) != null && (
              <ComposerAction label={t('composer.recall')} disabled={disabled} onClick={() => onRecall(id)}
                shortcut={index === waiting.length - 1 ? QUEUE_KEY : undefined}>
                <Undo2 size={14} aria-hidden />
              </ComposerAction>
            )}
          </li>
        );
      })}
    </ol>
  );
}

interface ChatMessage {
  offer?: LocalAgentTurnMeta['offer'];
  id: string;
  sessionId: string;
  agent: LocalAgentId;
  instruction: string;
  continuedFromTurn?: string;
  display: Turn['promptDisplay'];
  refs: Reference[];
  files: Array<Omit<DesktopAttachment, 'file' | 'previewUrl'>>;
  skills: string[];
  /** the project's parts it is for (their ids, lib/part-tabs): those it names, else those its conversation holds */
  parts?: string[];
  /** Assistant reply passages and comments quoted on this message (lib/chat-quotes). */
  chatQuotes?: ChatQuoteItem[];
}

/** A stop during preparation leaves the original message ready to send when the task is continued. */
type ChatTurn = Turn & TurnChatQuotes & { offer?: LocalAgentTurnMeta['offer']; unsent?: ChatMessage; retryHandoff?: { text: string; digest: string }; modelConnection?: ModelConnectionFailure };

const isActive = (turn: Turn | undefined) => turn?.status === 'generating' || turn?.status === 'failing' || turn?.status === 'canceling';
const STOPPED = { status: 'cancelled', cancelReason: 'user' } as const;

/** how often a running turn is kept, at most (it changes with every word); each keep writes the whole transcript */
const KEEP_RUNNING_MS = 5000;

/** On a video's thumbnail: it plays, it is not a picture. */
/* between the chat's root (the add-skill dialog) and the project's chat: a skill added, a skill to make */
const MAKE_SKILL = 'openfilm:make-skill';

export function App({ initialProject, initialSelection, initialFfmpeg }: {
  initialProject: Project | null;
  initialSelection: ReferenceSelection | null;
  initialFfmpeg: FfmpegState;
}) {
  const t = useT();
  const [project, setProject] = React.useState<Project | null>(initialProject);
  const [ffmpeg, setFfmpeg] = React.useState<FfmpegState>(initialFfmpeg);
  const [browser, setBrowser] = React.useState<{ state: string; message?: string } | null>(null);
  const [studioFailed, setStudioFailed] = React.useState<string | null>(null);
  const [selection, setSelection] = React.useState<ReferenceSelection | null>(initialSelection);
  /* the project's assets open over this column (Studio draws them; the chat keeps only its composer, below them) */
  const [assetsOpen, setAssetsOpen] = React.useState<boolean>(() => app.assetsOpen?.() ?? false);
  const [assetsOverlay, setAssetsOverlay] = React.useState(() => app.assetsOverlay?.() ?? app.assetsOpen?.() ?? false);
  React.useEffect(() => {
    const stops = [
      app.onAssets(open => { setAssetsOpen(open); if (!app.onAssetsOverlay) setAssetsOverlay(open); }),
      ...(app.onAssetsOverlay ? [app.onAssetsOverlay(setAssetsOverlay)] : []),
      app.onProject(setProject),
      app.onSelection(setSelection),
      app.onFfmpeg(setFfmpeg),
      app.onStudioBrowser(setBrowser),
      app.onStudioFailed(setStudioFailed),
    ];
    return () => { for (const stop of stops) stop(); };
  }, []);

  /* "Add a skill" in the examples (on a project or a new tab's launcher): its dialog, here at the root so it opens on
     either; naming the one added and making one with the agent only where a project's chat is */
  const [addingSkill, setAddingSkill] = React.useState(false);
  React.useEffect(() => app.onAddSkill?.(() => setAddingSkill(true)), []);

  /* the project's chat record, read from its folder before its conversation shows */
  const chat = useProjectChat(project);
  const ffState = typeof ffmpeg === 'object' && ffmpeg ? ffmpeg : null;
  /* what Studio and its tools tell, as notices on the composer: each closed stays closed for what it said */
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set());
  const notice = (key: string, tone: NoticeTone, text: React.ReactNode, closable = true) => (closed.has(key) ? null : (
    <Notice key={key} tone={tone} {...(closable ? { onClose: () => setClosed((set) => new Set(set).add(key)) } : {})}>{text}</Notice>
  ));
  const banners = (
    <>
      {studioFailed ? notice(`studio:${studioFailed}`, 'error', t('banner.studioFailed').replace('{error}', studioFailed)) : null}
      {ffmpeg === false ? notice('ffmpeg:missing', 'warn', <>{t('banner.ffmpegMissing')} <code className="font-mono">{navigator.platform.startsWith('Win') ? 'winget install ffmpeg' : /mac/i.test(navigator.platform) ? 'brew install ffmpeg' : 'sudo apt install ffmpeg'}</code></>) : null}
      {ffState?.state === 'blocked' ? notice('ffmpeg:blocked', 'warn', t('banner.ffmpegBlocked')) : null}
      {ffState?.state === 'downloading' ? notice('ffmpeg:downloading', 'info', t('banner.ffmpegDownloading').replace('{n}', String(Math.round((ffState.progress ?? 0) * 100)))) : null}
      {ffState?.state === 'failed' ? notice(`ffmpeg:${ffState.message ?? ''}`, 'error', t('banner.ffmpegFailed').replace('{error}', ffState.message ?? '')) : null}
      {browser?.state === 'downloading' ? notice('browser:downloading', 'info', t('banner.browserDownloading')) : null}
      {browser?.state === 'failed' ? notice(`browser:${browser.message ?? ''}`, 'error', t('banner.browserFailed').replace('{error}', browser.message ?? '')) : null}
    </>
  );

  const onProject = Boolean(project) && /^\/projects\//.test(location.pathname);
  return (
    <div className={`relative flex h-full flex-col ${assetsOverlay ? '' : 'bg-[var(--bg-panel)]'}`}>
      {addingSkill ? (
        <AddSkillDialog onClose={() => setAddingSkill(false)} onAdded={async () => { window.dispatchEvent(new Event(SKILLS_CHANGED)); }}
          onPick={onProject ? (skill) => app.useSkill?.(skill) : undefined}
          onMake={onProject ? () => window.dispatchEvent(new Event(MAKE_SKILL)) : undefined} />
      ) : null}
      {/* shell.css owns the single line below the window's top bar. The seam on the right is the resize handle. */}
      <Divider />
      <div className="flex min-h-0 flex-1 flex-col">
        {project && chat.state === 'ready'
          ? <ProjectChat key={`${project.id}:${project.path}`} project={project} banners={banners} selection={selection && selection.projectId === project.id ? selection : null} assetsOpen={assetsOpen} assetsOverlay={assetsOverlay} />
          /* no project open: one writes on Studio's page where a film is begun, over all of this */
          : !project && !/^\/projects\//.test(location.pathname) ? <HomeWords />
          : (
            <aside className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-panel)]">
              {/* the project's record could not be read: said, with a way to read it again, and no composer, as a
                  message sent now would be kept in a record that has none of its conversations (lib/chat-store) */}
              {chat.state === 'failed' ? (
                <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[12px] text-[var(--text-muted)]">
                  <span>{t('project.historyReadFailed')}</span>
                  {chat.error ? <span className="max-w-full break-words text-[11px] text-[var(--text-faint)]">{chat.error}</span> : null}
                  <button type="button" onClick={chat.retry} className="mt-1 underline underline-offset-2 hover:text-[var(--text)]">{t('project.retry')}</button>
                </div>
              ) : <div className="flex flex-1 items-center justify-center"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" /></div>}
              <div className="flex shrink-0 flex-col gap-2 px-4 pb-3 empty:hidden">{banners}</div>
            </aside>
          )}
      </div>
    </div>
  );
}

/** With no project open, what Studio writes for the person (a skill tried, words of the Community's) goes to the page where
    a film is begun (openfilm/studio-ui/components/chat-home), for them to finish and send. */
function HomeWords() {
  React.useEffect(() => {
    const write = (words: string) => { handToChat({ files: [], words }); sideHistory.open({ page: 'home' }); };
    const stops = [app.onAsk?.((request) => write(request.text)), app.onUseSkill?.((skill) => write([`/${skill.name}`, skill.say].filter(Boolean).join(' ')))];
    return () => { for (const stop of stops) stop?.(); };
  }, []);
  return null;
}

type PaneProps = { project: Project; banners: React.ReactNode; selection: ReferenceSelection | null; assetsOpen: boolean; assetsOverlay: boolean };
type StartChat = { id: string; message?: FirstMessage };

/** Only mounted once the history was read. Fork from that record even if the pane cannot render. */
function forkSession(path: string, id: string, title?: string) {
  const session = loadSessions(path).find((s) => s.id === id);
  if (!session) return null;
  const fresh = newSession();
  const forked = forkConversation(session, chatTurns(path), { id: fresh.id, now: fresh.createdAt,
    title: title ?? forkTitle(session.title || translate('project.untitledSession'), translate('projectMenu.forkTitle')) });
  for (const entry of forked.turns) putChatTurn(path, entry);
  updateSessions(path, (list) => [forked.session as ProjectSessionItem, ...list]);
  return fresh.id;
}

function ProjectChat(props: PaneProps) {
  const [start, setStart] = React.useState<StartChat>();
  return (
    <ChatBoundary fallback={retry => (
      <ChatRecovery project={props.project} resume={next => { setStart(next); retry(); }} />
    )}>
      <RestoredChat {...props} start={start} />
    </ChatBoundary>
  );
}

function RestoredChat(props: PaneProps & { start?: StartChat }) {
  const book = useDraftBook(props.project.id);
  return book ? <ChatPane {...props} book={book} /> : null;
}

/** The failed pane took its listeners with it. Let the sidebar open a different chat directly,
 * without mounting the failing one first or replacing the project's history with an empty list. */
function ChatRecovery({ project, resume }: { project: Project; resume: (next?: StartChat) => void }) {
  const t = useT();
  React.useEffect(() => app.onSelectConversation(project.id, (id, message) => {
    if (id === null) resume({ id: newSession().id, message });
    else if (loadSessions(project.path).some(s => s.id === id)) resume({ id });
    else void app.chat.loadDrafts?.(project.id).then(book => {
      if (book.drafts.some(row => row.id === id)) resume({ id });
    }).catch(() => {});
  }), [project.id, project.path, resume]);
  React.useEffect(() => app.onEditConversation(project.id, (id, edit) => {
    if (!edit.fork) return false;
    const fork = forkSession(project.path, id, edit.fork);
    if (!fork) return false;
    resume({ id: fork });
    return true;
  }), [project.id, project.path, resume]);
  return (
    <aside role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-[12px] text-[var(--text-muted)]">
      <span>{t('project.messagesLoadFailed')}</span>
      <div className="flex gap-4 text-[var(--text)]">
        <button type="button" className="underline underline-offset-2" onClick={() => resume()}>{t('project.retry')}</button>
        <button type="button" className="underline underline-offset-2" onClick={() => resume({ id: newSession().id })}>{t('projectMenu.newSession')}</button>
      </div>
    </aside>
  );
}

/** the app tells no placement: nothing to listen to */
const noPlacementChange = () => () => {};

/** One project's conversation column: the session bar, the conversation, the composer and its agent. */
function ChatPane({ project, banners, selection, assetsOpen, assetsOverlay, start, book }: PaneProps & { start?: StartChat; book: DraftBook }) {
  const t = useT();
  const projectKey = project.path;

  /* ── sessions: the one list of the project's record (lib/chat-store), never a copy of it here, which a change
     made from would write over conversations it did not have ── */
  const sessions = useSessions(projectKey);
  const [sessionId, setSessionId] = React.useState<string>(() => {
    const list = loadSessions(projectKey);
    if (start) return start.id;
    if (book.last) return book.last;
    const last = loadLastSession(projectKey);
    return last && list.some((s) => s.id === last) ? last : list[0]?.id ?? newSession().id;
  });
  const [initial] = React.useState(() => book.rows.get(sessionId));
  const shownSession = React.useRef(sessionId);
  React.useEffect(() => {
    if (sessions.some(s => s.id === sessionId)) saveLastSession(projectKey, sessionId);
  }, [projectKey, sessionId, sessions]);
  const touchSession = React.useCallback((id: string, patch: (s: ProjectSessionItem) => Partial<ProjectSessionItem>) => {
    updateSessions(projectKey, (list) => {
      const now = new Date().toISOString();
      const found = list.find((s) => s.id === id);
      const base = found ?? { ...newSession(), id };
      const next = { ...base, ...patch(base), updatedAt: now };
      return [next, ...list.filter((s) => s.id !== id)];
    });
  }, [projectKey]);
  /* renamed, pinned or archived: changed where it is, its day kept (touchSession's is for being talked in) */
  const editSession = React.useCallback((id: string, patch: Partial<ProjectSessionItem>) => {
    updateSessions(projectKey, (list) => (list.some((s) => s.id === id)
      ? list.map((s) => (s.id === id ? { ...s, ...patch } : s))
      : [{ ...newSession(), id, ...patch }, ...list]));
  }, [projectKey]);
  /* the conversation shown is read: its unread mark (the sidebar's dot) goes as it is opened */
  React.useEffect(() => {
    if (loadSessions(projectKey).find((s) => s.id === sessionId)?.unread) editSession(sessionId, { unread: false });
  }, [projectKey, sessionId, editSession]);
  /* the workbenches beside each conversation (its tabs, the one in front) are Studio's to keep, by the conversation
     shown (published below): Studio lib/workbench-start */

  /* ── turns: the ones kept on this Mac, and the one running now ── */
  const readTurns = (id: string): Turn[] => {
    const saved = loadLocalAgentTurns(projectKey, id);
    for (const entry of saved) primeStoredTranscript(entry.turn.id, entry.items);
    const live = runningLocalTurns(projectKey).filter((r) => r.sessionId === id).map((r) => r.turn);
    return mergeAssetLists([...saved.map((entry) => entry.turn), ...live], []);
  };
  const [turns, setTurns] = React.useState<Turn[]>(() => readTurns(sessionId));
  const resumeRequests = React.useRef(new Map<string, () => void>());
  const [, renderResume] = React.useReducer((revision: number) => revision + 1, 0);
  const [rev, bump] = React.useReducer((n: number) => n + 1, 0);
  /* read again in the render that shows another conversation (or is asked to), not after it: the one shown is never
     drawn empty for a frame (the skills of a new one flashing in between) */
  const [readFor, setReadFor] = React.useState({ session: sessionId, rev });
  if (readFor.session !== sessionId || readFor.rev !== rev) {
    setReadFor({ session: sessionId, rev });
    setTurns(readTurns(sessionId));
  }

  /** This turn is over: the Mac keeps it, the conversation shows it as it ended. */
  function settleLocalTurn(meta: LocalAgentTurnMeta, turn: LocalAgentTurn, patch: Partial<ChatTurn & TurnBalance>): ChatTurn {
    const id = meta.turnId;
    finishRunningLocalTurn(id);
    /* the model that answered, for an agent whose session names none (GitHub Copilot's): its footer says it */
    if (turn.model) patch = { ...patch, localAgent: { id: meta.agent, model: turn.model } };
    const done: ChatTurn = { ...(meta.turn as ChatTurn), ...patch, updatedAt: new Date().toISOString() };
    primeStoredTranscript(id, turn.items);
    saveLocalAgentTurn(meta.projectId, done, turn.items);
    /* a turn the agent started by itself that ended with nothing in it leaves no line behind */
    setTurns((list) => (isEmptyBackgroundTurn(done, turn.items)
      ? list.filter((item) => item.id !== id)
      : list.map((item) => (item.id === id ? { ...item, ...patch, updatedAt: done.updatedAt } : item))));
    return done;
  }

  const [chatRestored, setChatRestored] = React.useState(false);
  /* the page was reloaded while a turn ran (the window, its session and the agent stayed): put it back */
  React.useEffect(() => {
    let alive = true;
    void recoverLocalAgentTurns(projectKey).then((list) => {
      if (!alive) return;
      for (const r of list) {
        registerRunningLocalTurn({
          id: r.meta.turnId, projectId: projectKey, projectTitle: r.meta.projectTitle, sessionId: r.meta.sessionId,
          agent: r.meta.agent, prompt: r.meta.prompt, startedAt: r.meta.startedAt, turn: r.meta.turn as Turn,
        });
        bump();
        void r.finished.then((result) => {
          if (result.ok) settleLocalTurn(r.meta, r.turn, r.turn.interrupted || result.stopReason === 'cancelled' ? STOPPED : { status: 'ready' });
          else if (r.turn.interrupted) settleLocalTurn(r.meta, r.turn, STOPPED);
          else if (result.stall) settleLocalTurn(r.meta, r.turn, { status: 'cancelled' });
          else {
            const reason = result.error.replace(/^Internal error:\s*/i, '').trim() || result.error;
            const balance = readBalance(result.balance);
            r.turn.patch(balance ? { balance } : { error: reason });
            settleLocalTurn(r.meta, r.turn, { status: 'error', error: reason, modelConnection: result.modelConnection, ...(balance ? { balance } : {}) });
          }
        }).finally(() => { r.ack(); bump(); afterStop(r.meta.turnId); });
      }
      /* then the turns only the logs have (the app closed on them before they were kept): made again, and shown */
      return recoverLoggedTurns(projectKey).then((made) => { if (made && alive) bump(); });
    }).catch(() => {}).finally(() => { if (alive) setChatRestored(true); });
    return () => { alive = false; };
    // settleLocalTurn only reads stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  /* the shown conversation's only: for the moment after another tab is shown, `turns` are still the last one's */
  const ordered = React.useMemo(
    () => turns.filter((turn) => turn.sessionId === sessionId).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [turns, sessionId],
  );
  const asset: ChatTurn | undefined = ordered.at(-1);
  const localTurn = useLocalAgentTurn(asset?.id ?? null);
  const agentInterrupted = Boolean(localTurn?.state.error);
  const active = isActive(asset) && !agentInterrupted;
  const blank = ordered.length === 0;
  const opLog = React.useMemo(() => (blank ? [] : deriveProjectTurns(ordered, [], asset?.id ?? null)), [blank, ordered, asset?.id]);

  /* why the last turn failed: as it happened, or, the chat opened again on it (the app restarted), as it was kept */
  const turnError = localTurn ? localTurn.state.error : asset?.status === 'error' && !(asset as Turn & TurnBalance).balance ? asset.error ?? null : null;
  const offerPause = React.useMemo(() => asset?.localAgent?.id === 'openfilm' && turnError
    ? deepSeekPause(turnError, Date.parse(asset.updatedAt) || Date.now()) : null,
  [asset?.localAgent?.id, asset?.updatedAt, turnError]);
  const [paidResume, setPaidResume] = React.useState<string | null>(null);
  const modelConnection = asset?.modelConnection;
  const oldConnectionError = (asset?.localAgent?.id === 'openfilm' || asset?.localAgent?.id === 'byok')
    && (turnError === 'Connection error.' || turnError === 'terminated'
      || turnError === 'The connection to the model service was interrupted. Continue to pick up this task.');
  const errorNoticeKey = `error:${asset?.id}:${asset?.updatedAt}:${turnError}`;
  const liveStore = localTurn?.turn.store ?? EMPTY_STORE;
  const activity = useLiveActivityFromStore(liveStore, localTurn?.state.thinking ?? false, false);

  /* ── the agent ── */
  const la = useLocalAgents();
  const festival = useFestival();
  // Match Home's free-only intent even on a stale frame after wake. The transport
  // checks the actual account model before adding the header to a request.
  const freeChatOffered = festival.freeChat && !festival.preview;
  React.useEffect(() => { la.hydrate(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* the agent this conversation used and its options, whatever was picked since in another one; a new conversation
     takes the one picked last (lib/conversation-agent). A conversation from before they kept it: its last turn's agent */
  const shownSessionItem = sessions.find((s) => s.id === sessionId);
  const hasHistory = (shownSessionItem?.turns ?? 0) > 0;
  const overrides = conversationAgentOverrides(shownSessionItem);
  const lastTurnAgent = asset?.sessionId === sessionId ? asset.localAgent?.id : undefined;
  const usedAgent = [overrides?.agent, lastTurnAgent].find((id): id is LocalAgentId => Boolean(id) && isAgentId(id));
  const agent = conversationAgent(usedAgent, la.roster, currentAgent(la));
  /** an agent as the timeline tabs show it: its name and mark (none: the app's own) */
  const agentWho = React.useCallback((id: string): { agent: string; mark?: NonNullable<ReturnType<typeof agentMark>> } => {
    const mark = agentMark(id);
    return { agent: isAgentId(id) ? AGENT_DEFINITIONS[id].name : id === 'byok' ? t('composer.agentOwnKey') : 'OpenFilm', ...(mark ? { mark } : {}) };
  }, [t]);
  const agentPrefs = conversationPrefs(la.prefs, overrides?.agentPrefs);
  /** the agent or an option changed in the menu: kept on this conversation, once it has said something (a new one
      takes the pick); not a use of it, so it keeps its place in the list */
  const keepOnSession = React.useCallback((patch: (s: ProjectSessionItem) => Partial<ProjectSessionItem>) => {
    updateSessions(projectKey, (list) => (list.some((s) => s.id === sessionId && s.turns > 0)
      ? list.map((s) => (s.id === sessionId ? { ...s, ...patch(s) } : s))
      : list));
  }, [projectKey, sessionId]);

  /* what an agent's command asks before it spends: above the composer, as the agent's own questions are */
  const spendAsks = React.useSyncExternalStore((change) => app.asks.onChange(change), app.asks.get);
  const spendAsk = spendAsks.find(ask => ask.sessionId === sessionId) ?? spendAsks.find(ask => !ask.sessionId) ?? null;

  /* ── the composer ── */
  const thread = useStickToBottom();
  /* scrolled away from the conversation's start: what passes under the session bar fades into it */
  const [scrolled, setScrolled] = React.useState(false);
  const tail = useLiveTurnHold(thread.pinIfFollowing, active);
  const composerRef = React.useRef<PromptEditorHandle>(null);
  const previousSession = React.useRef(sessionId);
  React.useLayoutEffect(() => {
    if (previousSession.current !== sessionId) composerRef.current?.focus();
    previousSession.current = sessionId;
  }, [sessionId]);
  /* the composer and what stands on it (a question): its height is all this view keeps while the assets
     are open, the drawer above meeting it */
  const composerBlockRef = React.useRef<HTMLDivElement>(null);
  /* the way back to the conversation, over the middle of the assets only: beside it they run on down to the composer */
  const backRowRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const block = composerBlockRef.current;
    if (!block) return undefined;
    const tell = () => {
      const height = Math.ceil(block.getBoundingClientRect().height);
      const back = Math.floor(backRowRef.current?.getBoundingClientRect().height ?? 0);
      /* it stands on the assets themselves, nothing shading it: the panel's color begins under it */
      block.style.setProperty('--back-row', `${back}px`);
      app.setComposerHeight(height, height - back);
    };
    tell();
    const seen = new ResizeObserver(tell);
    seen.observe(block);
    return () => seen.disconnect();
  }, []);
  /* what is written, and the files that stand over it, by pill id: the two are the message (`followUp`, below) */
  const [begun] = React.useState(() => liftHeld(initial?.text ?? '', (id) => Boolean(book.attachments?.some((file) => file.id === id))));
  const [written, setWritten] = React.useState(begun.written);
  const [writtenRefs, setWrittenRefs] = React.useState<PromptReference[]>(initial?.references ?? []);
  const [held, setHeld] = React.useState<readonly string[]>(begun.held);
  const heldNow = React.useRef(held);
  heldNow.current = held;
  const [quoteDrafts, setQuoteDrafts] = React.useState<ChatQuoteDraftItem[]>(initial?.quotes ?? []);
  /** what the person pointed at in Studio for this message, by pill id */
  const [studioRefs, setStudioRefs] = React.useState<Map<string, Reference>>(() => initial?.studio ?? new Map());
  const [online, setOnline] = React.useState(() => navigator.onLine);
  React.useEffect(() => {
    const changed = () => setOnline(navigator.onLine);
    window.addEventListener('online', changed);
    window.addEventListener('offline', changed);
    return () => { window.removeEventListener('online', changed); window.removeEventListener('offline', changed); };
  }, []);
  const [followUpError, setFollowUpError] = React.useState<string | null>(null);
  /* the notices on the composer closed here (NoticeCard): each stays closed for what it said */
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set());
  const close = (key: string) => setClosed((set) => new Set(set).add(key));
  const composerFiles = useDesktopAttachments(project, book.attachments);
  const heldFiles = React.useMemo(() => attachmentsInText(composerFiles.files, held.map((id) => ({ id }))), [composerFiles.files, held]);
  const followUp = withHeld(written, held);
  const followUpRefs = React.useMemo<PromptReference[]>(
    () => (held.length ? [...writtenRefs.filter((pill) => !held.includes(pill.id)), ...heldFiles.map(attachmentPill)] : writtenRefs),
    [writtenRefs, held, heldFiles],
  );
  /** files brought in, over the words; the caret goes on where it was */
  const hold = (files: ReadonlyArray<{ id: string }>) => {
    if (!files.length) return;
    setHeld((list) => [...list, ...files.map((file) => file.id)]);
    composerRef.current?.focus();
  };
  // Library paths resolve asynchronously. A drop belongs to the draft that received it.
  const pendingDrops = React.useRef(new Set<symbol>());
  /* a file of the message being written, opened to look at */
  const [openedFile, setOpenedFile] = React.useState<AttachmentPreviewItem | null>(null);
  const attachFolder = async () => {
    const conversation = shownSession.current;
    const path = await app.pickFolder?.({ title: t('project.addFolder') });
    if (!path || shownSession.current !== conversation || !composerRef.current) return;
    const added = composerFiles.addPaths([path], { error: t('project.referenceFailed') }, 'link');
    hold(added);
  };
  const [dropping, setDropping] = React.useState(false);
  /** files of the project pointed at with @ (their pills turn back into their paths when sent) */
  const [fileRefs, setFileRefs] = React.useState<PromptReference[]>(initial?.files ?? []);
  /* the project's parts as Studio's tabs (a film's timelines), two or more: where a message is for; one referenced with @ */
  const parts = usePartTabsOfChat(project.id);
  const partsNow = React.useRef(parts);
  partsNow.current = parts;
  const followUpFilled = followUp.trim().length > 0 || quoteDrafts.length > 0;
  const latestDraft = React.useRef(followUp);
  latestDraft.current = followUp;
  /* the composer's button stops the turn while it runs, until something is written to send */
  const resumeWaiting = Boolean(asset && resumeRequests.current.has(asset.id));
  const stopping = (active || resumeWaiting) && !followUpFilled;
  /** skills named with the Skills button or `/`, and those this message can name (lib/skill-names) */
  const { listing: skillListing, reload: reloadSkills, words: skillWords, pill: skillPill, pills: skillRefs, setPills: setSkillRefs, nameable: nameableSkills, items: skillItems } = useSkillNames(project.path, agent, initial?.skills.map(namedSkill));
  const composing = React.useMemo(() => ({
    text: followUp, quotes: quoteDrafts, references: followUpRefs, studio: studioRefs, files: fileRefs, skills: skillRefs,
  }), [followUp, quoteDrafts, followUpRefs, studioRefs, fileRefs, skillRefs]);
  const drafts = useComposerDrafts(project.id, book, sessionId, composing, composerFiles.files);
  const composerPills = React.useMemo(
    () => [...[...studioRefs.entries()].map(([id, ref]) => refPill(id, ref)), ...fileRefs, ...skillRefs, ...composerFiles.files.map(attachmentPill)],
    [studioRefs, fileRefs, skillRefs, composerFiles.files],
  );
  /** files brought in (dropped, pasted, picked with +): over the words, or where they were let go in them */
  const attachFiles = (files: File[], point?: { x: number; y: number }, picked = false) => {
    const added = composerFiles.add(files, picked);
    if (!point) hold(added);
    else if (added.length) composerRef.current?.insertReferences(added.map(attachmentPill), point);
  };
  const attachmentOf = React.useCallback(
    (pill: { id: string }) => (isAttachmentPill(pill.id) ? composerFiles.files.find((f) => f.id === pill.id) : undefined),
    [composerFiles.files],
  );
  const attachmentState = React.useCallback((pill: PromptReference) => {
    const state = attachmentOf(pill)?.state;
    return state === 'pending' || state === 'failed' ? state : null;
  }, [attachmentOf]);
  const opensPill = React.useCallback((pill: PromptReference) => isAttachmentPill(pill.id), []);
  /* a video named by its link is watched for the agent while one writes (lib/watched-links) */
  const videoLinks = useWatchedLinks(followUpRefs.map((pill) => studioRefs.get(pill.id)), (link, tag) => setStudioRefs((map) => (map.has(link) ? new Map(map).set(link, tag) : map)));
  const pillState = React.useCallback((pill: PromptReference) => attachmentState(pill) ?? videoLinks.state(pill.id), [attachmentState, videoLinks.state]);
  /** what the card takes from a drag: files from the disk, Studio's things */
  const showsDropCaret = React.useCallback(
    (data: DataTransfer) => transferHasStudioRefs(data) || data.types.includes(LOCAL_MEDIA_DRAG) || data.types.includes(SAID_DRAG) || transferHasFiles(data),
    [],
  );

  /* ── the @ menu: this moment in Studio, and the project's files (asked for when the menu opens) ── */
  const [mentionFiles, setMentionFiles] = React.useState<Array<{ path: string; kind: string; size: number }>>([]);
  const [mentionFolders, setMentionFolders] = React.useState<string[]>([]);
  const mentionLoad = React.useRef<Promise<void> | null>(null);
  const loadMentionFiles = React.useCallback(() => {
    /* every file of the project: its media of any kind, its pages, and what else is in its folder (an agent's brief, a
       picture it wrote at the top: people, 2026-12-02, could not find a file their agent had made) */
    return mentionLoad.current ??= app.projectFiles().then((listing) => {
      // The listing keeps broken links visible so the person can reconnect them in Media.
      const available = (path: string) => !listing.links?.[path]?.missing;
      setMentionFiles([
        ...(listing.files ?? []),
        ...(listing.pages ?? []).map((p) => ({ ...p, kind: 'mg' })),
        ...(listing.others ?? []),
      ].filter(file => available(file.path)));
      setMentionFolders([...new Set([...(listing.folders ?? []), ...(listing.otherFolders ?? [])])].filter(available));
    }).catch(() => {}).finally(() => { mentionLoad.current = null; });
  }, []);
  /** Studio's things become this message's pills (what each points at is kept by its pill's id) */
  const takeStudioRefs = React.useCallback((refs: Reference[]): PromptReference[] => {
    const pills = refs.map((ref) => refPill(undefined, ref));
    setStudioRefs((map) => {
      const next = new Map(map);
      refs.forEach((ref, i) => next.set(pills[i]!.id, ref));
      return next;
    });
    /* one pointed at here (⌘L, @) whose picture is what its workbench shows: the pill is there at once, its picture
       follows once taken */
    refs.forEach((ref, i) => {
      if (!ref.image?.viewer) return;
      const id = pills[i]!.id;
      void app.withPicture(ref).then((done) => setStudioRefs((map) => (map.has(id) ? new Map(map).set(id, done) : map)));
    });
    return pills;
  }, []);
  const pickSkill = React.useCallback((skill: PickedSkill, say?: string) => {
    const pill = skillPill(skill);
    requestAnimationFrame(() => {
      composerRef.current?.insertReference(pill);
      /* one of what to say to it, from its page in the Community: after it, for the person to send */
      if (say) composerRef.current?.insertText(` ${say}`);
      composerRef.current?.focus();
    });
  }, [skillPill]);
  /* the tools (Studio's components/chat-home/ConversationTools): the button under what is written and a `/` in
     it open the same card; the agent's own skills and this project's are in it too */
  const toolsTyped = React.useRef<ToolsTyped>(null);
  const toolAsks = React.useMemo<HostAsks>(() => ({ on: (ask) => toolsTyped.current?.on(ask), key: (key) => toolsTyped.current?.key(key) ?? false, own: () => {} }), []);
  const attachHere = React.useRef(attachFiles);
  attachHere.current = attachFiles;
  const toolWords = React.useMemo<ConversationWords>(() => ({
    focus: () => composerRef.current?.focus(),
    write: (text) => { composerRef.current?.insertText(text); composerRef.current?.focus(); },
    take: () => composerRef.current?.takeAsk(),
    attach: (files) => { attachHere.current(files); },
  }), []);
  const toolsOwn = React.useMemo<OwnSkill[]>(() => nameableSkills.flatMap((skill): OwnSkill[] => (!('source' in skill) ? [{ name: skill.name, description: skill.description }]
    : skill.source === 'project' ? [{ name: skill.name, description: skill.description, title: skillWords(skill.name, skill.description).title, ours: true }] : [])), [nameableSkills, skillWords]);
  /* a skill picked in Studio's skills: named in the message; Try now there: in a new conversation */
  const newConversation = React.useRef<() => void>(() => {});
  React.useEffect(() => app.onUseSkill?.((skill) => {
    if (skill.newConversation) newConversation.current();
    pickSkill(skill, skill.say);
  }), [pickSkill]);
  /* a skill added from the examples (AddSkillDialog, at the chat's root), or turned on or off in them: the list read
     again, and the agents' sessions take it up; "make one with the agent" there: its message put in the composer */
  React.useEffect(() => {
    const changed = () => { void reloadSkills(); void app.skills?.changed?.().catch(() => {}); };
    const make = () => { composerRef.current?.setText(t('skills.makePrompt').replace('{folder}', skillListing?.mine ?? '')); composerRef.current?.focus(); };
    window.addEventListener(SKILLS_CHANGED, changed);
    window.addEventListener(MAKE_SKILL, make);
    return () => { window.removeEventListener(SKILLS_CHANGED, changed); window.removeEventListener(MAKE_SKILL, make); };
  }, [reloadSkills, skillListing, t]);
  /* the people, things and places kept for every film, by name */
  const roleMentions = useRoleMentions({ take: takeStudioRefs });
  const librarySearch = useLibraryMentions(skillItems, takeStudioRefs, file => composerFiles.addPaths([file.path]).map(attachmentPill));
  const mentionProviders = React.useMemo<MentionProvider[]>(() => {
    const picked = selection?.refs ?? [];
    const range = selection ? selectionRange(selection) : null;
    const moment = selection ? selectionMoment(selection) : null;
    const pickedDetail = picked.length ? `${refPill(undefined, picked[0]!).label}${picked.length > 1 ? ` +${picked.length - 1}` : ''}` : '';
    return [
      {
        id: 'moment',
        groupLabel: t('mention.groupMoment'),
        items: [{
          id: 'moment:current',
          kind: 'time',
          label: t('mention.currentTime'),
          keywords: ['current time', 'now', 'timestamp'],
          ...(moment ? { detail: moment.label } : { disabled: true, disabledHint: t('mention.currentTimeUnavailable') }),
          select: () => (moment ? takeStudioRefs([moment]) : null),
        },
        /* the range marked on the timeline's ruler, while there is one */
        ...(range ? [{
          id: 'moment:range',
          kind: 'range' as const,
          label: t('mention.currentRange'),
          keywords: ['range', 'in out', 'marked'],
          detail: refPill(undefined, range).label,
          select: () => takeStudioRefs([range]),
        }] : []), {
          id: 'moment:selection',
          kind: 'element',
          label: t('mention.currentSelection'),
          keywords: ['selection', 'selected', 'this'],
          ...(picked.length ? { detail: pickedDetail } : { disabled: true, disabledHint: t('mention.currentSelectionNone') }),
          /* everything selected, each its own pill: the clips picked on the timeline, then the layer picked in one */
          select: () => takeStudioRefs(picked),
        }],
      },
      /* the project's parts (a film's timelines): referenced in the message (only referenced), or all */
      ...(parts ? [{
        id: 'parts',
        groupLabel: parts.words.group,
        items: [
          ...parts.tabs.map((tab) => {
            const pill: PromptReference = { id: fileReferenceId(tab.file), kind: 'file', label: tab.label };
            return {
              id: `part:${tab.id}`, kind: 'file' as const, label: tab.label, keywords: [tab.file],
              ...(tab.state ? { detail: t(tab.state === 'writing' ? 'parts.writing' : 'parts.unseen') } : tab.aim === 'held' ? { detail: t('parts.held') } : tab.id === parts.shown ? { detail: t('parts.shown') } : {}),
              select: () => { setFileRefs((list) => (list.some((p) => p.id === pill.id) ? list : [...list, pill])); return pill; },
            };
          }),
          {
            id: 'part:all', kind: 'file' as const, label: parts.words.all, detail: parts.tabs.map((tab) => tab.label).join(' · '), describes: true,
            keywords: ['all', ...parts.tabs.map((tab) => tab.label)],
            select: () => {
              const pills: PromptReference[] = parts.tabs.map((tab) => ({ id: fileReferenceId(tab.file), kind: 'file', label: tab.label }));
              setFileRefs((list) => [...list, ...pills.filter((pill) => !list.some((p) => p.id === pill.id))]);
              return pills;
            },
          },
        ],
      }] : []),
      {
        id: 'asset',
        groupLabel: t('mention.groupAssets'), emptyLimit: 5,
        items: mentionFiles.map((file) => {
          const name = file.path.split('/').pop() ?? file.path;
          const pill: PromptReference = { id: fileReferenceId(file.path), kind: 'file', label: file.kind === 'mg' ? name.replace(/\.html?$/i, '') : name, detail: formatFileSize(file.size) };
          return {
            id: pill.id, kind: pill.kind, label: pill.label, detail: pill.detail, keywords: [file.path],
            select: () => { setFileRefs((list) => (list.some((p) => p.id === pill.id) ? list : [...list, pill])); return pill; },
          };
        }),
      },
      {
        id: 'folders',
        groupLabel: t('mention.groupFolders'), emptyLimit: 3,
        items: mentionFolders.map((path) => ({
          id: `folder:${path}`, kind: 'file' as const, icon: 'folder' as const,
          label: path.split('/').pop() || path,
          detail: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : undefined,
          keywords: [path],
          select: () => takeStudioRefs([referenceOf({ kind: 'folder', path })]),
        })),
      },
      ...roleMentions.groups,
      ...librarySearch.providers,
    ];
  }, [selection, mentionFiles, mentionFolders, roleMentions.groups, librarySearch.providers, t, takeStudioRefs, parts]);
  const onComposerChange = React.useCallback((state: PromptEditorState) => {
    latestDraft.current = withHeld(state.text, heldNow.current);
    setWritten(state.text);
    setWrittenRefs(state.references);
  }, []);
  /* the tabs say where this conversation is, all the time (lib/part-tabs setPartAim; River, 2026-12-04: mark the
     timeline the agent is on in its tab, not in the chat): the parts it holds, whatever the person looks at
     (they may browse other timelines while it changes one) and whatever the message references (River, 2026-12-08:
     "referenced in the conversation (this one does not switch, it is only referenced)") */
  const aimWho = agentWho(agent);
  const aimMark = aimWho.mark ? JSON.stringify(aimWho.mark) : '';
  /* what its last turn that changed a part changed: held by a conversation with none on record (its turns ran before
     the tabs kept one, or in another window; River saw an old conversation's timeline dashed, 2026-12-04) */
  const lastChanged = partsLastChanged(parts, turns as ReadonlyArray<Turn & TurnFileChanges & { changesUndone?: boolean }>).map((tab) => tab.id).join('\n');
  React.useEffect(() => {
    app.setPartAim?.(!parts ? null : {
      by: { conversation: sessionId, agent: aimWho.agent, ...(aimMark ? { mark: JSON.parse(aimMark) } : {}) },
      ...(lastChanged ? { last: lastChanged.split('\n') } : {}),
    });
  }, [Boolean(parts), sessionId, aimWho.agent, aimMark, lastChanged]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => () => app.setPartAim?.(null), []);
  /* the parts each message sent was for, by its turn: they are what its conversation holds as it begins */
  const partsOfTurn = React.useRef(new Map<string, string[]>());

  /* A reference from Studio or the conversation becomes a pill where the cursor is. */
  const insertReference = React.useCallback((pill: PromptReference, instead?: string) => {
    const conversation = shownSession.current;
    requestAnimationFrame(() => {
      const editor = composerRef.current;
      if (!editor || shownSession.current !== conversation) return;
      if (instead) editor.replaceReference(instead, pill); else editor.insertReference(pill);
      editor.focus();
    });
  }, []);
  const addStudioReference = React.useCallback((ref: Reference, instead?: Reference) => {
    const [pill] = takeStudioRefs([ref]);
    insertReference(pill!, instead && refPill(undefined, instead).id);
  }, [takeStudioRefs, insertReference]);
  React.useEffect(() => app.onRefer(addStudioReference), [addStudioReference]);

  const attachConversationTarget = React.useCallback((target: Exclude<ConversationTarget, { kind: 'link' }>) => {
    if (target.kind === 'reference') { addStudioReference(target.reference); return; }
    const pill = target.kind === 'file'
      ? { id: fileReferenceId(target.path), kind: 'file' as const, label: target.label }
      : { ...target.pill, kind: 'skill' as const };
    const remember = target.kind === 'file' ? setFileRefs : setSkillRefs;
    remember((list) => list.some((item) => item.id === pill.id) ? list : [...list, pill]);
    insertReference(pill);
  }, [addStudioReference, insertReference]);

  /* a reference closed in Studio (the × on what it marks): its pills taken out of the message being written */
  const unreferRef = React.useRef<(ref: Reference) => void>(() => {});
  React.useEffect(() => app.onUnrefer?.((ref) => unreferRef.current(ref)), []);

  /* a question Studio wrote for the person (an example's "Explain how it's made"): in the composer, for them to send */
  React.useEffect(() => app.onAsk?.((request) => {
    const pills = takeStudioRefs(request.refs);
    requestAnimationFrame(() => {
      composerRef.current?.setText(request.text);
      composerRef.current?.insertReferences(pills);
      composerRef.current?.focus();
    });
  }), [takeStudioRefs]);

  /*
   * Studio's notice that the person deleted an AI colour filter (lib/host.ts notifyAgent, lib/color-notice): deletions are
   * collected over a short quiet spell, then the agent is asked to reply in the conversation shown once the project
   * matches, a conversation is shown, nothing is being answered there, the person was active within 15 minutes and the
   * chat is online. The user's own sends refresh the activity time (sendMessage below).
   */
  const lastActivityRef = React.useRef(Date.now());
  const colorNoticesRef = React.useRef<ColorNoticeInput[]>([]);
  const colorNoticeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendMessageNow = React.useRef<((message: ChatMessage) => unknown) | null>(null);
  const latestForNotice = React.useRef({ sessionId, agent, projectId: project.id, projectKey, online });
  latestForNotice.current = { sessionId, agent, projectId: project.id, projectKey, online };
  React.useEffect(() => {
    const stop = app.onAgentNotice?.((request) => {
      colorNoticesRef.current.push({ ...request });
      if (colorNoticeTimer.current !== null) clearTimeout(colorNoticeTimer.current);
      colorNoticeTimer.current = setTimeout(() => {
        colorNoticeTimer.current = null;
        const pending = colorNoticesRef.current.splice(0);
        if (!pending.length) return;
        const latest = latestForNotice.current;
        const matching = pending.filter((notice) => !notice.projectId || notice.projectId === latest.projectId);
        const hasConversation = loadSessions(latest.projectKey).some((session) => session.id === latest.sessionId);
        const hasActiveTurn = chatTurns(latest.projectKey).some((entry) => entry.turn.sessionId === latest.sessionId && isActive(entry.turn))
          || runningLocalTurns(latest.projectKey).some((entry) => entry.sessionId === latest.sessionId && isActive(entry.turn));
        if (!shouldAutoReplyColorNotice({
          projectIdMatches: matching.length > 0 && matching.length === pending.length,
          hasConversation, hasActiveTurn, idleMs: Date.now() - lastActivityRef.current, online: latest.online,
        })) return;
        const built = buildColorNoticeMessage({
          titles: matching.map((notice) => notice.title), summaries: matching.map((notice) => notice.summary ?? ''),
        });
        void sendMessageNow.current?.({
          id: makeLocalAgentTurnId(), sessionId: latest.sessionId, agent: latest.agent,
          instruction: built.instruction, display: colorNoticeDisplay(built.displayText),
          refs: [], skills: [], files: [],
        });
      }, COLOR_NOTICE_MERGE_MS);
    });
    return () => {
      stop?.();
      if (colorNoticeTimer.current !== null) { clearTimeout(colorNoticeTimer.current); colorNoticeTimer.current = null; }
    };
  }, []);

  /* Studio's things pasted into the composer, or dropped on its words: pills there */
  const onTransferReferences = React.useCallback((data: DataTransfer) => {
    const refs = studioRefsFromTransfer(data), taken = refs.length ? refs : videoLinks.pasted(data);
    return taken.length ? takeStudioRefs(taken) : null;
  }, [takeStudioRefs, videoLinks.pasted]);

  /* ⌘L in the composer points at what Studio's ⌘L would (Studio leaves the keys pressed in the chat alone) */
  const onComposerKey = (event: React.KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'l') return;
    if (!selection || !(event.target as Element).closest?.('[data-prompt-editor]')) return;
    event.preventDefault();
    event.stopPropagation();
    composerRef.current?.insertReferences(takeStudioRefs(selectionRefs(selection)));
  };

  /* a pill's hover card, in the composer and in what was sent; clicking one there takes the person to it in Studio */
  const describePill = React.useCallback((pill: { id: string; label: string; target?: Record<string, unknown> }) => {
    const name = skillReferencePackage(pill.id);
    if (name) {
      const skill = nameableSkills.find((s) => s.name === name);
      const words = skillWords(name, skill?.description);
      return { title: words.title, rows: [], text: words.text };
    }
    /* a file brought in: where it is, or why it could not be had */
    const file = attachmentOf(pill);
    if (file) {
      return {
        title: file.name,
        rows: file.path ? [[t('refCard.path'), file.path] as [string, string]] : [],
        ...(file.state === 'failed' && file.error ? { text: [file.error] } : {}),
      };
    }
    if (isAttachmentPill(pill.id) && typeof pill.target?.folderPath === 'string') {
      return { title: pill.label, rows: [[t('refCard.path'), pill.target.folderPath] as [string, string]] };
    }
    return pillCard(pill);
  }, [t, nameableSkills, skillWords, attachmentOf]);
  const revealPill = React.useCallback((pill: { id: string; label: string; target?: Record<string, unknown> }) => {
    /* a skill: its page in the library; anything else: where it is in Studio */
    const name = skillReferencePackage(pill.id);
    if (name) { app.showExamples?.({ kind: 'skill', name }); return; }
    /* a file brought in opens to look at: a picture large, a video played, a text read; a folder, shown where it is */
    const file = attachmentOf(pill);
    if (file) {
      if (file.folder) { if (file.path && file.state === 'ready') void desktopBridge()?.revealPath(file.path); }
      else if (file.previewUrl) setOpenedFile({ name: file.name, kind: file.kind, url: file.previewUrl, ...(file.mediaType ? { mediaType: file.mediaType } : {}) });
      return;
    }
    if (isAttachmentPill(pill.id) && typeof pill.target?.folderPath === 'string') {
      void desktopBridge()?.revealPath(pill.target.folderPath);
      return;
    }
    /* a part's own file (a timeline's film, named with @): that part shown */
    const path = fileReferencePath(pill.id);
    const part = path ? partsNow.current?.tabs.find((tab) => tab.file === path) : null;
    if (part) { app.showPart?.(part.id); return; }
    const ref = refFromPill(pill);
    /* a video of the web named by its link: its page */
    if (ref?.owner === 'library' && ref.link?.startsWith('https:')) window.open(ref.link, '_blank', 'noopener,noreferrer');
    else if (ref) app.showInStudio(ref);
  }, [attachmentOf]);
  const sentPills = React.useMemo(
    () => ({ onReveal: revealPill, revealLabel: t('library.revealReference'), describe: describePill }),
    [revealPill, describePill, t],
  );

  /*
   * Pills and Studio point at each other: a pill hovered here (in the composer, the selection coming along, what was
   * sent, the agent's replies) lights what it stands for in Studio, without going there; what the pointer is over in
   * Studio lights the pills here that point at the same thing.
   */
  const pillHover = React.useMemo(() => {
    let over: Reference | null = null;
    const listeners = new Set<() => void>();
    const hover: PromptPillHover = {
      hover: (pill) => {
        /* a file of the project lights up in Studio's media; one elsewhere on the disk is in no pane there */
        const path = pill && !pill.target ? projectFilePath(fileReferencePath(pill.id)) : null;
        app.highlightInStudio(pill ? refFromPill(pill) ?? (path ? plainReference(path) : null) : null);
      },
      lit: (pill) => {
        if (!over) return false;
        const ref = refFromPill(pill);
        return Boolean(ref && sameStudioThing(over, ref));
      },
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    const set = (ref: Reference | null) => { over = ref; for (const listener of listeners) listener(); };
    return { hover, set };
  }, []);
  React.useEffect(() => app.onStudioHover(pillHover.set), [pillHover]);

  /* the references of the message being written, numbered in Studio as the agent will read them ([] once sent) */
  const draft = React.useMemo(
    () => draftRefs(splitPromptReferenceText(followUp).flatMap((segment) => (segment.kind === 'reference' ? [segment.id] : [])), studioRefs),
    [followUp, studioRefs],
  );
  unreferRef.current = (ref) => {
    for (const segment of splitPromptReferenceText(followUp)) {
      const known = segment.kind === 'reference' ? studioRefs.get(segment.id) : undefined;
      if (segment.kind === 'reference' && known && sameStudioThing(known, ref)) composerRef.current?.removeReference(segment.id);
    }
  };
  const draftKey = draft.map((ref) => refPill(undefined, ref).id).join('|');
  React.useEffect(() => { app.draftRefsInStudio(draft); }, [draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => () => { app.draftRefsInStudio([]); app.highlightInStudio(null); }, []);

  /** Each open turn's way to settle, and a stop requested while its message was still being prepared. */
  const settlers = React.useRef(new Map<string, (patch: Partial<ChatTurn & TurnBalance>, retryHandoff?: string) => void>());
  const fileComparisons = React.useRef(new Map<string, Promise<void>>());
  const stopRequests = React.useRef(new Set<string>());
  function afterStop(id: string) {
    stopRequests.current.delete(id);
    const restart = resumeRequests.current.get(id);
    resumeRequests.current.delete(id);
    if (restart) { renderResume(); restart(); }
  }
  /* Only the latest timed-out message of a conversation can be retried. Keep its original inputs in
     memory, including File objects, never in a saved transcript or an IPC payload. */
  const stalledMessages = React.useRef(new Map<string, { message: ChatMessage; files: DesktopAttachment[] }>());
  /* A local file might have disappeared or changed since the message was composed. Stop can
     cancel this check just as it cancels a pending continuation. */
  async function checkAttachments(stopped: ChatTurn, message: ChatMessage): Promise<boolean> {
    if (resumeRequests.current.has(stopped.id)) return false;
    const checking = () => {};
    resumeRequests.current.set(stopped.id, checking);
    renderResume();
    const valid = await canResumeAttachments(stopped, message, paths => app.chat.describePaths(paths));
    if (resumeRequests.current.get(stopped.id) !== checking) return false;
    resumeRequests.current.delete(stopped.id);
    renderResume();
    if (shownSession.current !== sessionId) return false;
    setFollowUpError(valid ? null : t('project.referenceFailed'));
    return valid;
  }
  const retry = stalledMessages.current.get(sessionId);
  const retryStalledTurn = asset && !active && chatRestored && online && retry?.message.id === asset.id
    && retry.message.agent === agent ? async () => {
      if (!await checkAttachments(asset, retry.message) || stalledMessages.current.get(sessionId) !== retry) return;
      void sendMessage({ ...retry.message, id: makeLocalAgentTurnId() }, retry.files, { retrying: true });
    } : undefined;

  const stopTurn = React.useCallback((id: string) => {
    void app.chat.cancelHandoffDigest?.(project.path, id).catch(() => {});
    if (resumeRequests.current.delete(id)) { renderResume(); return; }
    if (stopRequests.current.has(id)) return;
    stopRequests.current.add(id);
    void cancelLocalAgentTurn(id).catch(() => {});
    const turn = localAgentTurn(id);
    if (turn) primeStoredTranscript(id, turn.items);
    const live = runningLocalTurns().find((entry) => entry.id === id);
    if (live) registerRunningLocalTurn({ ...live, turn: { ...live.turn, ...STOPPED } });
    setTurns((all) => all.map((turn) => turn.id === id ? { ...turn, ...STOPPED } : turn));
  }, [project.path]);
  /* the agent working with nobody having written, in a conversation of this project: a background task of its own came
     back, and it takes it up, as in its own chat. A turn of its own, under a line saying so */
  const openTurnNow = React.useRef(openTurn);
  openTurnNow.current = openTurn;
  React.useEffect(() => onUnpromptedTurn(({ projectId, conversation, agent: by }) => {
    if (projectId !== projectKey) return null;
    const id = makeLocalAgentTurnId();
    const opened = openTurnNow.current(id, '', null, [], { conversation, by, origin: 'background' });
    return {
      turn: opened.turn,
      meta: opened.meta,
      done: (outcome) => {
        settlers.current.get(id)?.(outcome === 'cancelled' ? STOPPED : { status: 'ready' });
        afterStop(id);
      },
    };
  }), [projectKey]);

  /**
   * One turn of the conversation: shown at once, kept, and settled by `settlers` when the agent is done with it. The
   * project's files are read as it opens (`ready`), so what it changed in them is shown under its reply.
   */
  function openTurn(
    id: string, instruction: string, promptDisplay: Turn['promptDisplay'] | null, attachments: Turn['attachments'] = [],
    /* a turn the agent started by itself (a background task of its own came back): in its own conversation, maybe not
       the one shown, by the agent of that session */
    { conversation = sessionId, by = agent, origin, recovery, message, handoff = false }: {
      conversation?: string; by?: LocalAgentId; origin?: 'background'; recovery?: ChatTurn; message?: ChatMessage; handoff?: boolean;
    } = {},
  ): { turn: LocalAgentTurn; meta: LocalAgentTurnMeta; prefs: Record<string, unknown>; ready: Promise<boolean>; retryHandoff?: ChatTurn['retryHandoff']; markSent: () => void } {
    /* a turn running in this conversation stops; another conversation's goes on, both writing the project at once
       (Studio's journal tells whose each write is). Stopping every turn of the project, a message in a new
       conversation stopped the other's turn under it (a real Codex run, 2026-12-04) */
    const previous = origin ? [] : runningLocalTurns(projectKey).filter((entry) => entry.id !== id && entry.sessionId === conversation);
    const stopped = previous.map((entry) => waitForRunningLocalTurn(entry.id));
    for (const entry of previous) {
      if (resumeRequests.current.delete(entry.id)) renderResume();
      stopTurn(entry.id);
    }
    const agent = by;
    const sessionId = conversation;
    stalledMessages.current.delete(sessionId);
    const shown = conversation === shownSession.current;
    const history = loadLocalAgentTurns(projectKey, sessionId);
    const prior = recovery ? history.find((entry) => entry.turn.id === id)?.items : undefined;
    const turnNo = recovery ? Math.max(0, ordered.findIndex((entry) => entry.id === id)) : shown ? ordered.length : history.length;
    const turn = createLocalAgentTurn(id, agent, turnNo, prior);
    const agentStore = useLocalAgents.getState();
    const own = message?.continuedFromTurn && !recovery ? overrides?.agentPrefs
      : conversationAgentOverrides(sessions.find((s) => s.id === sessionId))?.agentPrefs;
    const picked = conversationPrefs(agentStore.prefs, own);
    const options = agentOptions({ ...agentStore, prefs: picked }, agent);
    const prefs = effectivePrefs(picked, agent, agentStore.roster, options);
    const summary = agentModelSummary(options, prefs);
    /* how hard it thinks, as the menu offers it */
    const effortOption = options?.find((o) => o.category === 'thought_level');
    const effort = effortOption && offeredOption(agent, agentStore.roster, effortOption) ? summary.effort : null;
    const modelLabel = [summary.model, effort].filter(Boolean).join(' · ');
    const localAgent = { id: agent, model: modelLabel || null };
    const previousAgent = recovery?.localAgent;
    const agentLabel = (id: string) => id === 'byok' ? t('composer.agentOwnKey')
      : agentStore.roster?.find((item) => item.id === id)?.name ?? id;
    const resumedWith = recovery && !recovery.unsent && previousAgent
      && (previousAgent.id !== agent || previousAgent.model !== localAgent.model)
      ? [previousAgent, localAgent].map(({ id, model }) => [agentLabel(id), model].filter(Boolean).join(' · ')).join(' → ')
      : null;
    if (resumedWith) turn.notice('composer.resumedWith', resumedWith);
    const started: ChatTurn = recovery ? {
      ...recovery, status: 'generating', error: null, cancelReason: null, unsent: undefined, retryHandoff: undefined, modelConnection: undefined, localAgent,
      updatedAt: new Date().toISOString(),
    } : {
      ...makePlaceholder(id, 'video', instruction, { projectId: projectKey, sessionId }),
      ...(promptDisplay ? { promptDisplay } : {}),
      ...(attachments?.length ? { attachments } : {}),
      ...(message?.chatQuotes?.length ? { chatQuotes: message.chatQuotes } : {}),
      localAgent,
      ...(origin ? { origin } : {}),
    } as Turn;
    const offer = message?.offer ?? recovery?.offer;
    if (offer) started.offer = offer;
    if (shown) {
      setChatStart(null);
      setTurns((list) => mergeAssetLists([started], list));
    }
    /* the conversation is named by the words: a reference reads as its name there, not as "[1: name](where)" */
    const title = (instruction || message?.chatQuotes?.[0]?.quotedText || '').replace(/\[\d+: ([^\]]*)\](?:\([^()]*\))?/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 80);
    /* the agent and the model and effort it ran on, kept on the conversation: it goes on with them when opened again.
       A turn the agent started by itself keeps no options: the person chose none there */
    /* one archived, talked in again, is back on the list */
    touchSession(sessionId, (s) => ({
      ...(message?.continuedFromTurn ? { continuedFromTurn: message.continuedFromTurn } : {}),
      title: s.title || title, turns: s.turns + (recovery ? 0 : 1), agent, ...(s.archived ? { archived: false } : {}),
      agentPrefs: conversationPrefsAfterTurn(s, agent, origin ? undefined : keptPrefs(options, prefs)),
    }));
    const meta: LocalAgentTurnMeta = {
      turnId: id, projectId: projectKey, projectTitle: project.name, sessionId, agent, prompt: instruction,
      turnNo, startedAt: Date.now(), turn: started, ...(offer ? { offer } : {}),
      ...(recovery && !recovery.unsent ? { recovery: true, recoveryItems: prior?.length ?? 0 } : {}),
      ...(resumedWith ? { resumedWith } : {}),
      ...(handoff ? { handoff: true } : {}),
    };
    registerRunningLocalTurn({ id, projectId: projectKey, projectTitle: project.name, sessionId, agent, prompt: instruction, startedAt: meta.startedAt, turn: started });
    /* the project's files as the turn found them (read before the agent is sent anything); once the turn settles,
       what it changed in them is kept with it and shown under its reply. The turn settles first: comparing the files
       is not worth keeping the person waiting for */
    let digest = recovery?.retryHandoff?.digest;
    const ready = Promise.all([...stopped, fileComparisons.current.get(id)])
      .then(() => app.chat.snapshot(project.path, id, Boolean(recovery), sessionId)).then(async () => {
        if (message?.continuedFromTurn && !turn.interrupted && !stopRequests.current.has(id)) {
          digest = await app.chat.handoffDigest?.(project.path, id).catch(() => null) ?? undefined;
        }
        return true;
      }, () => false);
    /* kept as it goes, not only once it ends: the app closed (or crashed) on a turn, it is still there, read back as
       interrupted, what it did so far shown and the next message going on from there */
    let keeping: ReturnType<typeof setTimeout> | null = null;
    let unsent = message;
    const keep = () => {
      keeping = null;
      if (!settlers.current.has(id)) return;
      const patch = turn.interrupted ? STOPPED : {};
      const snapshot: ChatTurn = { ...started, ...patch, unsent, updatedAt: new Date().toISOString() };
      saveLocalAgentTurn(meta.projectId, snapshot, restingItems(turn.items));
    };
    const stopKeeping = turn.store.subscribe(() => { keeping ??= setTimeout(keep, KEEP_RUNNING_MS); });
    settlers.current.set(id, (patch, retryHandoff) => {
      settlers.current.delete(id);
      if (keeping) clearTimeout(keeping);
      stopKeeping();
      const done = settleLocalTurn(meta, turn, patch);
      const comparison = ready.then(async (taken) => {
        const found = taken ? await app.chat.changes(project.path, id, {
          agent: meta.agent, session: meta.sessionId, expectedDigest: retryHandoff ? digest : undefined,
        }).catch(() => null) : null;
        const fileChanges = found?.files ?? [];
        if (runningLocalTurns(meta.projectId).some((entry) => entry.id === id)) return;
        assistantReference('finish', project.id, id, [], done.status === 'ready' && fileChanges.length > 0);
        /* A rejected text handoff can be replayed only after the project confirms it changed nothing. */
        if (retryHandoff && digest && found?.projectUnchanged === true && found.cut === false && Array.isArray(found.files) && !found.files.length
          && !(done as TurnFileChanges).fileChanges?.length) {
          const retryable: ChatTurn = { ...done, retryHandoff: { text: retryHandoff, digest } };
          saveLocalAgentTurn(meta.projectId, retryable, turn.items);
        }
        if (!fileChanges.length) return;
        const kept: Turn & TurnFileChanges = { ...done, fileChanges };
        saveLocalAgentTurn(meta.projectId, kept, turn.items);
        /* the files as the turn found them, kept by Studio in the project's history: its footer's Undo. Not kept with
           the turn: the chat asks Studio which turns it keeps as it loads (desktop:chat:load) */
        const undoable = found?.undoable === true;
        setTurns((list) => list.map((item) => (item.id === id ? { ...item, fileChanges, ...(undoable ? { undoable } : {}) } : item)));
      });
      fileComparisons.current.set(id, comparison);
      void comparison.finally(() => { if (fileComparisons.current.get(id) === comparison) fileComparisons.current.delete(id); });
    });
    keep();
    const retryHandoff = shownSessionItem?.continuedFromTurn && history.length === 1 && recovery?.localAgent?.id === agent
      ? recovery.retryHandoff : undefined;
    return { turn, meta, prefs, ready, retryHandoff, markSent: () => {
      unsent = undefined;
      if (keeping) clearTimeout(keeping);
      keep();
    } };
  }

  /**
   * Send a turn to the agent: what it is sent (`prepared`: the text, and the pictures) may take a moment to make. It
   * Settles and saves the result before releasing any send waiting for this request to stop.
   */
  function runTurn(opened: ReturnType<typeof openTurn>, prepared: Promise<{ text: string; images: PromptImage[]; restoreSkills?: () => Promise<string>; sent?: () => void; said?: () => void; renewForSources?: boolean; localSources?: string; sources?: LocalAgentTurnMeta['sources'] }>, message?: ChatMessage, files?: DesktopAttachment[]): Promise<void> {
    const { turn, meta, prefs, ready, markSent, retryHandoff } = opened;
    const { agent, sessionId } = meta;
    const id = meta.turnId;
    let sent = false;
    let handoffText = retryHandoff?.text;
    const finish = (patch: Partial<ChatTurn & TurnBalance>) => {
      const saved = message && !sent && (patch.status === 'cancelled' || patch.status === 'error')
        ? { ...patch, unsent: message }
        : patch;
      const retry = handoffText && patch.status === 'error' && turn.items.every(item => item.kind === 'notice');
      settlers.current.get(id)?.(saved, retry ? handoffText : undefined);
      /* answered while another conversation was shown: unread until it is opened (the sidebar's dot) */
      if (sessionId !== shownSession.current) editSession(sessionId, { unread: true });
    };
    /* the agent's own session of this conversation, gone on with (after a restart too); a new one is kept for next time */
    const resume = loadSessions(projectKey).find((s) => s.id === sessionId)?.agentSessions?.[agent] ?? null;
    const stopped = () => turn.interrupted || stopRequests.current.has(id);
    return Promise.all([prepared, ready]).then(([{ text, images, restoreSkills, sent: left, said, renewForSources, localSources, sources }, taken]) => stopped()
      ? { stopReason: 'cancelled' }
      : runLocalAgentTurn({
          projectId: projectKey,
          conversation: sessionId,
          resume,
          restoreSkills,
          retryHandoff: taken && retryHandoff?.digest ? async () => {
            // The project can change after the disconnect, even while the agent tries to resume.
            const current = await app.chat.handoffDigest?.(project.path, id, true).catch(() => null);
            if (current !== retryHandoff.digest) handoffText = undefined;
            return handoffText;
          } : undefined,
          renewForSources,
          localSources,
          agent,
          cwd: project.path,
          text,
          images,
          turn,
          options: prefs,
          meta: sources?.length ? { ...meta, sources } : meta,
          onOptions: (options) => useLocalAgents.getState().noteOptions(agent, options),
          /* Studio's note in the message reached the agent: Studio counts it told (lib/studio-film keptNote) */
          onStarted: () => { handoffText = undefined; said?.(); },
          onDispatch: () => {
            sent = true;
            if (message?.continuedFromTurn && !images.length) handoffText = text;
            markSent();
            left?.();
          },
          isStopped: stopped,
          onSessionInfo: (info) => {
            /* a session it could not take up again has none of the skills' pages from before */
            const fresh = !info.resumed || info.sessionId !== resume;
            if (info.sessionId && fresh) {
              touchSession(sessionId, (s) => ({
                agentSessions: { ...s.agentSessions, [agent]: info.sessionId },
                ...(agent === 'codex' ? { codexLocalSourcesSession: info.sessionId } : {}),
                skillsGiven: givenAfter(s.skillsGiven, agent, info.sessionId, [], { fresh }),
              }));
            }
          },
        })).then(
      (result) => {
        if ('unsent' in result && result.unsent) sent = false;
        finish(stopped() || result.stopReason === 'cancelled' ? STOPPED : { status: 'ready' });
      },
      (error: unknown) => {
        if (stopped()) { finish(STOPPED); return; }
        /* Resending after a tool ran could repeat a cut or a paid request. Once work is recorded,
           use the existing Continue action in the composer with the saved partial turn. */
        if ((error as LocalAgentFailure | null)?.stall) {
          const untouched = turn.items.every(item => item.kind === 'notice');
          if (untouched && message && files && message.id === id) stalledMessages.current.set(sessionId, { message, files });
          finish({ status: 'cancelled' });
          return;
        }
        /* the ACP adapter wraps the agent's own message as JSON-RPC "Internal error: …": the message is the reason */
        const reason = (error instanceof Error ? error.message : String(error)).replace(/^Internal error:\s*/i, '').trim() || String(error);
        /* the service the app's own agent runs on has no balance left: said as such, with its page, not as an error */
        const balance = readBalance((error as { balance?: unknown } | null)?.balance);
        const modelConnection = (error as Partial<LocalAgentFailure> | null)?.modelConnection;
        turn.patch(balance ? { balance } : { error: reason });
        finish({ status: 'error', error: reason, modelConnection, ...(balance ? { balance } : {}) });
      },
    ).finally(() => { afterStop(id); });
  }

  /* what the person undid in a conversation (its last turns, an earlier turn's changes), told with the next message
     there to the agent whose turns they were, not to another the conversation goes on with (lib/undo-notes) */
  const [notesOfUndo] = React.useState(undoNotes);
  /**
   * Undo the conversation's last turn: what it changed in the files taken back as it found them (Studio keeps that in
   * the project's history; what changed since stays), the turn out of the conversation, and its message back in the
   * composer if there is no new draft. A folder can be rechecked at its original location.
   */
  const undoTurn = async (entry: ProjectVersion): Promise<void> => {
    const done = await app.chat.undo?.(project.path, entry.assetId).catch(() => null);
    if (!done?.ok) {
      if (shownSession.current === sessionId) setFollowUpError(done?.code === 'failed' ? t('undo.failed').replace('{error}', done.error ?? '') : t('undo.gone'));
      return;
    }
    undoLocalAgentTurn(projectKey, entry.assetId);
    setTurns((list) => list.filter((item) => item.id !== entry.assetId));
    touchSession(sessionId, (s) => ({ turns: Math.max(0, s.turns - 1) }));
    notesOfUndo.undone(sessionId, entry.agent ?? agent);
    if (shownSession.current !== sessionId) return;
    const names = (list: string[]): string => list.slice(0, 3).join(', ') + (list.length > 3 ? ` (+${list.length - 3})` : '');
    const kept = done.kept ?? [];
    /* files the turn made that another file names now (another timeline's film, a page, the canvas): left there */
    const used = done.used ?? [];
    /* files another conversation's turn may have written too, while this one ran (Studio's journal could not tell):
       left as they are, and said (none of them is in `used`: Studio leaves them out of what it takes back) */
    const shared = done.shared ?? [];
    /* all of it said, one after another: a file kept said alone hid another that another conversation may have
       written too (bench, 2026-12-07) */
    const told = [
      ...(kept.length ? [t('undo.kept').replace('{names}', names(kept))] : []),
      ...(used.length ? [t('undo.used').replace('{names}', names(used))] : []),
      ...(shared.length ? [t('undo.shared').replace('{names}', names(shared))] : []),
    ];
    const lead = done.missed.length ? t('undo.missed').replace('{names}', names(done.missed)) : told.length ? t('undo.done') : null;
    /* no space after a full-width full stop (Chinese, Japanese) */
    setFollowUpError(lead ? [lead, ...told].reduce((all, line) => `${all}${/[。！？]$/.test(all) ? '' : ' '}${line}`) : null);
    if (!latestDraft.current.trim() && composerRef.current) putInComposer(entry);
  };
  /** Restore only folder references with known paths. No files or images are automatically attached again. */
  const putInComposer = (entry: ProjectVersion) => {
    const display = entry.promptDisplay ?? { text: entry.prompt, references: [] };
    const folders = foldersToRestore(display, entry.attachments);
    const checked = folders.length ? composerFiles.addPaths(folders.map(f => f.path), { error: t('project.referenceFailed') }) : [];
    const replacements = new Map(folders.map((f, i) => [f.id, checked[i]!.id]));
    const studio = new Map<string, Reference>();
    const files: PromptReference[] = [];
    const named: PromptReference[] = [];
    /* kept as the composer had them */
    for (const pill of display.references as PromptReference[]) {
      const ref = refFromPill(pill);
      if (ref) studio.set(pill.id, ref);
      else if (skillReferencePackage(pill.id)) named.push(pill);
      else if (!isAttachmentPill(pill.id)) files.push(pill);
    }
    setStudioRefs(studio);
    setFileRefs(files);
    setSkillRefs(named);
    const text = splitPromptReferenceText(display.text).map(segment => {
      if (segment.kind === 'text') return segment.value;
      if (!isAttachmentPill(segment.id)) return promptReferenceToken(segment.id);
      const id = replacements.get(segment.id);
      return id ? promptReferenceToken(id) : '';
    }).join('');
    const restored = (display.references as PromptReference[]).filter(pill => !isAttachmentPill(pill.id));
    composerRef.current?.setText(text, [...restored, ...checked.map(attachmentPill)]);
    composerRef.current?.focus();
  };
  const undoNow = React.useRef(undoTurn);
  undoNow.current = undoTurn;
  /* the last turn's Undo, for the conversation shown and none running: asked on the composer first */
  const [undoAsk, setUndoAsk] = React.useState<ProjectVersion | null>(null);
  const onUndo = React.useMemo(() => (
    active || runningLocalTurns(projectKey).some(({ id }) => id === asset?.id)
      ? null : (entry: ProjectVersion) => setUndoAsk(entry)
  ), [active, asset, projectKey]);
  React.useEffect(() => { if (active) setUndoAsk(null); }, [active]);

  const sameRun = active && asset?.localAgent?.id === agent && localTurn && !('origin' in asset && asset.origin === 'background') ? localTurn : null;
  // A model or effort picked mid-run applies to a new turn. Pi cannot change a request in flight.
  const liveOptions = sameRun?.state.liveInput;
  const picked = agentPrefs[agent] ?? {};
  const live = sameRun && liveOptions && Object.entries(liveOptions.prefs).every(([id, value]) =>
    !(id in picked) || picked[id] === value) ? sameRun.turn : null;
  const queueOnly = live && liveOptions && !liveOptions.steer;
  // An older Codex session must be replaced to understand local sources. Keep this draft intact
  // until a normal send can open the replacement without stopping the current reply.
  const needsSourceSession = live && agent === 'codex' && renewForLocalSources(shownSessionItem, agent,
    localReferencesText(attachmentsInText(composerFiles.files, followUpRefs)));
  const starting = sameRun && (sameRun.state.preparingInput || liveOptions === undefined);
  // Keep File objects here only until delivery. The shell keeps a serializable draft across page reloads.
  const queuedDrafts = React.useRef(new Map<string, { turn: LocalAgentTurn; conversation: string; draft: ComposerDraft; files: DesktopAttachment[] }>());
  const hasQueue = React.useSyncExternalStore(liveStore.subscribe, () =>
    Boolean(active && localTurn?.turn.queuedDrafts.size));

  async function sendMessage(message: ChatMessage, files: DesktopAttachment[] = message.files,
    { recovery, retrying, input }: { recovery?: ChatTurn; retrying?: boolean; input?: { turn: LocalAgentTurn; behavior: 'steer' | 'followUp'; draft?: ComposerDraft } } = {}): Promise<void> {
    lastActivityRef.current = Date.now();
    const { id, sessionId: conversation, agent: by, instruction, display, refs } = message;
    const session = loadSessions(projectKey).find((s) => s.id === conversation);
    const agentSession = session?.agentSessions?.[by] ?? null;
    /* a fork's agent has no session of it yet: told what was said in it so far, as a session not taken up again is */
    const soFar = (text: string) => (session?.forkedFrom && !agentSession
      ? withConversationSoFar(loadLocalAgentTurns(projectKey, conversation).filter((x) => x.turn.id !== id), text) : text);
    const sources = localReferences(files);
    const localSources = localReferencesText(files);
    const renewForSources = (!recovery || Boolean(recovery.unsent)) && renewForLocalSources(session, by, localSources);
    /* A timed-out adapter may never have received the skill pages marked as sent. */
    const skillTexts = prepareSkillPages(message.skills, retrying ? undefined : session?.skillsGiven, by, renewForSources ? null : agentSession,
      (names) => app.skills?.texts(project.path, by, names).catch(() => []) ?? Promise.resolve([]));
    /* the parts it is for (lib/part-tabs), its conversation's from now on, and the one Studio shows (lib/shown-part):
       told when either is another than at the last message */
    if (!input && message.parts?.length) {
      partsOfTurn.current.set(id, message.parts);
      if (partsOfTurn.current.size > 50) partsOfTurn.current.delete(partsOfTurn.current.keys().next().value!);
    }
    const folderOf = (file: string) => file.replace(/[^/]*$/, '');
    const meantFolders = (message.parts ?? []).map((part) => partsNow.current?.tabs.find((tab) => tab.id === part)?.file).filter((file): file is string => file !== undefined).map(folderOf);
    const shown = partsNote({ shown: session?.studioShown, meant: session?.studioMeant }, meantFolders, app.shownPart?.() ?? '');
    const otherPart = shown.keep.shown !== (session?.studioShown ?? '') || (shown.keep.meant ?? []).join('\n') !== (session?.studioMeant ?? []).join('\n');
    // A queued correction may be consumed before an earlier follow-up, or never reach the model.
    // Commit only the context that went with the delivered message, in delivery order.
    const delivered = (names: string[]) => {
      if (message.parts?.length && input) partsOfTurn.current.set(input.turn.turnId, message.parts);
      if (otherPart || names.length) touchSession(conversation, s => ({
        ...(otherPart ? { studioShown: shown.keep.shown, studioMeant: shown.keep.meant } : {}),
        ...(names.length ? { skillsGiven: givenAfter(s.skillsGiven, by, s.agentSessions?.[by] ?? agentSession, names) } : {}),
      }));
    };
    /* each finished by its workbench as it is sent (an example's folder fetched) */
    const completed = refs.length && app.completeInStudio ? app.completeInStudio(refs).catch(() => refs) : Promise.resolve(refs);
    const chatRefs = chatReferencesText(message.chatQuotes);
    const baseInstruction = chatRefs ? withChatReferences(instruction, '') : instruction;
    const chatPart = chatRefs && !baseInstruction ? chatRefs.replace(/^\n+/, '') : chatRefs;
    const prepared = completed.then((ready) => Promise.all([referencePictures(ready, { project: project.path, turnId: id }), skillTexts, keptNote(project.id, conversation)])
      .then(async ([{ pictures, images }, skills, kept]) => {
        const undone = notesOfUndo.note(conversation, by);
        return {
          renewForSources,
          localSources, sources,
          text: soFar(baseInstruction + chatPart + studioReferencesText(ready, { pictures }) + shown.note + kept.text + undone.text + skills.text),
          restoreSkills: skills.restoreSkills,
          images: [...images, ...await attachedPictures(files, PROMPT_PICTURES_MAX - images.length)],
          /* what an agent is told once counts as told as the message leaves: one stopped or failed before that carries
             it again when it is continued */
          sent: () => {
            undone.told();
            delivered(skills.names);
            assistantReference('send', project.id, input?.turn.turnId ?? id, ready);
          },
          said: kept.said,
        };
      }));
    if (conversation === shownSession.current) thread.scrollToBottom({ smooth: true });
    if (input) {
      // The same message preparation preserves selected sources, images, quotes and skills.
      const { turn, behavior } = input;
      const quotes = message.chatQuotes?.map(q => [`“${q.quotedText}”`, q.comment].filter(Boolean).join(' ')) ?? [];
      const label = [instruction, ...quotes].filter(Boolean).join('\n');
      // Preserve submission order while files and references resolve. The shell owns the queue after dispatch.
      turn.patch({ preparingInput: true });
      const data = await prepared.catch(() => null);
      let outcome = 'failed';
      if (data && !turn.interrupted) {
        if (input.draft) {
          queuedDrafts.current.set(id, { turn, conversation, draft: input.draft, files });
          void waitForRunningLocalTurn(turn.turnId).then(() => giveBackQueued(turn));
        }
        turn.onDelivery.set(id, () => { queuedDrafts.current.delete(id); data.sent(); data.said(); });
        outcome = await steerLocalAgentTurn({
          turnId: turn.turnId, messageId: id, behavior, label, ...(message.offer ? { offer: message.offer } : {}),
          ...(input.draft ? { draft: storeDraft(input.draft, files) } : {}),
          text: withLocalReferences(data.text, localSources), images: data.images, sources,
        });
      }
      turn.patch({ preparingInput: false });
      if (!turn.interrupted && (outcome === 'injected' || outcome === 'queued' || outcome === 'handled')) return;
      const kept = queuedDrafts.current.get(id);
      queuedDrafts.current.delete(id);
      if (outcome === 'promptRequired') {
        turn.onDelivery.delete(id);
        // Only follow a successful reply. Never interrupt a newer run.
        await waitForRunningLocalTurn(turn.turnId);
        const last = loadLocalAgentTurns(projectKey, conversation).at(-1)?.turn;
        if (!turn.interrupted && turn.stopReason === 'end_turn' && last?.id === turn.turnId && last.status === 'ready'
          && !runningLocalTurns(projectKey).some(r => r.sessionId === conversation)) {
          return runTurn(openTurn(id, instruction, display, turnAttachments(files), { conversation, by, message }), prepared, message, files);
        }
      }
      turn.input(id, label, outcome === 'unknown' ? 'unknown' : 'unsent');
      if (kept && outcome !== 'unknown') putBack(conversation, [kept.draft], kept.files);
      const saved = loadLocalAgentTurns(projectKey, conversation).find(x => x.turn.id === turn.turnId);
      if (saved && !isActive(saved.turn)) {
        primeStoredTranscript(turn.turnId, turn.items);
        saveLocalAgentTurn(projectKey, saved.turn, turn.items);
        bump();
      }
      return;
    }
    return runTurn(openTurn(id, instruction, display, turnAttachments(files), { conversation, by, recovery, message }), prepared, message, files);
  }
  sendMessageNow.current = sendMessage;

  function submitFollowUp(): void {
    submitWithQuotes(quoteDrafts);
  }

  /** Messages written before, back in their conversation's composer ahead of anything typed since, whether or not it is the one shown. */
  function putBack(conversation: string, before: ComposerDraft[], attachments: DesktopAttachment[]): void {
    const files = composerFiles.restore(attachments);
    const next = drafts.rows.get(conversation);
    const all = next ? [...before, next] : before;
    const value = all.length === 1 ? all[0]! : {
      text: all.map(d => d.text).filter(Boolean).join('\n'),
      references: all.flatMap(d => d.references), quotes: all.flatMap(d => d.quotes),
      studio: new Map(all.flatMap(d => [...d.studio])), files: all.flatMap(d => d.files), skills: all.flatMap(d => d.skills),
    };
    if (shownSession.current !== conversation || !composerRef.current) {
      drafts.restore(conversation, value, files);
      return;
    }
    const text = loadComposer(value, files);
    composerRef.current.setText(text, value.references);
    composerRef.current.focus();
    setFollowUpError(null);
  }

  /** A reply that was stopped, or failed, takes nothing more: what was queued behind it goes back to the composer, whole. */
  function giveBackQueued(turn: LocalAgentTurn): void {
    /* one with no row yet is still being handed over: sendMessage says what became of it */
    const left = [...queuedDrafts.current].filter(([id, queued]) => queued.turn === turn && turn.inputStateOf(id) !== null);
    for (const [id] of left) queuedDrafts.current.delete(id);
    const unsent = left.filter(([id]) => turn.inputStateOf(id) === 'unsent').map(([, queued]) => queued);
    if (unsent.length) putBack(unsent[0]!.conversation, unsent.map(queued => queued.draft), unsent.flatMap(queued => queued.files));
  }

  async function recallQueued(turn: LocalAgentTurn, id = latestQueuedInput(turn)?.messageId) {
    if (!id || turn.state.preparingInput || pendingDrops.current.size || latestDraft.current.trim() || quoteDrafts.length) return;
    const original = queuedDrafts.current.get(id);
    const saved = original ? null : readDrafts({ last: sessionId, drafts: [{ id: sessionId, data: turn.queuedDrafts.get(id) }] });
    const draft = original?.draft ?? saved?.rows.get(sessionId);
    if (!draft) return;
    turn.patch({ preparingInput: true });
    try {
      // Restore only after the queue confirms removal. The agent may already have taken the message.
      if (!await recallLocalAgentInput(turn, id)) return;
      queuedDrafts.current.delete(id);
      putBack(sessionId, [draft], original?.files ?? saved?.attachments ?? []);
    } finally {
      turn.patch({ preparingInput: false });
    }
  }

  /** False when the message could not enter the send queue and the comment must stay in the composer. */
  function submitWithQuotes(quoteDraftItems: readonly ChatQuoteDraftItem[], queue = false, freeOnly = false): boolean {
    if (starting || live?.state.preparingInput || needsSourceSession) return false;
    const chatQuotes = toChatQuoteItems(quoteDraftItems);
    const draftText = latestDraft.current;
    if (queue && active) {
      if (!draftText.trim() && !chatQuotes.length && localTurn) {
        void recallQueued(localTurn.turn);
        return false;
      }
      // A changed model or a session without a queue must never interrupt the running task.
      if (!live) return false;
    }
    if ((!draftText.trim() && !chatQuotes.length) || !chatRestored || !navigator.onLine) return false;
    if (pendingDrops.current.size) { setFollowUpError(t('composer.filesPending')); return false; }
    const attached = attachmentsInText(composerFiles.files, followUpRefs);
    const blocker = attachmentBlocker(attached, t);
    if (blocker) { setFollowUpError(blocker); return false; }
    const attachedById = new Map(attached.map((f) => [f.id, f]));
    const used: Reference[] = [];
    const instruction = resolvePromptReferences(draftText, (pillId, index) => {
      const ref = studioRefs.get(pillId);
      if (!ref) return null;
      used[index - 1] = ref;
      const link = linkOfRef(ref);
      return `[${index}: ${refPill(pillId, ref).label}]${link ? `(${link})` : ''}`;
    }, (pillId) => {
      const name = skillReferencePackage(pillId);
      if (name) return `skill “${name}”`;
      const file = attachedById.get(pillId);
      return file ? attachmentWords(file) ?? '' : null;
    }).trim();
    if (!instruction && !chatQuotes.length) return false;

    /* the parts it is for: where the conversation is as the tabs say it (one referenced is only referenced); in Chat, the one seen */
    const meant = partsMeant(parts, chatMode);
    const message: ChatMessage = {
      id: makeLocalAgentTurnId(), sessionId, agent, instruction,
      ...(agent === 'openfilm' ? { offer: { submittedAt: Date.now(), ...(freeOnly || freeChatOffered ? { freeOnly: true as const } : {}) } } : {}),
      display: instruction ? buildPromptDisplay(draftText, followUpRefs.map((pill) => {
        const file = attachedById.get(pill.id);
        return file ? sentPill(attachmentPill(file)) : pill;
      })) : null,
      refs: videoLinks.sent(used.filter(Boolean)),
      skills: activatedSkillIds(followUpRefs),
      files: attached.map(({ file: _file, previewUrl: _preview, ...kept }) => kept),
      ...(meant.length ? { parts: meant } : {}),
      ...(chatQuotes.length ? { chatQuotes } : {}),
    };
    setFollowUpError(null);
    if (assetsOverlay) app.setAssetsOpen(false);
    latestDraft.current = '';
    composerRef.current?.clear();
    setWritten('');
    setWrittenRefs([]);
    setHeld([]);
    setQuoteDrafts([]);
    window.getSelection()?.removeAllRanges();
    setStudioRefs(new Map());
    setFileRefs([]);
    setSkillRefs([]);
    const otherDraftFiles = new Set([...drafts.rows].flatMap(([id, draft]) => id === sessionId ? [] : draft.references.map(pill => pill.id)));
    const files = composerFiles.take(attached.map((f) => f.id), otherDraftFiles);
    void sendMessage(message, files, live ? { input: queue || queueOnly
      ? { turn: live, behavior: 'followUp', draft: { ...composing, text: draftText, quotes: [...quoteDraftItems] } }
      : { turn: live, behavior: 'steer' } } : {});
    return true;
  }

  const allRunning = useRunningLocalTurns();
  /* Studio told which turns run, each in its project, with its conversation and agent: the parts Studio's journal says
     a turn writes show its agent's mark (lib/part-tabs) */
  React.useEffect(() => {
    app.setTurnsRunning?.(allRunning.map((r) => {
      const session = (r.projectId === projectKey ? sessions : loadSessions(r.projectId)).find((s) => s.id === r.sessionId);
      const meant = partsOfTurn.current.get(r.id);
      return {
        project: r.projectId, turn: r.id, conversation: r.sessionId, title: session?.title || r.prompt.replace(/\s+/g, ' ').trim().slice(0, 80),
        ...agentWho(r.agent), at: r.startedAt, ...(meant?.length ? { parts: meant } : {}),
      };
    }));
  }, [allRunning, sessions, projectKey, agentWho]);
  const runningHere = React.useMemo(() => allRunning.filter((r) => r.projectId === projectKey), [allRunning, projectKey]);
  const running = React.useMemo(() => new Set(runningHere.map((r) => r.sessionId)), [runningHere]);
  /* a turn that ended may have made or changed one of the person's skills (SYSTEM_PROMPT.md: one they ask for goes in
     their skills folder): the skills a message can name read again, so `/` has it at once */
  const turnsHere = runningHere.length;
  const turnsBefore = React.useRef(turnsHere);
  React.useEffect(() => {
    if (turnsHere < turnsBefore.current) void reloadSkills();
    turnsBefore.current = turnsHere;
  }, [turnsHere, reloadSkills]);
  /* those waiting on the person's answer (a question): the sidebar's light says so */
  const waiting = useWaitingLocalTurns(runningHere);
  const taskPaused = !active && (asset?.status === 'cancelled' || asset?.status === 'error' || agentInterrupted);
  const pausedAgent = asset?.localAgent?.id;
  const nativeRecovery = (agent === 'openfilm' || agent === 'byok') && agent === pausedAgent;
  const continuing = Boolean(taskPaused && !resumeWaiting && pausedAgent && asset && (!('origin' in asset) || asset.origin !== 'background')
    && !followUpFilled);
  const canContinue = continuing && chatRestored && online && Boolean(running.has(sessionId) || asset?.unsent
    || !nativeRecovery || shownSessionItem?.agentSessions?.[agent]);
  const sendLabel = t(stopping ? 'composer.stopTask' : continuing ? 'composer.continueTask'
    : queueOnly ? 'composer.queue' : live ? 'composer.steerTask' : 'project.sendFollowUp');
  const canSend = followUpFilled && chatRestored && online && !starting && !needsSourceSession;
  /* spoken instead of typed: what was said, where one writes (lib/voice) */
  const voice = useSpoken(composerRef, followUp, submitFollowUp, sessionId);
  const speaking = isSpeaking(voice);
  const [videoAsk, setVideoAsk] = React.useState<{ id: string; ready: boolean } | null>(null);
  /* A failed first handoff already has a fresh chat. Retry there instead of creating another. */
  const firstHandoff = shownSessionItem?.continuedFromTurn && ordered.length === 1;
  const rateLimited = /\b(?:429|rate[\s_-]*limit(?:s|ed|ing|[_-]?(?:error|exceeded))?|too many requests)\b/i.test(turnError ?? '');
  const videoLimit = !firstHandoff && !asset?.unsent && !rateLimited
    && /(?:^|:\s*|\b400\s+)(?:the amount of videos you provided exceeds the model['’]s limitation|too many videos|video count limit exceeded)\.?\s*$/i.test(turnError ?? '');
  /* A failure may be visible before its file changes are saved. Never queue a send across a chat switch. */
  React.useEffect(() => {
    if (!videoAsk || videoAsk.ready || running.has(sessionId)) return;
    void Promise.resolve(fileComparisons.current.get(videoAsk.id)).then(() => {
      setVideoAsk(current => current === videoAsk ? { ...videoAsk, ready: true } : current);
    });
  }, [videoAsk, running, sessionId]);
  const continueTask = (confirmed = false) => {
    if (!asset || !canContinue || resumeRequests.current.has(asset.id)) return;
    if (offerPause && Date.now() >= offerPause.end && !confirmed) { setPaidResume(errorNoticeKey); return; }
    if (videoLimit) { setVideoAsk({ id: asset.id, ready: false }); return; }
    const submittedAt = Date.now();
    const restart = () => {
      const comparison = firstHandoff && fileComparisons.current.get(asset.id);
      if (comparison) {
        resumeRequests.current.set(asset.id, restart);
        renderResume();
        void comparison.then(() => {
          if (resumeRequests.current.get(asset.id) !== restart) return;
          resumeRequests.current.delete(asset.id);
          renderResume();
          if (shownSession.current === sessionId && !latestDraft.current.trim()) restart();
        });
        return;
      }
      const history = loadLocalAgentTurns(projectKey, sessionId);
      if (firstHandoff && history.length !== 1) return;
      const saved = history.find(({ turn }) => turn.id === asset.id);
      if (!saved || (saved.turn.status !== 'cancelled' && saved.turn.status !== 'error')) return;
      const prior: ChatTurn = saved.turn;
      // Only a positive response to the standard-rate dialog releases a previous free-only request.
      const offer: ChatTurn['offer'] = confirmed ? { submittedAt, paidResume: true }
        : offerPause ? { submittedAt, freeOnly: true }
        : prior.offer ?? (agent === 'openfilm' ? { submittedAt } : undefined);
      const stopped: ChatTurn = { ...prior, ...(offer ? { offer } : {}) };
      const unsent = stopped.unsent;
      if (unsent) {
        void checkAttachments(stopped, unsent).then(ok => {
          if (ok && !latestDraft.current.trim()) void sendMessage({ ...unsent, agent, offer }, unsent.files, { recovery: stopped });
        });
        return;
      }
      const handoff = agent !== stopped.localAgent?.id;
      const text = handoff ? withInterruptedTask(history.filter(({ turn }) => turn.id !== stopped.id), saved)
        : nativeRecovery ? '' : interruptedPrompt(saved);
      void runTurn(openTurn(stopped.id, stopped.prompt, stopped.promptDisplay ?? null, stopped.attachments,
        { by: agent, recovery: stopped, handoff }), Promise.resolve({ text, images: [] }));
    };
    if (runningLocalTurns(projectKey).some((r) => r.id === asset.id)) {
      resumeRequests.current.set(asset.id, restart);
      renderResume();
    } else restart();
  };

  function loadComposer(draft: ComposerDraft | undefined, files: DesktopAttachment[]) {
    latestDraft.current = draft?.text ?? '';
    const lifted = liftHeld(latestDraft.current, (one) => files.some((file) => file.id === one));
    heldNow.current = lifted.held;
    setWritten(lifted.written);
    setWrittenRefs(draft?.references ?? []);
    setHeld(lifted.held);
    setQuoteDrafts(draft?.quotes ?? []);
    setStudioRefs(draft?.studio ?? new Map());
    setFileRefs(draft?.files ?? []);
    setSkillRefs(draft?.skills ?? []);
    return lifted.written;
  }

  const switchSession = (id: string) => {
    if (id === shownSession.current) return;
    app.switchingConversation();
    pendingDrops.current.clear();
    shownSession.current = id;
    loadComposer(drafts.rows.get(id), composerFiles.files);
    setFollowUpError(null);
    setUndoAsk(null);
    setVideoAsk(null);
    setOpenedFile(null);
    setSessionId(id);
  };
  const continueInNewChat = () => {
    setVideoAsk(null);
    if (!asset || !videoAsk?.ready || videoAsk.id !== asset.id || !videoLimit || !canContinue || shownSession.current !== sessionId) return;
    const existing = loadSessions(projectKey).find(s => s.continuedFromTurn === asset.id);
    if (existing) { switchSession(existing.id); return; }
    const history = loadLocalAgentTurns(projectKey, sessionId).sort((a, b) => Date.parse(a.turn.createdAt) - Date.parse(b.turn.createdAt));
    const saved = history.at(-1);
    if (saved?.turn.id !== asset.id || saved.turn.status !== 'error' || runningLocalTurns(projectKey).some(r => r.sessionId === sessionId)) return;
    const next = newSession().id;
    continueConversationView(project.id, sessionId, next);
    void sendMessage({ id: makeLocalAgentTurnId(), sessionId: next, agent, continuedFromTurn: asset.id, offer: asset.offer,
      instruction: videoHandoff(history, t('composer.videoHandoff')), display: null,
      refs: [], skills: [], files: [], parts: parts?.tabs.filter(tab => tab.aim).map(tab => tab.id) });
    switchSession(next);
  };
  /* what a timeline's tab asks of the chat (lib/part-tabs askChat): name it in the message being written, show the
     conversation of a turn that wrote it, or take that turn's changes back, asked on the composer as its footer's Undo
     is, in its conversation */
  const switchNow = React.useRef(switchSession);
  switchNow.current = switchSession;
  const attachNow = React.useRef(attachConversationTarget);
  attachNow.current = attachConversationTarget;
  const [undoFromTab, setUndoFromTab] = React.useState<string | null>(null);
  React.useEffect(() => app.onPartAsk?.((ask) => {
    if (ask.kind === 'mention') {
      const tab = partsNow.current?.tabs.find((x) => x.id === ask.part);
      if (!tab) return;
      app.setChatOpen(true);
      attachNow.current({ kind: 'file', path: tab.file, label: tab.label });
      return;
    }
    if (!loadSessions(projectKey).some((s) => s.id === ask.conversation)) return;
    app.setChatOpen(true);
    switchNow.current(ask.conversation);
    if (ask.kind === 'undo') setUndoFromTab(ask.turn);
  }), [projectKey]);
  React.useEffect(() => {
    if (!undoFromTab || sessionId !== shownSession.current) return;
    const at = opLog.findIndex((entry) => entry.assetId === undoFromTab);
    if (at < 0) return;
    setUndoFromTab(null);
    const entry = opLog[at]!;
    if (entry.changesUndone || !entry.undoable) { setFollowUpError(t('undo.gone')); return; }
    /* only a conversation's last turn is undone (River, 2026-12-04: only the latest message has an Undo button) */
    if (at !== opLog.length - 1) { setFollowUpError(t('undo.notLast')); return; }
    onUndo?.(entry);
  }, [undoFromTab, opLog, sessionId, onUndo, t]);
  /* A project has one new conversation, on no list until its first message is sent. What was being written in it is
     kept, and New conversation goes back to it. */
  const newConversationId = () => {
    const sent = new Set(loadSessions(projectKey).filter(hasMessages).map((s) => s.id));
    return [...drafts.rows.keys()].filter((id) => !sent.has(id)).at(-1) ?? newSession().id;
  };
  const createSession = () => switchSession(newConversationId());
  const onNewSession = (): boolean => {
    if (shownSession.current !== sessionId || (blank && !running.has(sessionId))) {
      composerRef.current?.focus();
      return false;
    }
    createSession();
    return true;
  };
  newConversation.current = onNewSession;
  const onSelectSession = (id: string) => {
    setChatStart(null);
    if (id === shownSession.current) composerRef.current?.focus();
    else switchSession(id);
  };
  const onRenameSession = (id: string, title: string) => editSession(id, { title });
  const onPinSession = (id: string, pinned: boolean) => editSession(id, { pinned });
  const onUnreadSession = (id: string, unread: boolean) => editSession(id, { unread });
  /* a new conversation with what was said in this one so far (src/conversation-fork.mjs), shown in its place; `title`:
     the sidebar's words for it */
  const onForkSession = (id: string, title?: string) => {
    const fork = forkSession(projectKey, id, title);
    if (!fork) return false;
    switchSession(fork);
    return true;
  };
  /* the conversation shown, archived: a new one in its place */
  const onArchiveSession = (id: string, archived: boolean) => {
    if (archived && running.has(id)) return;
    editSession(id, { archived });
    if (archived && shownSession.current === id) createSession();
  };
  /* the conversation deleted, once the person said so: its files to the system's trash (src/chat-store.mjs
     deleteConversation), it off the list, and the one shown, a new one in its place; one that is working is not. Asked of
     the app before it leaves the list here, so the app reads what the list on disk says of it (its agent's sessions)
     before the list without it is written over it. */
  const onDeleteSession = (id: string): boolean => {
    if (running.has(id)) return false;
    const deleting = app.chat.deleteSession(projectKey, id);
    dropChatTurns(projectKey, id);
    updateSessions(projectKey, (list) => list.filter((s) => s.id !== id));
    drafts.remove(id);
    if (shownSession.current === id) createSession();
    void deleting.then(
      (done) => { if (!done.ok) setFollowUpError(t('projectMenu.deleteKept')); },
      () => setFollowUpError(t('projectMenu.deleteKept')),
    );
    return true;
  };
  const shownSessions = React.useMemo(
    () => (sessions.some((s) => s.id === sessionId) ? sessions : [{ ...newSession(), id: sessionId }, ...sessions]),
    [sessions, sessionId],
  );

  const chatMode = useAppMode().mode === 'chat';
  const titleSlot = React.useSyncExternalStore(app.onConversationTitleSlot, app.conversationTitleSlot);
  /* where this column is (its side, the assets in it or beside it): set from its … menu */
  const placement = React.useSyncExternalStore(app.onPlacement ?? noPlacementChange, () => app.placement?.());
  const workbench = React.useSyncExternalStore(app.onWorkbench, app.workbench);
  const editorHidden = Boolean(workbench?.hidden);
  const toggleEditor = workbench?.projectId === project.id && (workbench.current || editorHidden) && app.setEditorHidden
    ? () => app.setEditorHidden?.(project.id, !editorHidden) : undefined;
  const managerSlot = React.useSyncExternalStore(app.onConversationManagerSlot, app.conversationManagerSlot);
  const showManagedChat = () => {
    app.setChatOpen(true);
    if (assetsOverlay) app.setAssetsOpen(false);
  };
  React.useEffect(() => {
    const live: Record<string, 'running' | 'waiting'> = {};
    for (const id of running) live[id] = waiting.has(id) ? 'waiting' : 'running';
    for (const ask of spendAsks) {
      const owner = ask.sessionId ?? sessionId;
      if (running.has(owner)) live[owner] = 'waiting';
    }
    app.publishConversations({ projectId: project.id, ...navigationSessions(shownSessions, sessionId, live) });
  }, [project.id, shownSessions, sessionId, running, waiting, spendAsks]);
  React.useEffect(() => () => app.publishConversations(null), []);
  const selectFromNavigation = React.useRef<(id: string | null, message?: FirstMessage) => void>(() => {});
  selectFromNavigation.current = (id, message) => {
    if (id === null && message) {
      // A message sent from Home must never replace or submit a restored draft.
      switchSession(newSession().id);
      setFirstMessage({ id: shownSession.current, message });
    } else if (id === null) onNewSession();
    else if (drafts.rows.has(id) || shownSessions.some(session => session.id === id)) onSelectSession(id);
  };
  React.useEffect(() => app.onSelectConversation(project.id, (id, message) => selectFromNavigation.current(id, message)), [project.id]);
  /* a new conversation's first message, begun where its project was not yet (HomeChat, Chat's home: this project's
     folder was made for it): put in the composer once the chat is read and the new conversation shows, what it points
     at as pills after its words, then sent as the person would */
  const [firstMessage, setFirstMessage] = React.useState(start?.message ? { id: start.id, message: start.message } : null);
  const firstPlaced = React.useRef<{ id: string; text: string } | null>(null);
  React.useEffect(() => {
    if (!firstMessage) return;
    if (firstMessage.id !== sessionId || shownSession.current !== sessionId) { setFirstMessage(null); return; }
    if (!chatRestored || !blank) return;
    if (firstPlaced.current?.id !== sessionId && !followUpFilled) {
      const { text, refs = [], paths = [], skills = [] } = firstMessage.message;
      const pills = [...takeStudioRefs(refs), ...composerFiles.addPaths(paths).map(attachmentPill)];
      /* A voice picked with @ on the home page is already in the sentence, at the chosen caret. */
      const placed = [text, ...pills.map((pill) => promptReferenceToken(pill.id)).filter((token) => !text.includes(token))].join(' ');
      firstPlaced.current = { id: sessionId, text: placed };
      composerRef.current?.setText(placed, [...skills.map(skillPill), ...pills]);
      return;
    }
    /* as this render has it: what is put in the composer reaches it a moment later, its files once they are looked at */
    if (!followUpFilled || attachmentsInText(composerFiles.files, followUpRefs).some((file) => file.state === 'pending')) return;
    setFirstMessage(null);
    if (firstPlaced.current?.id === sessionId && latestDraft.current === firstPlaced.current.text && !quoteDrafts.length) {
      submitWithQuotes(quoteDrafts, false, firstMessage.message.freeOnly);
    }
  });
  /* the sidebar renames, pins, archives or deletes one of these conversations (it asked the person before a delete);
     one that is working is not archived or deleted */
  const editFromNavigation = React.useRef<(id: string, edit: HostConversationEdit) => boolean>(() => false);
  editFromNavigation.current = (id, edit) => {
    if ((edit.archived || edit.deleted) && running.has(id)) return false;
    if (edit.deleted) return onDeleteSession(id);
    if (edit.fork) return onForkSession(id, edit.fork);
    if (edit.title !== undefined) onRenameSession(id, edit.title);
    if (edit.unread !== undefined) onUnreadSession(id, edit.unread);
    if (edit.pinned !== undefined) onPinSession(id, edit.pinned);
    if (edit.archived !== undefined) onArchiveSession(id, edit.archived);
    return true;
  };
  React.useEffect(() => app.onEditConversation(project.id, (id, edit) => editFromNavigation.current(id, edit)), [project.id]);

  /* the last turn failed for the account of the person's own agent it ran on: Switch account, and whose it is */
  const failedOn = asset?.localAgent?.id ?? agent;
  const switchFor = turnError && failedOn !== 'byok' && accountTrouble(turnError) && desktopBridge()?.openSettings
    ? { who: accountName(la.roster?.find((a) => a.id === failedOn)?.account) } : null;
  /* DeepSeek Harness's model runs on an API key this computer has none of: said in the chat's words, and a model of
     the person's DeepSeek account offered in its place, picked as the model menu picks it (for this agent from now on) */
  const keyless = turnError && failedOn === 'deepseek' ? routeWithoutKey(turnError) : null;
  const onAccount = keyless ? accountModel(agentOptions(la, 'deepseek')) : null;
  /* any of the account's models counts, picked here or in the menu: the one they are on is named */
  const onAccountPicked = onAccount ? accountModelOf(agentOptions(la, 'deepseek'), agentPrefs.deepseek?.[onAccount.configId]) : null;
  const pickAccountModel = () => {
    if (!onAccount) return;
    la.setPref('deepseek', onAccount.configId, onAccount.value);
    keepOnSession((s) => ({ agentPrefs: { ...s.agentPrefs, deepseek: { ...s.agentPrefs?.deepseek, [onAccount.configId]: onAccount.value } } }));
    composerRef.current?.focus();
  };

  // The whole conversation takes references. A drop on the editor's text is handled
  // by Lexical at the pointer. Elsewhere the references go at the saved caret.
  const onChatDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.target as Node) || !showsDropCaret(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };
  /* where in what is written something was let go; elsewhere, or with nothing written, nowhere in it */
  const placeOf = (event: React.DragEvent<HTMLElement>) =>
    (written.trim() && (event.target as Element).closest?.('[data-prompt-editor]') ? { x: event.clientX, y: event.clientY } : undefined);
  // A library item belongs to a different root. Take it like a local file before
  // the editor can interpret its relative name as a file in this project. One from
  // the Library beside the film says itself what it is known by here.
  const onLocalMediaDrop = (event: React.DragEvent<HTMLElement>) => {
    const { types } = event.dataTransfer;
    if (!(types.includes(LOCAL_MEDIA_DRAG) || types.includes(SAID_DRAG)) || !event.currentTarget.contains(event.target as Node)) return;
    setDropping(false);
    event.preventDefault();
    event.stopPropagation();
    const said = saidOf(event.dataTransfer);
    const pathsOf = localMediaOf(event.dataTransfer);
    if (!said && !pathsOf) { setFollowUpError(t('project.referenceFailed')); return; }
    const drop = Symbol();
    pendingDrops.current.add(drop);
    const point = placeOf(event);
    void (said ? said() : pathsOf!()).then(taken => {
      if (!taken || !composerRef.current || !pendingDrops.current.has(drop)) return;
      if (!taken.length) { setFollowUpError(t('project.referenceFailed')); return; }
      const added = said ? null : composerFiles.addPaths(taken as string[]);
      if (added && !point) hold(added);
      else composerRef.current.insertReferences(added ? added.map(attachmentPill) : takeStudioRefs(taken as Reference[]), point);
    }).catch(() => {
      if (pendingDrops.current.has(drop)) setFollowUpError(t('project.referenceFailed'));
    }).finally(() => {
      if (pendingDrops.current.delete(drop) && !pendingDrops.current.size) {
        setFollowUpError(error => error === t('composer.filesPending') ? null : error);
      }
    });
  };
  const onChatDrop = (event: React.DragEvent<HTMLElement>) => {
    setDropping(false);
    if (!event.currentTarget.contains(event.target as Node)) return;
    const data = event.dataTransfer;
    const fromStudio = transferHasStudioRefs(data);
    if (!fromStudio && !transferHasFiles(data)) return;
    const inserted = fromStudio && event.nativeEvent.defaultPrevented;
    event.preventDefault();
    event.stopPropagation();
    if (inserted) return;
    const point = placeOf(event);
    if (fromStudio) {
      const refs = studioRefsFromTransfer(data);
      if (refs.length) composerRef.current?.insertReferences(takeStudioRefs(refs), point);
      else setFollowUpError(t('project.referenceFailed'));
    } else attachFiles(filesFromTransfer(data), point);
  };

  /* only a tag so far: what is still to be said of it, after it (chat.css) */
  const ask = dropping ? null : askOf(stripPromptReferenceTokens(written), writtenRefs.length, studioRefs.get(writtenRefs.at(-1)?.id ?? ''));
  // Keep the same editor mounted as the first message moves the composer to the foot of the conversation.
  const startingChat = useChatStart(project.id);
  const studioStart = startingChat && blank && !chatMode && !assetsOverlay;
  const modelMenu = (
    <ModelPopover
      placement={studioStart ? 'auto' : 'top'}
      align="end"
      agent={agent}
      prefs={agentPrefs}
      onPick={(id) => keepOnSession(() => ({ agent: id }))}
      onPref={(id, configId, value) => keepOnSession((s) => ({ agentPrefs: { ...s.agentPrefs, [id]: { ...s.agentPrefs?.[id], [configId]: value } } }))}
    />
  );
  /* one line, its buttons at either end of it; with more to say, or something over the words, the words have the whole
     width and the buttons a line of their own under them */
  const composerLine = React.useRef<HTMLDivElement>(null);
  const oneLine = useOneLine(composerLine, written, speaking);
  const tall = studioStart || heldFiles.length > 0 || quoteDrafts.length > 0 || !oneLine || (speaking && Boolean(written.trim()));
  const specialHint = dropping ? t('project.dropReference') : voicePlaceholder(voice, t);
  const recalling = hasQueue && !followUpFilled;
  const placeholder = specialHint || (recalling ? t('composer.recallPlaceholder')
    : queueOnly ? t('composer.queuePlaceholder') : live ? t('composer.workingPlaceholder')
    : t(blank ? 'project.composerPlaceholderBlank' : 'project.composerPlaceholder')).replace('{key}', QUEUE_KEY);
  const compactHint = queueOnly && !recalling ? t('composer.queue')
    : recalling || live ? `${QUEUE_KEY} · ${t(recalling ? 'composer.recall' : 'composer.queue')}`
    : `@ ${t('project.assets')} · / ${t('project.tools')}`;
  const editComposerCard = (
    <div className="flex flex-col gap-1">
      {hasQueue && localTurn && (
        <QueuedInputs turn={localTurn.turn} disabled={followUpFilled || Boolean(localTurn.state.preparingInput)}
          onRecall={id => void recallQueued(localTurn.turn, id)} />
      )}
      <div
        onKeyDownCapture={onComposerKey}
        data-prompt-shell=""
        {...(ask ? { 'data-asks': ask, style: { '--asks': JSON.stringify(t(`project.${ask}`)) } as React.CSSProperties } : {})}
        /* while one speaks, its corners go round the round buttons in them */
        className={`${speaking ? 'rounded-[22px]' : 'rounded-[14px]'} border bg-[var(--chat-composer-bg)] transition-[border-color,border-radius] duration-150 ${
          dropping ? 'border-[var(--accent)]' : 'border-[var(--border)] focus-within:border-[var(--border-strong)]'
        }`}
      >
        {openedFile ? <AttachmentPreview item={openedFile} onClose={() => setOpenedFile(null)} /> : null}
        <ChatSelectionQuote
          key={sessionId}
          viewport={thread.viewport}
          items={quoteDrafts}
          onChange={setQuoteDrafts}
          onSend={(drafts) => {
            const sent = submitWithQuotes(drafts);
            if (!sent && !needsSourceSession) setFollowUpError((said) => said ?? t('chatQuote.sendBlocked'));
            return sent;
          }}
          onFocusComposer={() => composerRef.current?.focus()}
        />
        <HeldAttachments files={heldFiles} onOpen={(file) => revealPill(attachmentPill(file))}
          onRemove={(id) => { setHeld((list) => list.filter((one) => one !== id)); composerRef.current?.focus(); }} />
        {/* while one speaks, the voice's row stands where the line and its buttons are, as high as it, and what is
            written goes over it; with nothing written the line itself is the row, and is there again with the first
            letter typed */}
        <div ref={composerLine} data-composer-line={tall ? 'tall' : 'one'} className="openfilm-composer-line">
          {speaking ? null : (
            <div data-composer-start="">
              <AddMenu placement={studioStart ? 'auto' : 'top'} onFiles={(files, picked) => attachFiles(files, undefined, picked)} {...(app.pickFolder ? { onFolder: attachFolder } : {})} />
            </div>
          )}
          <div data-composer-words="" className={speaking && !tall ? 'pointer-events-none absolute h-px w-px overflow-hidden opacity-0' : undefined}>
            <PromptEditor
              ref={composerRef}
              key={sessionId}
              defaultValue={written}
              references={composerPills}
              onChange={onComposerChange}
              onSubmit={(queue) => submitWithQuotes(quoteDrafts, queue)}
              onReveal={revealPill}
              describe={describePill}
              onTransferReferences={onTransferReferences}
              revealLabel={t('library.revealReference')}
              removeLabel={t('library.removeReference')}
              placeholder={placeholder}
              placeholderContent={specialHint || <ComposerHint text={placeholder} compact={compactHint} />}
              minHeight={studioStart ? 44 : 22}
              maxHeight={158}
              contentClassName="text-[13.5px] leading-[22px] text-[var(--text)]"
              onPasteFiles={(files) => attachFiles(files)}
              pillState={pillState}
              pillOpens={opensPill}
              showsDropCaret={showsDropCaret}
              asks={toolAsks}
              mentions={{ providers: mentionProviders, label: t('mention.menu'), onMention: async () => { librarySearch.load(); await Promise.all([loadMentionFiles(), roleMentions.load()]); } }}
            />
          </div>
          {speaking ? <VoiceRow voice={voice} /> : <div data-composer-end="">
            {sameRun && (live || starting) && followUpFilled && (
              <ComposerAction label={t('composer.stopTask')} shortcut="Esc" onClick={() => stopTurn(sameRun.turn.turnId)}>
                <Square size={11} fill="currentColor" />
              </ComposerAction>
            )}
            <VoiceButton voice={voice}>
              {stopping || continuing || followUpFilled || !voice.available ? (
                <ComposerAction label={sendLabel} shortcut={stopping ? 'Esc' : continuing ? undefined : 'Enter'} look={stopping ? 'stop' : 'send'} data-composer-action=""
                  onClick={stopping ? () => { if (asset) stopTurn(asset.id); } : continuing ? () => continueTask() : submitFollowUp}
                  disabled={!stopping && (continuing ? !canContinue : !canSend)}>
                  {stopping ? <Square size={11} fill="currentColor" /> : continuing ? <Play size={13} fill="currentColor" /> : <ArrowUp size={17} strokeWidth={2.2} />}
                </ComposerAction>
              ) : null}
            </VoiceButton>
          </div>}
        </div>
      </div>
      <div className="openfilm-composer-foot">
        {studioStart && (
          <span data-start-project="" title={project.path} className="flex min-w-0 flex-1 items-center gap-1.5 pl-1.5 text-[12.5px] text-[var(--text-muted)]">
            <FolderOpen size={15} className="shrink-0" aria-hidden /><span className="truncate">{project.name}</span>
          </span>
        )}
        {!studioStart && <>
          {/* the Community is the sidebar's page, where what it has is found and looked after; here a film is made with
              what was added (skills and connectors from Add, at the start of the line) */}
          {/* the Library beside this film: what is picked there is tried on it at once, put in, or taken into what is
              written here; the sidebar's row opens the whole of it, where everything the person keeps is looked after */}
          <Tooltip label={t('project.assets')}>
            <button type="button" aria-label={t('project.assets')} aria-pressed={assetsOpen}
              onClick={() => app.setAssetsOpen(!assetsOpen)} className="openfilm-composer-tool openfilm-library-tool">
              <LibraryIcon />
            </button>
          </Tooltip>
          {given.ConversationTools && <given.ConversationTools typed={toolsTyped} own={toolsOwn} onOwn={pickSkill} control={toolWords} button={(props) => (
            <Tooltip label={t('project.tools')}>
              <button {...props} type="button" aria-label={t('project.tools')} data-composer-tools="" className="openfilm-composer-tool">
                <ToolsIcon />
              </button>
            </Tooltip>
          )} />}
        </>}
        <div data-composer-model="">{modelMenu}</div>
      </div>
    </div>
  );

  /* Esc stops the turn while it runs (the send button's other half): only one pressed in the chat, not held, and not
     just after one in Studio (lib/esc-stop.ts). With the Library open it goes back to the conversation first, and the
     turn goes on */
  const escStops = React.useRef(escStopper());
  React.useEffect(() => {
    const running = active || resumeWaiting ? asset : null;
    if (!running && !assetsOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (assetsOpen && event.key === 'Escape' && !event.defaultPrevented && inChat(event.target)) { event.preventDefault(); app.setAssetsOpen(false); }
      if (escStops.current(event, inChat(event.target)) && running) stopTurn(running.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, asset, assetsOpen, resumeWaiting, stopTurn]);

  return (
    <ChatProjectContext.Provider value={projectKey}>
      <PromptPillHoverContext.Provider value={pillHover.hover}>
        <WaitingContext.Provider value={Boolean(localTurn?.state.question || spendAsk)}>
          <StickToBottomContext.Provider value={thread}>
            {offerPause && canContinue && paidResume === errorNoticeKey ? (
              <ResumeAfterOffer onCancel={() => setPaidResume(null)}
                onConfirm={() => { setPaidResume(null); continueTask(true); }} />
            ) : null}
            <ConfirmDialog open={Boolean(videoAsk && videoAsk.id === asset?.id && videoLimit && canContinue)}
              title={t('composer.videoLimit')} initialFocus="cancel" confirmDisabled={!videoAsk?.ready || running.has(sessionId)}
              cancelLabel={t('projectMenu.cancel')} confirmLabel={t('composer.continueInNewChat')}
              onCancel={() => setVideoAsk(null)} onConfirm={continueInNewChat} />
            {/* with the assets open only the composer shows, at the bottom, floating over Studio's drawer: the drawer
                runs on under it, fading out behind it so the words under the composer stay clear */}
            <aside data-chat-drop="" data-studio-start={studioStart || undefined} onDragOver={onChatDragOver} onDropCapture={onLocalMediaDrop} onDrop={onChatDrop}
              onDragLeave={(event) => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropping(false);
              }}
              className={`relative flex min-h-0 min-w-0 flex-col overflow-hidden ${assetsOverlay ? 'mt-auto shrink-0' : 'flex-1 bg-[var(--bg-panel)]'}`}>
              <div className={`relative min-h-0 min-w-0 ${studioStart ? 'mt-auto' : 'flex-1'} flex-col ${assetsOverlay ? 'hidden' : 'flex'}`}>
                {titleSlot && createPortal(<ConversationTitle key={sessionId} sessionId={sessionId}
                  title={shownSessionItem?.title.trim() || ''}
                  pinned={Boolean(shownSessionItem?.pinned)} running={running.has(sessionId)}
                  unread={Boolean(shownSessionItem?.unread)} archived={Boolean(shownSessionItem?.archived)}
                  onRename={onRenameSession} onDelete={onDeleteSession}
                  onPin={hasHistory ? onPinSession : undefined} onUnread={hasHistory ? onUnreadSession : undefined}
                  onArchive={hasHistory ? onArchiveSession : undefined} onFork={hasHistory ? (id) => onForkSession(id) : undefined}
                  onNew={() => { onNewSession(); }}
                  history={chatMode ? { sessions: shownSessions, running, onSelectSession: id => { showManagedChat(); onSelectSession(id); } } : undefined}
                  editorHidden={editorHidden} onToggleEditor={toggleEditor}
                  placement={placement} onPlace={app.setPlacement ? (next, openAssets) => { app.setPlacement!(next); if (openAssets) app.setAssetsOpen(true); } : undefined} />, titleSlot)}
                {managerSlot && createPortal(<ConversationManager dismissSidebar={managerSlot.dismissSidebar}
                  sessions={shownSessions}
                  currentSessionId={sessionId}
                  running={running}
                  onSelectSession={id => { showManagedChat(); onSelectSession(id); }}
                  onNewSession={() => { showManagedChat(); return onNewSession(); }}
                  onRenameSession={onRenameSession}
                  onPinSession={onPinSession}
                  onArchiveSession={onArchiveSession}
                />, managerSlot.node)}
                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                  {/* the first message well below the session bar, as a chat app opens a conversation; the last well above
                      the composer, room for the way back to it */}
                  <div
                    ref={thread.viewportRef}
                    data-conversation-viewport
                    onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
                    className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [overflow-anchor:none] px-4 ${studioStart ? 'py-5' : '[scrollbar-gutter:stable] ' + (blank ? 'justify-center py-3.5' : 'pt-8 pb-24')}`}
                  >
                    {/* the conversation keeps to a reading column, however wide the chat is made */}
                    {blank ? (
                      <div ref={thread.contentRef} className="mx-auto w-full max-w-[var(--chat-column)]">
                        {studioStart ? <h2 className="text-center text-[28px] font-medium tracking-tight text-[var(--text)]">{t('starter.title')}</h2> : <ProjectStarters />}
                      </div>
                    ) : (
                      <div ref={thread.contentRef} className="mx-auto w-full min-w-0 max-w-[var(--chat-column)] shrink-0">
                        <PromptPillRevealContext.Provider value={sentPills}>
                          <TurnUndoContext.Provider value={onUndo}>
                          <ConversationMenuProvider key={sessionId} project={project} onAttach={attachConversationTarget}>
                            <LiveConversation
                              store={liveStore}
                              turns={opLog}
                              liveAssetId={isActive(asset) ? asset!.id : null}
                              liveActive={active}
                              liveActivity={activity}
                              stall={localTurn?.state.stall ?? null}
                              stallTurnId={asset?.id ?? null}
                              onStallRetry={retryStalledTurn}
                              onStallStop={stopTurn}
                              lastTurnRef={tail.lastTurnRef}
                            />
                          </ConversationMenuProvider>
                          </TurnUndoContext.Provider>
                        </PromptPillRevealContext.Provider>
                      </div>
                    )}
                  </div>
                  <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-[var(--bg-panel)] to-transparent transition-opacity duration-150 ${scrolled && !blank ? 'opacity-100' : 'opacity-0'}`} />
                  {!studioStart && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--bg-panel)] to-transparent" />}
                  {!blank && !thread.atBottom && (
                    <Tooltip label={t('project.jumpToLatest')}>
                      <button
                        type="button"
                        onClick={() => thread.scrollToBottom({ smooth: true })}
                        aria-label={t('project.jumpToLatest')}
                        className="absolute bottom-4 left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-raised)] text-[var(--text-muted)] shadow-[0_2px_10px_rgba(0,0,0,0.18)] transition hover:bg-[var(--bg-field)] hover:text-[var(--text)]"
                      >
                        <ArrowDown size={17} />
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>

              {/* Measure the whole footer so the drawer keeps its controls clear of the return action and composer. */}
              <div ref={composerBlockRef} className={`relative flex shrink-0 flex-col px-4 pb-1.5 [&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[var(--chat-column)] ${studioStart ? 'mb-auto' : ''} ${assetsOverlay ? 'bg-[linear-gradient(to_bottom,transparent_var(--back-row,0px),var(--bg-panel)_var(--back-row,0px))]' : ''}`}>
                {assetsOverlay ? (
                  <div ref={backRowRef} className="flex justify-center pb-2 pt-1">
                    <button type="button" className="pointer-events-auto openfilm-chat-pill" data-back-to-chat=""
                      onClick={() => { app.setAssetsOpen(false); composerRef.current?.focus(); }}>
                      <ChevronLeft size={15} aria-hidden />{t('project.backToChat')}
                    </button>
                  </div>
                ) : null}
                <div className="flex flex-col gap-2" data-composer-cards="">
                  {/* what is said apart from the conversation, each a notice on the composer (NoticeCard): Studio's
                      own trouble, the asks waiting on the person, then this conversation's */}
                  {assetsOverlay ? null : banners}
                  <AppControls sessionId={sessionId} />
                  {spendAsk ? <SpendAskCard key={spendAsk.id} ask={spendAsk} /> : null}
                  {localTurn?.state.question ? (
                    <LocalAgentQuestionCard
                      key={localTurn.state.question.requestId}
                      questions={localTurn.state.question.questions}
                      onDone={(answers) => { if (asset) void answerLocalAgentQuestion(asset.id, answers); }}
                      onClose={() => { if (asset) closeLocalAgentQuestion(asset.id); }}
                      onResume={localTurn.state.question.closed ? () => localTurn.turn.resumeQuestion() : undefined}
                    />
                  ) : null}
                  {undoAsk ? (
                    <Notice tone="warn" role="alertdialog" title={t('undo.title')} onClose={() => setUndoAsk(null)}
                      actions={<>
                        <CardButton weight="quiet" onClick={() => setUndoAsk(null)}>{t('undo.cancel')}</CardButton>
                        <CardButton weight="danger" onClick={() => { const entry = undoAsk; setUndoAsk(null); void undoNow.current(entry); }}>{t('undo.confirm')}</CardButton>
                      </>}>
                      {t('undo.description')}
                    </Notice>
                  ) : null}
                  {turnError && !closed.has(errorNoticeKey) ? offerPause ? (
                    <DeepSeekPause pause={offerPause} onClose={() => close(errorNoticeKey)} />
                  ) : (
                    <Notice tone="error" below onClose={() => close(errorNoticeKey)}
                      actions={<>
                        {/* what to send when it keeps failing */}
                        <CopyDiagnostics />
                        {/* failed for its account: Settings → Agents to switch it */}
                        {switchFor ? <CardButton weight="secondary" onClick={() => desktopBridge()?.openSettings?.('agents')}>{t('composer.switchAccount')}</CardButton> : null}
                        {onAccount && !onAccountPicked ? <CardButton weight="primary" onClick={pickAccountModel}>{t('composer.useAccountModel').replace('{model}', onAccount.name)}</CardButton> : null}
                      </>}>
                      {keyless ? t(onAccount ? 'composer.routeNoKey' : 'composer.routeNoKeyNoAccount')
                        : turnError === 'The model service took too long to respond. Try again or switch models.' ? t('composer.modelTimeout')
                        : turnError === 'Too many requests to the model service just now. Wait a minute, then continue.' ? t('composer.modelRateLimit')
                          : modelConnection || oldConnectionError ? t('composer.modelConnection') : turnError}
                      {modelConnection || oldConnectionError ? <ModelConnectionDetails failure={modelConnection} legacyError={turnError} model={asset?.localAgent?.model} /> : null}
                      {onAccountPicked ? ` ${t('composer.accountModelPicked').replace('{model}', onAccountPicked.name)}` : null}
                      {switchFor?.who ? ` ${t('composer.signedInAs').replace('{account}', switchFor.who)}` : null}
                    </Notice>
                  ) : null}
                  {localTurn?.state.balance && !closed.has(`balance:${sessionId}`) ? <BalanceNotice balance={localTurn.state.balance} onClose={() => close(`balance:${sessionId}`)} /> : null}
                  {drafts.failed ? <Notice tone="warn" onClose={drafts.dismiss}>{t('project.draftSaveFailed')}</Notice> : null}
                  {needsSourceSession && <Notice>{t('composer.localSourcesWait')}</Notice>}
                  {followUpError ? <Notice tone="error" onClose={() => setFollowUpError(null)}>{followUpError}</Notice> : null}
                  {editComposerCard}
                  {studioStart && <ProjectStarters compact assetsOpen={assetsOpen} />}
                </div>
              </div>
            </aside>
          </StickToBottomContext.Provider>
        </WaitingContext.Provider>
      </PromptPillHoverContext.Provider>
    </ChatProjectContext.Provider>
  );
}

/** The conversation subscribes to the transcript on its own, so streamed tokens re-render only it, not the whole page. */
function LiveConversation({ store, ...rest }: { store: LocalTranscriptStore } & Omit<React.ComponentProps<typeof ProjectConversation>, 'liveTranscript'>) {
  const transcript = React.useSyncExternalStore(store.subscribe, store.get, store.get);
  return <ProjectConversation {...rest} liveTranscript={transcript} />;
}

