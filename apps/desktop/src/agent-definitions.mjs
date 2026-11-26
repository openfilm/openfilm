// @ts-check
/** Desktop metadata only; discovery, launch and sign-in behavior stay in their existing modules. */
/** @satisfies {Record<string, { name: string, install: `https://${string}` | null }>} */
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
  trae: { name: 'TRAE CLI', install: 'https://docs.trae.cn/cli_get-started-with-trae-cli-2' },
  grok: { name: 'Grok Build', install: 'https://docs.x.ai/build/overview' },
  kiro: { name: 'Kiro', install: 'https://kiro.dev/docs/cli/installation/' },
  mimo: { name: 'MiMo Code', install: 'https://github.com/XiaomiMiMo/MiMo-Code' },
  devin: { name: 'Devin', install: 'https://docs.devin.ai/cli' },
  muse: { name: 'Muse Code', install: 'https://dev.meta.ai/docs/muse-code' },
  hermes: { name: 'Hermes Agent', install: 'https://hermes-agent.nousresearch.com/docs/getting-started/installation' },
  byok: { name: 'Own key', install: null },
};

/** @type {Readonly<{ [Id in keyof typeof definitions]: Readonly<typeof definitions[Id]> }>} */
export const AGENT_DEFINITIONS = Object.freeze(definitions);
/** @typedef {keyof typeof AGENT_DEFINITIONS} AgentId */

export const AGENT_IDS = Object.freeze(/** @type {AgentId[]} */ (Object.keys(AGENT_DEFINITIONS)));
export const OWN_AGENT_IDS = Object.freeze(AGENT_IDS.filter((id) => id !== 'byok' && id !== 'openfilm'));

/** All desktop choices, including own key; safe for persisted data and unknown historical ids.
 * @param {unknown} value
 * @returns {value is AgentId}
 */
export function isAgentId(value) {
  return typeof value === 'string' && Object.hasOwn(AGENT_DEFINITIONS, value);
}
