/**
 * A conversation whose agent session could not be taken up again (the agent lost its record of it, or refused it)
 * goes on in a new session that remembers nothing. So that the agent goes on from where the person is, its first
 * message carries what was said so far: each message and the agent's reply, newest kept when it is long.
 */
import type { SavedTurn } from '@/lib/chat-store';
import { readChatQuotes, type TurnChatQuotes } from './chat-quotes.ts';
import { readFileChanges, type TurnFileChanges } from './file-changes.ts';

/** at most this many characters of what was said before, and of one reply in it */
export const SO_FAR_MAX = 24_000;
export const REPLY_MAX = 2_000;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()} …` : text);

function addition(item: SavedTurn['items'][number]): string | undefined {
  if (item.kind === 'input' && !item.inputState) return item.text?.trim();
  if (item.ask?.status === 'answered' && item.ask.answer) return [item.ask.question, item.ask.answer].join(' ');
}

/** An external agent takes each delivered follow-up as a separate prompt, even on a shared journal. */
export function interruptedPrompt({ turn, items }: SavedTurn): string {
  const last = items.findLastIndex(item => item.kind === 'input' && !item.inputState && !!item.text);
  const originalRequest = last < 0 ? turn.prompt : items[last].text;
  const partialReply = items.slice(last + 1).filter(item => item.kind === 'text').map(item => item.text).join('\n\n').slice(-8_000);
  return JSON.stringify({ originalRequest, partialReply });
}

/** Group by speaker, including only additions the running agent actually received. */
function dialogue({ turn, items }: SavedTurn): string[] {
  const lines: string[] = [];
  let reply: string[] = [];
  const finish = () => {
    if (reply.length) lines.push('You: ' + clip(reply.join('\n\n'), REPLY_MAX));
    reply = [];
  };
  if (turn.prompt?.trim()) lines.push('Person: ' + turn.prompt.trim());
  for (const item of items) {
    if (item.kind === 'text' && item.text?.trim()) reply.push(item.text.trim());
    const value = addition(item);
    if (!value) continue;
    finish();
    lines.push('Person: ' + value);
  }
  finish();
  return lines;
}

/** `text` as sent to a new session of a conversation that has `earlier` turns (oldest first); unchanged without them. */
export function withConversationSoFar(earlier: readonly SavedTurn[], text: string): string {
  const said: string[] = [];
  let size = 0;
  let cut = false;
  for (const entry of [...earlier].reverse()) {
    const one = dialogue(entry).join('\n');
    if (!one) continue;
    if (size + one.length > SO_FAR_MAX) { cut = true; break; }
    said.unshift(one);
    size += one.length;
  }
  if (!said.length) return text;
  return 'What was said earlier in this conversation'
    + `${cut ? ' (the latest of it)' : ''}:\n\n<conversation-so-far>\n${said.join('\n\n')}\n</conversation-so-far>\n\n${text}`;
}

function changedFiles(turn: SavedTurn['turn']) {
  return readFileChanges((turn as TurnFileChanges).fileChanges) ?? [];
}

/** Strip inline media before clipping. Otherwise a long data URL can lose its prefix and leave encoded video. */
export function videoHandoff(history: SavedTurn[], instruction: string): string {
  const withoutMedia = (text: string) => text.replace(/data:(?:video|audio|image)\/[^\s)]+/gi, '…');
  const plain = (text: string) => withoutMedia(text).replace(/\[(\d+: [^\]]*)\]\([^()]*\)/g, '[$1]');
  /* Long replies must not crowd out the task. Reserve half for the person's requests, keeping both ends. */
  const requests = history.map(({ turn, items }) => {
    const quotes = readChatQuotes((turn as TurnChatQuotes).chatQuotes) ?? [];
    return plain([turn.prompt, ...quotes.map(q => `> ${q.quotedText}\n${q.comment}`), ...items.map(addition)].filter(Boolean).join('\n'));
  }).filter((text, i, all) => text && text !== all[i - 1]).join('\n\n');
  const end = SO_FAR_MAX / 4;
  const task = requests.length > end * 2 ? `${requests.slice(0, end)}\n…\n${requests.slice(-end)}` : requests;
  const recent = [...history].reverse();
  /* Only the newest plan applies, even if it cleared all earlier work. Keep each file's latest change. */
  const latest = recent.find(({ items }) => items.some(item => item.kind === 'plan'));
  const plan = latest?.items.findLast(item => item.kind === 'plan')?.plan ?? [];
  const replyOf = ({ items }: SavedTurn) => plain(items.filter(item => item.kind === 'text').map(item => item.text).join('\n')).slice(-REPLY_MAX);
  const last = recent.find(turn => turn.items.some(item => item.kind === 'text' && item.text));
  const progress = last ? replyOf(last) : '';
  /* Charge each nonempty section its separator, allowing for the first one having none. */
  const size = (part: string) => part ? part.length + 2 : 0;
  const room = SO_FAR_MAX + 2 - size(task) - size(instruction);
  const records = Math.max(0, room - (progress ? size(`You: ${progress}`) : 0));
  const todo = plan.filter(step => step.status !== 'completed').map(step => `- [ ] ${plain(step.content)}`)
    .join('\n').slice(0, Math.floor(records / 2));
  const pathBudget = records - size(todo) - 2;
  const seen = new Set<string>();
  let paths = '';
  for (const { turn } of recent) {
    for (const { path, change } of changedFiles(turn)) {
      if (seen.has(path)) continue;
      seen.add(path);
      const line = `${paths ? '\n' : ''}${change} ${withoutMedia(path)}`;
      if (paths.length + line.length <= pathBudget) paths += line;
    }
  }
  const replies: string[] = [];
  let left = room - size(todo) - size(paths);
  for (const turn of recent) {
    if (left <= 7) break;
    const reply = (turn === last ? progress : replyOf(turn)).slice(-(left - 7));
    if (!reply) continue;
    replies.unshift(`You: ${reply}`);
    left -= reply.length + 7;
  }
  return [task, todo, paths, replies.join('\n\n'), instruction].filter(Boolean).join('\n\n');
}

/** The selected agent has a separate session; give it the task and the work it can verify in the same folder. */
export function withInterruptedTask(earlier: readonly SavedTurn[], { turn, items }: SavedTurn): string {
  const recordedSteps = items.filter((item) => item.kind === 'act' && item.act && !item.pending).slice(-24)
    .map((item) => [item.outcome, item.act, item.detail || item.query].filter(Boolean).join(' ').slice(0, 300));
  const progress = {
    originalRequest: turn.prompt,
    additions: items.map(addition).filter(Boolean).join('\n').slice(-8_000),
    partialReply: items.filter((item) => item.kind === 'text').map((item) => item.text).join('\n\n').slice(-8_000),
    recordedSteps,
    changedFiles: changedFiles(turn).slice(0, 40).map(({ path, change }) => ({ path, change })),
  };
  return withConversationSoFar(earlier, [
    'Continue this interrupted task in the current project. Verify the existing work in the project before making changes.',
    'Use the recorded steps as a progress record and avoid repeating completed edits or paid operations.',
    JSON.stringify(progress),
  ].join('\n\n'));
}
