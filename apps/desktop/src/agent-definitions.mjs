// @ts-check
/** Desktop metadata only; discovery, launch and sign-in behavior stay in their existing modules. */
/** @satisfies {Record<string, { name: string, install: `https://${string}` | null, platforms?: readonly string[] }>} */
const definitions = {
  codex: { name: 'Codex', install: 'https://chatgpt.com/download/' },
  claude: { name: 'Claude Code', install: 'https://claude.com/download' },
  openfilm: { name: 'OpenFilm', install: null },
  copilot: { name: 'GitHub Copilot', install: 'https://github.com/features/copilot/cli' },
  cursor: { name: 'Cursor', install: 'https://cursor.com/cli' },
  opencode: { name: 'OpenCode', install: 'https://opencode.ai/download' },
  codebuddy: { name: 'CodeBuddy', install: 'https://www.codebuddy.cn/docs/cli/installation' },
  qwen: { name: 'Qwen Code', install: 'https://github.com/QwenLM/qwen-code' },
  kimi: { name: 'Kimi', install: 'https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html' },
  minimax: { name: 'MiniMax Code', install: 'https://www.npmjs.com/package/@minimax-ai/code' },
  deepseek: { name: 'DeepSeek Harness', install: 'https://www.deepseek.com/harness/' },
  antigravity: { name: 'Google Antigravity', install: 'https://antigravity.google/docs/getting-started?tab=cli' },
  qoder: { name: 'Qoder', install: 'https://docs.qoder.com/cli/quickstart' },
  grok: { name: 'Grok Build', install: 'https://docs.x.ai/build/overview' },
  kiro: { name: 'Kiro', install: 'https://kiro.dev/docs/cli/installation/' },
  mimo: { name: 'MiMo Code', install: 'https://github.com/XiaomiMiMo/MiMo-Code' },
  devin: { name: 'Devin', install: 'https://docs.devin.ai/cli' },
  muse: { name: 'Muse Code', install: 'https://dev.meta.ai/docs/muse-code' },
  hermes: { name: 'Hermes Agent', install: 'https://hermes-agent.nousresearch.com/docs/getting-started/installation' },
  /* its npm package carries a program built for these alone (its installer picks by Node's platform and arch) */
  doubao: { name: 'Doubao', install: 'https://www.doubao.com/work/docs/zh-cn/doubao-cli', platforms: ['darwin-arm64', 'win32-x64', 'linux-x64'] },
  /* ZCode speaks ACP through the community bridge zcode-acp-server (Apache-2.0); signed in in ZCode itself */
  zcode: { name: 'ZCode', install: 'https://www.npmjs.com/package/zcode-acp-server' },
  /* its maker has no build for Windows on ARM */
  atomcode: { name: 'AtomCode', install: 'https://github.com/atomgit-atomcode/atomcode#installation', platforms: ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-arm64', 'linux-x64'] },
  byok: { name: 'Own key', install: null },
};

/** @type {Readonly<{ [Id in keyof typeof definitions]: Readonly<typeof definitions[Id]> }>} */
export const AGENT_DEFINITIONS = Object.freeze(definitions);
/** @typedef {keyof typeof AGENT_DEFINITIONS} AgentId */

export const AGENT_IDS = Object.freeze(/** @type {AgentId[]} */ (Object.keys(AGENT_DEFINITIONS)));
export const OWN_AGENT_IDS = Object.freeze(AGENT_IDS.filter((id) => id !== 'byok' && id !== 'openfilm'));

/**
 * Whether an agent's maker builds it for a computer (`${platform}-${arch}`, as Node says them): its `platforms`, or
 * every one when it names none. Settings → Agents offers no other (agent-roster.mjs): Doubao's npm package refuses an
 * Intel Mac or a Windows on ARM.
 * @param {string} id @param {string} platform
 */
export function offeredOn(id, platform) {
  const platforms = /** @type {{ platforms?: readonly string[] } | undefined} */ (AGENT_DEFINITIONS[/** @type {AgentId} */ (id)])?.platforms;
  return !platforms || platforms.includes(platform);
}

/** All desktop choices, including own key; safe for persisted data and unknown historical ids.
 * @param {unknown} value
 * @returns {value is AgentId}
 */
export function isAgentId(value) {
  return typeof value === 'string' && Object.hasOwn(AGENT_DEFINITIONS, value);
}
