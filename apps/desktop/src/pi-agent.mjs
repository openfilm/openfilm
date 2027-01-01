/**
 * The app's own agent: Pi (`@earendil-works/pi-coding-agent`, MIT) run through its SDK, in a process of its own,
 * speaking ACP on stdin/stdout like the person's Codex and Claude Code adapters do, so the chat takes it the same way
 * (agents.mjs starts it with Electron as Node).
 *
 * What it runs with comes in OPENFILM_PI (JSON; pi-config.mjs): its own folder (`agentDir`: Pi's models and settings,
 * never the person's ~/.pi), the person's models (`models`, each its own service with its key in a variable, its name,
 * the model asked for and its reasoning efforts: pi-config.mjs OwnModel; `model` the id of the one a session starts
 * on; the chat switches between them with the session's `model` option, and a model's efforts with `effort`, for one
 * offering more than one; `auto` sends none), and its whole system prompt (agents.mjs ownAgentPrompt), in place of Pi's:
 * the request's system prompt is that text and nothing else, the same for every person, project and conversation and
 * all through one, so a model's cache of it holds. Pi adds no skills to it, and no SYSTEM.md is read. Its tools are
 * Pi's read, bash (PowerShell on Windows: pi-config.mjs agentTools), edit and write,
 * and `ask`, questions for the person, with options, shown in the chat as Claude Code's and Codex's are (an ACP form);
 * on compatible Astra connections, inspect_video runs a separate, bounded Responses task.
 * A plugin's actions and the browser are `openfilm` commands it runs with bash, never tools.
 *
 * What a conversation is told of OpenFilm besides comes with its messages, as for every agent in the chat: the
 * project's folder, its own AGENTS.md (or CLAUDE.md), the skills given and the connectors signed in, and later what
 * changed (agents.mjs, agent-context.mjs). Pi reads none of it itself: no skills, no context files, no folder in its
 * system prompt. A compaction is said to the app (`compaction_update`), which tells it all again with the next message.
 *
 * A conversation's session is kept with the project it is about (chat-store.mjs: `.openfilm/chat/agent/`), so it goes
 * where the project goes. Each prompt may name, in `_meta.openfilm`, the turn's log: each request to the model (its whole
 * context, as Pi sends it, and the answer) is written there (chat-store.mjs's `<turn>.model.jsonl`), only what is new
 * since the request before.
 *
 * A file there already is written whole only as it was when the agent last read or wrote it (stale-writes.mjs): never
 * over a change the person or another conversation made meanwhile.
 *
 * Pi encodes each picture once, as it enters (attached, read, or a tool's), at most the model's limit (pi-config.mjs
 * PICTURE_LIMIT, Pi's own setting for a model). Pictures then stay unchanged until a request reaches its size/count
 * limit, then a batch of the oldest is left out with room for more (pi-config.mjs fitImages). Pi's custom
 * session entries remember the omissions, including across restoration and compaction. A service refusing a request
 * as too large (HTTP 413, a proxy's page included) is tried again once with half of those pictures, as Pi tries a
 * busy one; that half stays the conversation's limit. A request with no pictures in it is not tried again: its own
 * words are too large, and the turn says so.
 *
 * What Pi does goes to the chat as ACP session updates: its words and thinking as they stream, each tool call (its
 * kind, title and input) and its result, after each answer how full the context is, and a model service tried again.
 * That it is still at work is not said there: the chat's status row, with its clock, says it (AgentActivityRow).
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';
import { DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, createAgentSession, createWriteToolDefinition } from '@earendil-works/pi-coding-agent';
import { agentSessionsDir, openLog } from './chat-store.mjs';
import { WRITE_DESCRIPTION, staleWrites } from './stale-writes.mjs';
import { deepSeekPause, freeDeepSeekTurn } from './deepseek-offer.mjs';
import { modelLine } from './model-line.mjs';
import { summarizeCommandErrors } from './pi-command-errors.mjs';
import { connectionDetails, observeModelTransport } from './model-transport.mjs';
import { videoTool, videoTurn } from './video-read-tool.mjs';
import { canReadVideo, IMAGE_BUDGET, THINKING, TOO_LARGE, WAIT_MINUTES, agentTools, connectionRetry, contextUsed, effortOption, fitImages, isBalanceError, isLineFailure, isModelConnectionError, modelOption, modelsJson, providerOf, rateLimitRetry, retryNotice, stopReason, toolCall, toolContent } from './pi-config.mjs';

/* stdout is the protocol's: anything else Pi or a library prints goes to stderr */
console.log = console.info = console.warn = console.debug = (...args) => process.stderr.write(`${args.map(String).join(' ')}\n`);

/* some services think quietly for minutes before they answer: wait that long for a byte (Node's fetch stops at 5
   minutes), with fetch and its connections from one undici, as Pi's own command line sets them (model-line.mjs) */
const WAIT_MS = WAIT_MINUTES * 60_000;

/* Studio's notes (what the person changed in the project meanwhile) reach the model in the results of this agent's
   steps (openfilm-studio-notes below), not in what its `openfilm` commands print, which a step may cut with tail or
   grep: the commands it runs leave them to here (openfilm's studio/client.mjs keptNote) */
process.env.OPENFILM_HOST_NOTES = '1';

/** Studio's note for this agent about the project around `dir` ({ line, said }), or null: never a failure. */
async function studioNote(/** @type {string} */ dir) {
  try { return await (await import('openfilm/plugin-command')).keptNote(dir, { host: true }); } catch { return null; }
}

/* what the model is told after an answer cut at its output limit (openfilm-cut-answers below) */
const CUTS_IN_A_ROW = 2;
const CUT_ANSWER = 'Continue from the last visible text. Keep the next part short.';
const CUT_EMPTY = 'No action or answer was recorded. Use the evidence already available. Do just the smallest useful part now, saving the result before tackling the rest.';
const CUT_AGAIN = 'Still no action or answer. Change approach. State a single concrete decision briefly and act on it. If the work is already complete, deliver it now.';
const CUT_STEP = '<openfilm_note>Your last answer reached the output limit in the middle of a step, so the step was not run. '
  + 'Do not send it again whole: make it in parts, for a long file its first part with write and the rest added with edit.</openfilm_note>';

/* after this many requests cut off in a row the next goes with half of its pictures, never under this many bytes of them */
const CUT_UPLOADS = 2;
const LIGHT_PICTURES = 2 * 1024 * 1024;

const config = JSON.parse(process.env.OPENFILM_PI ?? '{}');
const VERSION = '1.1.0';
/** @type {import('./pi-config.mjs').OwnModel[]} */
const models = Array.isArray(config.models) ? config.models : [];
const videoModel = models.find(canReadVideo);
const byId = new Map(models.map((m) => [m.id, m]));
const startModel = byId.has(config.model) ? config.model : models[0]?.id;
const line = modelLine({ waitMs: WAIT_MS, own: models.filter((m) => m.keyEnv === 'OPENFILM_ACCOUNT_KEY').map((m) => m.baseUrl) });

mkdirSync(config.agentDir, { recursive: true });
const modelsPath = join(config.agentDir, 'models.json');
writeFileSync(modelsPath, JSON.stringify(modelsJson(models), null, 2));
const modelRuntime = await ModelRuntime.create({ authPath: join(config.agentDir, 'auth.json'), modelsPath });

/* The models' keys, in this process's memory only: they come on a pipe of their own (fd 3, agents.mjs KEYS_FD), not
   the environment, which every command Pi runs (bash) inherits. One still in the environment (Pi started by hand) is
   taken out of it. */
const keys = await new Promise((resolve) => {
  const chunks = [];
  const pipe = createReadStream('', { fd: 3 });
  pipe.on('data', (chunk) => chunks.push(chunk));
  pipe.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve({}); } });
  pipe.on('error', () => resolve({}));
});
for (const m of models) {
  const key = typeof keys[m.keyEnv] === 'string' && keys[m.keyEnv] ? keys[m.keyEnv] : process.env[m.keyEnv];
  delete process.env[m.keyEnv];
  if (!key) continue;
  keys[m.keyEnv] = key;
  await modelRuntime.setRuntimeApiKey(providerOf(m.id), key);
  if (m.levels.some((l) => l !== 'auto')) await modelRuntime.setRuntimeApiKey(THINKING(providerOf(m.id)), key);
}

/** Each open session: Pi's, the turn being logged, and its model (the id) and effort as the chat names them. */
const sessions = new Map();

/** Pi's model for one of the person's and an effort: its service as itself for `auto` (no reasoning setting), else thinking. */
function piModel(/** @type {string} */ id, /** @type {string} */ effort) {
  const own = byId.get(id);
  const model = own && modelRuntime.getModel(effort === 'auto' ? providerOf(id) : THINKING(providerOf(id)), own.model);
  if (!model) throw new Error(`No model ${own?.name ?? id}.`);
  return model;
}

/** Which of the person's models Pi's model is (a conversation taken up again names its provider), and whether thinking. */
function ownOf(/** @type {any} */ piModelNow) {
  const provider = String(piModelNow?.provider ?? '');
  const thinking = models.some((m) => provider === THINKING(providerOf(m.id)));
  const own = models.find((m) => provider === providerOf(m.id) || provider === THINKING(providerOf(m.id)));
  return { id: own?.id ?? null, thinking };
}

/** The session's options: the model, and its effort when it offers more than one. */
const optionsOf = (/** @type {{ model: string, effort: string }} */ entry) =>
  [modelOption(models, entry.model), effortOption(byId.get(entry.model)?.levels ?? ['auto'], entry.effort)].filter(Boolean);

/** Put a session on a model and an effort. */
async function use(/** @type {any} */ entry, /** @type {string} */ model, /** @type {string} */ effort) {
  await entry.session.setModel(piModel(model, effort));
  if (effort !== 'auto') entry.session.setThinkingLevel(effort);
  if (videoModel) entry.session.setActiveToolsByName(agentTools(process.platform, byId.get(model)));
  entry.model = model;
  entry.effort = effort;
}

/** The model log of a turn: each request's context and its answer, only what is new since the last request. */
function modelLog(cwd, turnId) {
  const file = openLog(cwd, turnId, (e) => process.stderr.write(`model log: ${e.message}\n`), '.model');
  let keys = [];
  let system = 'null';
  let tools = 'null';
  return {
    write({ startedAt, messages, imageContext, toolsNow, answer, modelConnection }) {
      const all = messages.map((m) => JSON.stringify(m));
      let prefix = 0;
      while (prefix < keys.length && prefix < all.length && keys[prefix] === all[prefix]) prefix += 1;
      const toolsKey = JSON.stringify(toolsNow);
      const systemKey = JSON.stringify(answer?.systemPrompt ?? null);
      file.write('call', {
        startedAt, ms: Date.now() - startedAt, prefix, messages: messages.slice(prefix),
        ...(imageContext?.removed ? { imageContext } : {}),
        ...(modelConnection ? { modelConnection } : {}),
        ...(toolsKey !== tools ? { tools: toolsNow } : {}), ...(systemKey !== system ? { systemPrompt: answer?.systemPrompt ?? null } : {}),
        answer: answer?.message ?? null,
      });
      keys = all;
      tools = toolsKey;
      system = systemKey;
    },
    end: () => file.end(),
  };
}

async function open(client, cwd, resumeId) {
  const sessionDir = agentSessionsDir(cwd);
  const file = resumeId ? SessionManager.findById(cwd, resumeId, sessionDir) : null;
  if (resumeId && !file) throw new Error('That conversation is not here any more.');
  const sessionManager = file ? SessionManager.open(file, sessionDir) : SessionManager.create(cwd, sessionDir);
  const settingsManager = SettingsManager.inMemory({ httpIdleTimeoutMs: WAIT_MS, retry: { enabled: true, maxRetries: 2 } });
  /* the request about to go: its whole context, for the turn's log */
  let pending = null;
  const transport = { host: null, attempt: null };
  /* after a request refused as one too many: how long to wait and how often to try again (pi-config.mjs), else null */
  let limited = null;
  const retrySettings = settingsManager.getRetrySettings.bind(settingsManager);
  settingsManager.getRetrySettings = () => ({ ...retrySettings(), ...limited });
  /* the session's id, once it has one: the questions `ask` puts are the session's */
  let sessionId = null;
  /* the pictures a request carries at most (pi-config.mjs IMAGE_BUDGET), and those the last one carried (bytes) */
  let imageBudget = IMAGE_BUDGET;
  const omittedImages = new Set();
  const imageContextType = 'openfilm-image-context';
  for (const entry of sessionManager.getBranch()) {
    if (entry.type !== 'custom' || entry.customType !== imageContextType) continue;
    for (const key of Array.isArray(entry.data?.omitted) ? entry.data.omitted : []) if (typeof key === 'string') omittedImages.add(key);
    if (Number.isInteger(entry.data?.budget) && entry.data.budget >= 0) imageBudget = Math.min(imageBudget, entry.data.budget);
  }
  const saveImageContext = (omitted = []) => sessionManager.appendCustomEntry(imageContextType, { omitted, budget: imageBudget });
  /* A 413 already halves the budget; that recovery need not halve it a second time for headroom. */
  let imageHeadroom = 0.5;
  let imagesSent = 0;
  let imagesRemoved = 0;
  let imagesPruned = 0;
  let imagePruneReason = null;
  let toldAboutImages = false;
  /* requests in a row whose connection was lost before any answer to them */
  let cutUploads = 0;
  /* answers in a row cut at the model's output limit (openfilm-cut-answers below) */
  let cuts = 0;
  const send = (update) => {
    void client.sessionUpdate({ sessionId, update }).catch(() => {});
  };
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir: config.agentDir, settingsManager, noExtensions: true, noPromptTemplates: true, noThemes: true,
    /* no skills nor context files of Pi's finding: the conversation is told OpenFilm's skills and the project's own
       instructions as every agent is (agents.mjs), each skill read with `openfilm skill` */
    noSkills: true,
    noContextFiles: true,
    systemPromptOverride: () => config.systemPrompt,
    appendSystemPromptOverride: () => [],
    extensionFactories: [
      /* Check the complete context, including its system/tools, before logging it. Keep history stable between batches. */
      { name: 'openfilm-images', hidden: true, factory: (pi) => {
        pi.on('context_with_system', (event, ctx) => {
          const model = ctx.model;
          const fitted = fitImages(event.messages, imageBudget, {
            omitted: omittedImages, headroom: imageHeadroom,
            maxRequestBytes: Math.min(IMAGE_BUDGET, model?.inputLimits?.maxRequestBytes ?? IMAGE_BUDGET),
            // Claude's API accepts 600 on long-context models, 100 on 200K models. Unknown gateways use the lower guard.
            maxImages: model?.inputLimits?.images?.maxPerRequest ?? (/claude/i.test(model?.id ?? '') && model.contextWindow > 200_000 ? 600 : 100),
          });
          imageHeadroom = 0.5;
          imagesSent = fitted.kept;
          imagesRemoved = fitted.removed;
          imagesPruned = fitted.pruned.length;
          imagePruneReason = fitted.reason;
          if (imagesPruned) saveImageContext(fitted.pruned);
          if (imagesPruned && !toldAboutImages) {
            toldAboutImages = true;
            send({ sessionUpdate: 'notice', severity: 'info', title: 'Older pictures were left out of the model’s context.' });
          }
          return fitted.messages === event.messages ? undefined : { messages: fitted.messages };
        });
      } },
      /* Its tools run with full access, as every agent's do (agents.mjs `full`). Nothing runs for a turn the person has
         stopped, and a whole file is not written over what changed meanwhile (stale-writes.mjs). */
      { name: 'openfilm-tools', hidden: true, factory: (pi) => {
        /* Pi's own write, told the rule before it meets it (Pi's way to change a built-in tool: one of its name) */
        pi.registerTool({ ...createWriteToolDefinition(cwd), description: WRITE_DESCRIPTION });
        const guard = staleWrites();
        pi.on('tool_call', async (event, ctx) => {
          const stopped = () => config.answerOnly || entry.cancelled || !entry.active;
          if (stopped()) return { block: true, reason: 'The person stopped this turn. The action was not run.' };
          if (event.toolName !== 'write' || typeof event.input?.path !== 'string') return undefined;
          const why = await guard.refuse(event.input.path, ctx?.cwd || cwd);
          if (stopped()) return { block: true, reason: 'The person stopped this turn. The action was not run.' };
          return why ? { block: true, reason: why } : undefined;
        });
        pi.on('tool_result', async (event, ctx) => {
          // Shorten a new result once, before Pi saves it. Never rewrite earlier requests.
          if (event.toolName === 'powershell' || event.toolName === 'bash') return summarizeCommandErrors(event.content);
          if (event.isError || !['read', 'edit', 'write'].includes(event.toolName) || typeof event.input?.path !== 'string') return undefined;
          await guard.saw(event.input.path, ctx?.cwd || cwd);
          return undefined;
        });
      } },
      /* What the person changed in the project since the agent last had it (Studio's note: their edits, those that stood
         over a write of its, what Studio wrote by itself), in the result of the step it came after, so the model has it
         before its next step and takes the change as it is. Told only once it is in a result: a step
         that printed it cut (an `openfilm` command's output through tail or grep) once left an agent working against
         the person's edits for fifteen requests. Asking costs a local request a step, and nothing in the context while
         nobody changes anything. */
      { name: 'openfilm-studio-notes', hidden: true, factory: (pi) => {
        /* one result at a time: two calls of one step ending together get the note once, in the first */
        let last = Promise.resolve();
        pi.on('tool_result', (event, ctx) => {
          const next = last.then(async () => {
            const note = await studioNote(ctx?.cwd || cwd);
            if (!note) return undefined;
            await note.said();
            return { content: [...(Array.isArray(event.content) ? event.content : []), { type: 'text', text: `\n\n<studio_note>${note.line}</studio_note>` }] };
          });
          last = next.catch(() => {});
          return next;
        });
      } },
      /* After a full answer's worth of new context, bring the goal back next to the evidence. Use growth, not
         cumulative input (mostly the same history), so an old chat or a slow tool doesn't trigger it. Append
         only at an existing tool boundary. No new round, change to prior messages, or limit on further work. */
      { name: 'openfilm-progress', hidden: true, factory: (pi) => {
        let baseline;
        pi.on('before_agent_start', () => { baseline = undefined; });
        pi.on('turn_end', (event, ctx) => {
          const { message } = event;
          if (message?.role !== 'assistant' || message.stopReason !== 'toolUse' || !event.toolResults.length) return;
          const used = contextUsed(message, ctx.model)?.used;
          if (!used || !ctx.model?.maxTokens) return;
          if (baseline === undefined || used < baseline) baseline = used - (message.usage.output ?? 0);
          const growth = used - baseline;
          if (growth < ctx.model.maxTokens) return;
          baseline = used;
          return { entries: [...event.entries, { type: 'custom_message', customType: 'openfilm-progress', display: false,
            content: `<openfilm_note>Context grew by ${growth} tokens. Focus on the next unmet requirement. Build a complete first version now if possible. If it exists, reuse evidence for unchanged parts. What specific defect or pending decision would another check resolve? When the actual result meets the request, deliver now.</openfilm_note>` }] };
        });
      } },
      /* An answer cut at the output limit, which counts the thinking. All thought and no step, Pi would end the turn there
         as if it were done, with nothing said; and the next request carries none of that thinking, so the model has to be
         told, or it thinks it all through again. So the turn goes on, twice in a row at most. A step cut in the middle Pi
         gives back unrun, and goes on by itself: the model is told to make it smaller. An answer cut below the limit is
         Pi's to mend (no room left: it compacts). */
      { name: 'openfilm-cut-answers', hidden: true, factory: (pi) => {
        pi.on('turn_end', (event, ctx) => {
          const { message } = event;
          if (message?.role !== 'assistant' || message.stopReason !== 'length') { cuts = 0; return undefined; }
          if ((message.usage?.output ?? 0) < (ctx.model?.maxTokens ?? Infinity)) return undefined;
          cuts += 1;
          const step = message.content.some((block) => block.type === 'toolCall');
          if (!step && cuts > CUTS_IN_A_ROW) return undefined;
          // Pi can resume visible text, but an empty answer leaves nothing to continue from.
          const spoke = message.content.some(b => b.type === 'text' && b.text.trim());
          const next = spoke ? CUT_ANSWER : cuts === 1 ? CUT_EMPTY : CUT_AGAIN;
          return { continue: true, entries: [...event.entries, { type: 'custom_message', customType: 'openfilm-cut-answer', display: false,
            content: step ? CUT_STEP : `<openfilm_note>Your last answer reached the output limit and was cut off. ${next}</openfilm_note>` }] };
        });
      } },
      { name: 'openfilm-log', hidden: true, factory: (pi) => {
        pi.on('before_provider_headers', (event) => {
          if (entry.freeDeepSeek) event.headers['x-openfilm-free-offer'] = 'ny27';
        });
        pi.on('context_with_system', (event) => {
          const startedAt = Date.now();
          transport.attempt = { startedAt, wire: null };
          pending = { startedAt, messages: event.messages,
            imageContext: { keptBytes: imagesSent, removed: imagesRemoved, pruned: imagesPruned, reason: imagePruneReason } };
        });
      } },
      /* the system prompt as given, alone (Pi's would add the folder and the date to it, which change): what changes is
         told in the conversation (agents.mjs) */
      { name: 'openfilm-system-prompt', hidden: true, factory: (pi) => {
        pi.on('before_agent_start', () => ({ systemPrompt: config.systemPrompt }));
      } },
      ...(videoModel ? [{ name: 'openfilm-video', hidden: true, factory: (pi) => pi.registerTool(videoTool({
        cwd,
        current: () => {
          const entry = sessions.get(sessionId);
          const model = byId.get(entry?.model);
          return { model, key: model && keys[model.keyEnv], turn: entry?.videoTurn };
        },
      })) }] : []),
      { name: 'openfilm-ask', hidden: true, factory: (pi) => pi.registerTool(askTool(client, () => sessionId)) },
    ],
  });
  await resourceLoader.reload();
  const startEffort = byId.get(startModel)?.effort ?? 'auto';
  const { session } = await createAgentSession({
    cwd, agentDir: config.agentDir, modelRuntime, model: piModel(startModel, startEffort),
    ...(startEffort !== 'auto' ? { thinkingLevel: startEffort } : {}),
    resourceLoader, sessionManager, settingsManager,
    // Pi also uses this list as the allowlist for later model switches.
    ...(config.answerOnly ? { noTools: 'all' } : { tools: agentTools(process.platform, videoModel) }),
  });
  // Use Pi's retry loop so a retry starts after the last completed tool result.
  const retryable = session._isRetryableError.bind(session);
  session._isRetryableError = (message) => {
    if (message.stopReason !== 'error') return false;
    const error = String(message.errorMessage ?? '');
    /* Never retry balance/budget refusals even if a numeric credit count in the JSON body looks like 500/429. */
    if (isBalanceError(error)) return false;
    if (byId.get(entry.model)?.keyEnv === 'OPENFILM_ACCOUNT_KEY' && deepSeekPause(error)) return false;
    if (isModelConnectionError(error)) {
      // A second answer could repeat text that was already streamed to the chat.
      return !message.content.some((block) => block.type === 'text' && block.text);
    }
    if (limited) return retryable(message);
    if (session.retryAttempt > 0) return false;
    return TOO_LARGE.test(error) ? imagesSent > 0 : retryable(message);
  };
  /* what it runs on now, as the chat names it (a conversation taken up again may be on another model and effort) */
  const now = ownOf(session.model);
  const onModel = now.id ?? startModel;
  const levels = byId.get(onModel)?.levels ?? ['auto'];
  const entry = { session, transport, log: null, answer: null, overflow: null, modelConnection: null, retries: 0, model: onModel,
    active: false, cancelled: false, receipts: new Map(), inputIds: new WeakMap(),
    effort: now.thinking && levels.includes(session.thinkingLevel) ? session.thinkingLevel : !now.thinking && levels.includes('auto') ? 'auto' : byId.get(onModel)?.effort ?? 'auto' };
  /* a conversation taken up again on a model no longer set up: on the one a session starts on */
  if (!now.id) await use(entry, onModel, entry.effort);
  else if (videoModel) session.setActiveToolsByName(agentTools(process.platform, byId.get(onModel)));
  sessionId = session.sessionId;
  entry.newTurn = (freeOnly) => {
    // Keep the offer through tool calls and network retries, even across midnight.
    entry.freeDeepSeek = freeDeepSeekTurn(byId.get(entry.model), freeOnly);
    toldAboutImages = false;
    cuts = 0;
    entry.active = true;
    entry.cancelled = false;
    entry.receipts.clear();
  };

  let messageId, spoke;
  session.subscribe((event) => {
    switch (event.type) {
      case 'agent_start':
        // Stop can arrive while Pi is still preparing the first prompt.
        if (entry.cancelled) void session.abort();
        break;
      case 'message_start': {
        if (event.message.role === 'assistant') {
          messageId = randomUUID();
          spoke = false;
        }
        const inputId = entry.inputIds.get(event.message);
        if (inputId) send({ sessionUpdate: 'user_message_chunk', messageId: inputId, content: { type: 'text', text: '' },
          _meta: { openfilm: { inputId } } });
        break;
      }
      case 'message_update': {
        const e = event.assistantMessageEvent;
        if (e.type === 'text_delta' && e.delta) {
          spoke = true;
          send({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: e.delta } });
        } else if (e.type === 'thinking_delta') send({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: e.delta } });
        break;
      }
      case 'message_end': {
        const message = event.message;
        if (message?.role !== 'assistant') break;
        // Pi knows whether this answer led to a tool only once the stream closes.
        const phase = message.stopReason === 'toolUse' ? 'commentary' : message.stopReason === 'stop' ? 'final_answer' : null;
        if (spoke && phase) send({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: '' },
          _meta: { openfilm: { phase } } });
        /* the turn's last answer: Pi drops one too long for the model from the conversation as it tries to recover */
        entry.answer = message;
        limited = message.stopReason === 'error'
          ? rateLimitRetry(message.errorMessage, transport.attempt?.wire?.retryAfterMs) ?? connectionRetry(message.errorMessage) : null;
        entry.modelConnection = message.stopReason === 'error' && isModelConnectionError(message.errorMessage)
          ? connectionDetails(transport, message, entry.retries) : null;
        if (message.stopReason === 'error' && isLineFailure(message.errorMessage)) line.renew();
        /* a heavy request cut off before any answer again and again (whether the whole of it was up cannot be told from
           here: what the system has taken in counts as sent): a line this poor may never carry it whole, so fewer
           pictures go. OpenFilm's own service has them already (sent-pictures.mjs): its requests are light */
        if (entry.modelConnection && entry.modelConnection.phase !== 'streaming' && transport.attempt?.wire?.sending
          && transport.attempt.wire.bytes > LIGHT_PICTURES) cutUploads += 1;
        else if (message.stopReason !== 'error') cutUploads = 0;
        if (cutUploads >= CUT_UPLOADS && imagesSent > LIGHT_PICTURES) {
          cutUploads = 0;
          imageBudget = Math.max(LIGHT_PICTURES, Math.floor(imagesSent / 2));
          imageHeadroom = 1;
          saveImageContext();
        }
        /* refused as too large: the request tried again (see below) carries half of its pictures */
        if (message.stopReason === 'error' && TOO_LARGE.test(String(message.errorMessage ?? '')) && imagesSent > 0) {
          imageBudget = Math.floor(imagesSent / 2);
          imageHeadroom = 1;
          saveImageContext();
        }
        if (pending && entry.log) {
          const toolsNow = (session.agent?.state?.tools ?? []).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
          entry.log.write({ ...pending, toolsNow, answer: { message, systemPrompt: session.systemPrompt }, modelConnection: entry.modelConnection });
        }
        pending = null;
        transport.attempt = null;
        const used = contextUsed(message, session.model);
        if (used) send({ sessionUpdate: 'usage_update', ...used });
        break;
      }
      case 'tool_execution_start':
        send({ sessionUpdate: 'tool_call', toolCallId: event.toolCallId, status: 'in_progress', ...toolCall(event.toolName, event.args) });
        break;
      case 'tool_execution_update': {
        const content = toolContent(event.partialResult);
        const { progress, total } = event.partialResult?.details ?? {};
        const meta = Number.isFinite(progress) ? { _meta: { openfilm: { progress: { progress, ...(Number.isFinite(total) ? { total } : {}) } } } } : {};
        if (content.length || meta._meta) send({ sessionUpdate: 'tool_call_update', toolCallId: event.toolCallId, ...meta,
          ...(content.length ? { content } : {}) });
        break;
      }
      case 'tool_execution_end':
        send({ sessionUpdate: 'tool_call_update', toolCallId: event.toolCallId, status: event.isError ? 'failed' : 'completed',
          content: toolContent(event.result), rawOutput: event.result?.content?.filter?.((b) => b?.type === 'text').map((b) => b.text).join('\n') ?? '' });
        break;
      case 'auto_retry_start': {
        entry.retries = event.attempt;
        /* the service failed or sent nothing in time, and Pi tries again: unsaid, unless the next request changes */
        const notice = retryNotice(isModelConnectionError(event.errorMessage) ? event : { ...event, maxAttempts: 1 });
        if (notice) send(notice);
        break;
      }
      case 'auto_retry_end':
        entry.retries = 0;
        break;
      case 'compaction_end':
        /* Pi could not make room for the conversation: the turn ends on that (its last answer may not say it) */
        if (event.reason === 'overflow' && event.errorMessage) entry.overflow = event.errorMessage;
        /* made room: what the app told it of OpenFilm may be in the summary only, so the app tells it all again with
           the next message (agents.mjs; the protocol's compaction update, which the chat does not show) */
        if (event.result && !event.aborted && !event.errorMessage) {
          send({ sessionUpdate: 'compaction_update', compactionId: `compaction-${Date.now()}`, status: 'completed' });
        }
        break;
      default: break;
    }
  });
  sessions.set(sessionId, entry);
  return { sessionId, configOptions: optionsOf(entry), modes: null };
}

/**
 * `ask`: the agent's questions to the person, each with its options and room for their own words, as an ACP form (the
 * shape agents.mjs formQuestions reads: a field per question, a choice a `oneOf`, beside it a field for the person's own
 * words). Resolves with what they answered, or that they skipped it.
 */
function askTool(client, sessionOf) {
  return {
    name: 'ask',
    label: 'Ask',
    description: 'Ask the person one to three questions, each with two to five short options to choose from; they can also '
      + 'answer in their own words. The turn waits for the answer. Only for a choice you cannot make well yourself.',
    parameters: {
      type: 'object',
      required: ['questions'],
      properties: {
        questions: {
          type: 'array', minItems: 1, maxItems: 3,
          items: {
            type: 'object',
            required: ['question', 'options'],
            properties: {
              question: { type: 'string', description: 'The question, as a full sentence.' },
              header: { type: 'string', description: 'A label of a few words.' },
              options: {
                type: 'array', minItems: 2, maxItems: 5,
                items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, description: { type: 'string' } } },
              },
              multiSelect: { type: 'boolean', description: 'More than one option may be chosen.' },
            },
          },
        },
      },
    },
    async execute(toolCallId, params) {
      const questions = (params?.questions ?? []).slice(0, 3);
      const properties = {};
      questions.forEach((q, i) => {
        const choices = (q.options ?? []).map((o) => ({ const: String(o.label), title: String(o.label), ...(o.description ? { description: String(o.description) } : {}) }));
        properties[`q${i}`] = q.multiSelect
          ? { type: 'array', title: q.header ?? '', description: q.question, items: { anyOf: choices } }
          : { type: 'string', title: q.header ?? '', description: q.question, oneOf: choices };
        properties[`q${i}_own`] = { type: 'string', title: 'In your own words', _meta: { _askUserQuestionCustomAnswer: { questionId: `q${i}` } } };
      });
      const reply = await client.createElicitation({
        sessionId: sessionOf(), toolCallId, mode: 'form', message: questions[0]?.question ?? '',
        requestedSchema: { type: 'object', properties },
      }).catch(() => ({ action: 'cancel' }));
      const said = reply.action === 'accept' ? questions.map((q, i) => {
        const own = reply.content?.[`q${i}_own`];
        const chosen = reply.content?.[`q${i}`];
        const answer = typeof own === 'string' && own.trim() ? own.trim() : Array.isArray(chosen) ? chosen.join(', ') : chosen;
        return `${q.question}\n${answer ? `Answer: ${answer}` : 'Not answered: decide yourself and say what you chose.'}`;
      }) : ['The person skipped the questions: decide yourself and say what you chose.'];
      return { content: [{ type: 'text', text: said.join('\n\n') }], details: {} };
    },
  };
}

/** A prompt's blocks as Pi takes them: its text (files named by their path) and its pictures. */
function promptOf(blocks) {
  const text = [];
  const images = [];
  for (const b of blocks ?? []) {
    if (b?.type === 'text') text.push(b.text);
    else if (b?.type === 'image' && b.data) images.push({ type: 'image', data: b.data, mimeType: b.mimeType ?? 'image/png' });
    else if (b?.type === 'resource_link') text.push(`@${b.uri?.replace(/^file:\/\//, '') ?? b.name}`);
    else if (b?.type === 'resource' && typeof b.resource?.text === 'string') text.push(`<file path="${b.resource.uri}">\n${b.resource.text}\n</file>`);
  }
  return { text: text.join('\n'), images };
}

/**
 * A failure with its own text: the SDK sends a plain Error as "Internal error", its text only in `data`. Pi's own words,
 * when the text is plainer (pi-config.mjs failureText), go as `details`.
 */
function failed(e) {
  if (e instanceof acp.RequestError) return e;
  const text = e instanceof Error ? e.message : String(e);
  const data = typeof e?.details === 'string' && e.details !== text ? { details: e.details } : {};
  if (e?.modelConnection) data.modelConnection = e.modelConnection;
  return new acp.RequestError(-32603, text, Object.keys(data).length ? data : undefined);
}

/** A request whose failure the chat shows as it is said. */
const said = (handler) => async (params) => {
  try { return await handler(params); } catch (e) { throw failed(e); }
};

const TURN_CHECKPOINT = 'openfilm-turn';

/**
 * Pi owns the two queues. Its Agent accepts the user message object itself, so the delivery
 * event can carry the host id without putting it into model text or matching identical prompts.
 * The receipt acknowledges enqueueing only. message_start marks the actual delivery boundary.
 */
function steer(params) {
  const entry = sessions.get(params.sessionId);
  if (!entry) return { outcome: 'failed' };
  const { behavior = 'steer', messageId } = params._meta?.steering ?? {};
  if (messageId && entry.receipts.has(messageId)) return { outcome: entry.receipts.get(messageId) };
  if (!entry.active) return { outcome: 'promptRequired' };
  if (entry.cancelled || (behavior !== 'steer' && behavior !== 'followUp')) return { outcome: 'failed' };
  const { text, images } = promptOf(params.prompt);
  if (!text.trim() && !images.length) return { outcome: 'failed' };
  const message = { role: 'user', content: [{ type: 'text', text }, ...images], timestamp: Date.now() };
  const outcome = behavior === 'followUp' ? 'queued' : 'injected';
  if (typeof messageId === 'string' && messageId) {
    entry.inputIds.set(message, messageId);
    entry.receipts.set(messageId, outcome);
  }
  // A queued follow-up may add a free-only requirement to a running turn, never remove one.
  entry.freeDeepSeek ||= freeDeepSeekTurn(byId.get(entry.model), params._meta?.openfilm?.freeOnly);
  entry.session.agent[behavior](message);
  return { outcome };
}

/** Remove a pending follow-up by id. Pi drains messages before message_start, so a
 * delivery receipt alone cannot tell us whether a message can still be withdrawn. */
function recall({ sessionId, messageId }) {
  const entry = sessions.get(sessionId);
  if (!entry?.active || entry.cancelled || entry.receipts.get(messageId) !== 'queued') return { ok: false };
  const { agent } = entry.session;
  const { steeringMode, followUpMode } = agent;
  const idOf = message => entry.inputIds.get(message);
  // Pi's public peek returns only the next batch, giving steering priority. Temporarily
  // set aside that queue and restore the same objects and modes before yielding to Pi.
  let steering = [];
  try {
    agent.steeringMode = agent.followUpMode = 'all';
    const next = agent.peekQueuedMessages();
    if (next.some(message => entry.receipts.get(idOf(message)) === 'injected')) {
      steering = next;
      agent.clearSteeringQueue();
    }
    const queue = steering.length ? agent.peekQueuedMessages() : next;
    const target = queue.find(message => idOf(message) === messageId);
    if (!target) return { ok: false };
    agent.clearFollowUpQueue();
    for (const message of queue) if (message !== target) agent.followUp(message);
    entry.inputIds.delete(target);
    entry.receipts.set(messageId, 'failed');
    return { ok: true };
  } finally {
    for (const message of steering) agent.steer(message);
    agent.steeringMode = steeringMode;
    agent.followUpMode = followUpMode;
  }
}

/** Resume from the last durable user/tool boundary in Pi's own transcript. */
async function resumeTurn(session, id) {
  const branch = session.sessionManager.getBranch();
  const index = branch.findLastIndex((entry) => entry.type === 'custom' && entry.customType === TURN_CHECKPOINT);
  if (index < 0 || branch[index]?.data?.id !== id
    || !branch.slice(index + 1).some((entry) => entry.type === 'message' && entry.message.role === 'user')) {
    throw new Error('The original task has no saved checkpoint to resume.');
  }
  let last = session.agent.state.messages.at(-1);
  if (!last || (last.role === 'assistant' && last.stopReason !== 'error' && last.stopReason !== 'aborted')) {
    throw new Error('The original task has already finished.');
  }
  // Persist the omissions so Pi can't reintroduce an earlier failed attempt when
  // it rebuilds the context for the next retry.
  while (last?.role === 'assistant' && (last.stopReason === 'error' || last.stopReason === 'aborted')) {
    session._omitRecoveryAttempt(last);
    last = session.agent.state.messages.at(-1);
  }
  // A resume skips before_agent_start. Use the same prompt here so Pi does not
  // append the working directory and invalidate the cached conversation.
  session._runSystemPromptOptions = { ...session._baseSystemPromptOptions, forceSystemPrompt: config.systemPrompt };
  // Keep Pi's retry, compaction and cancellation without adding a user message.
  await session._runAgentPrompt([]);
}

const connection = new acp.AgentSideConnection((client) => ({
  async initialize() {
    return {
      protocolVersion: acp.PROTOCOL_VERSION,
      _meta: { steering: { supported: true, followUp: true } },
      /* no MCP servers: a connector is a command (`openfilm <connector> <tool>`), as for every agent */
      agentCapabilities: { loadSession: false, promptCapabilities: { image: true, embeddedContext: true }, mcpCapabilities: { http: false, sse: false }, sessionCapabilities: { resume: {} } },
      agentInfo: { name: 'pi', title: 'Pi', version: VERSION },
      authMethods: [],
    };
  },
  async authenticate() { return {}; },
  async extMethod(method, params) {
    if (method === '_session/steering') return steer(params);
    if (method === '_session/recall') return recall(params);
    throw new acp.RequestError(-32601, 'Method not found');
  },
  newSession: said((params) => open(client, params.cwd, null)),
  resumeSession: said((params) => open(client, params.cwd, params.sessionId)),
  prompt: said(async (params) => {
    const entry = sessions.get(params.sessionId);
    if (!entry) throw new Error('This conversation has ended.');
    if (entry.active) throw new Error('This conversation is still running.');
    const { session } = entry;
    const meta = params._meta?.openfilm ?? {};
    entry.log = typeof meta.turnId === 'string' && typeof meta.cwd === 'string' ? modelLog(meta.cwd, meta.turnId) : null;
    entry.answer = null;
    entry.overflow = null;
    entry.modelConnection = null;
    entry.retries = 0;
    entry.newTurn(meta.freeOnly);
    if (videoModel) entry.videoTurn = videoTurn(params.prompt);
    try {
      await observeModelTransport(session.model.baseUrl, entry.transport, async () => {
        if (meta.recover === true && typeof meta.turnId === 'string') await resumeTurn(session, meta.turnId);
        else {
          if (typeof meta.turnId === 'string') session.sessionManager.appendCustomEntry(TURN_CHECKPOINT, { id: meta.turnId });
          const { text, images } = promptOf(params.prompt);
          await session.prompt(text, images.length ? { images } : undefined);
        }
      });
      const last = entry.answer ?? [...session.messages].reverse().find((m) => m.role === 'assistant');
      /* stopped while it waited to try again: the person's stop, not the failure before it */
      if (entry.cancelled && last?.stopReason === 'error') return { stopReason: 'cancelled' };
      return { stopReason: stopReason(entry.overflow && last?.stopReason !== 'aborted' ? { stopReason: 'error', errorMessage: entry.overflow } : last, entry.overflow ? null : entry.modelConnection) };
    } finally {
      entry.videoTurn = null;
      entry.active = false;
      if (session.agent.hasQueuedMessages()) session.clearQueue();
      entry.log?.end();
      entry.log = null;
    }
  }),
  setSessionConfigOption: said(async (params) => {
    const entry = sessions.get(params.sessionId);
    if (!entry) throw new Error('This conversation has ended.');
    if (params.configId === 'model') {
      const model = String(params.value);
      const own = byId.get(model);
      if (!own) throw new Error(`No model ${model}.`);
      /* the effort it was on, when this model takes it; else the one this model starts on */
      await use(entry, model, own.levels.includes(entry.effort) ? entry.effort : own.effort);
    } else if (params.configId === 'effort') {
      const effort = String(params.value);
      if (!(byId.get(entry.model)?.levels ?? []).includes(effort)) throw new Error(`${byId.get(entry.model)?.name ?? entry.model} does not take the effort ${effort}.`);
      await use(entry, entry.model, effort);
    } else throw new Error(`No option ${params.configId}.`);
    return { configOptions: optionsOf(entry) };
  }),
  async cancel(params) {
    const entry = sessions.get(params.sessionId);
    if (!entry?.active) return;
    entry.cancelled = true;
    entry.session.clearQueue();
    await entry.session.abort();
  },
  async closeSession(params) {
    const entry = sessions.get(params.sessionId);
    entry?.session.dispose();
    sessions.delete(params.sessionId);
  },
}), acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));

await connection.closed;
for (const { session } of sessions.values()) session.dispose();
process.exit(0);
