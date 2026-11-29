/**
 * The Community's model leaderboard (components/library/ModelBenchmark): for each part of making a film, the models
 * that do it best by public, independent evaluations, what each costs, and three picks read from the two.
 *
 * Seven boards, each a dated copy of its evaluator's own. Arena's WebDev: an OpenFilm film is a web page, so the
 * models that build pages best make films best. Artificial Analysis's coding agents (an agent such as Claude Code or
 * Codex and a model together on real tasks, and one model run in each agent), text to image, image to video (judged
 * with its sound and without), text to speech (each model in its own voices), music (sung, and instrumental) and
 * speech to text. Scores as the boards give them; prices in what a maker buys: a task, an image, a minute of video,
 * ten thousand characters read aloud, an hour of audio written down.
 *
 * The picks: the strongest one can buy (a model with a price), the best value (the cheapest close to it) and the
 * cheapest worth having (the strongest at a twentieth of its price or less). "Close" is in each board's own terms
 * (`near`): within 75 Elo (a pair judged side by side, the lower still chosen about two times in five), at least
 * nine tenths of the index, or under half a point more of words wrong. Never the strongest's own price band: a value
 * pick costs at most 70% of it.
 */

export type BoardKey = 'webdev' | 'agents' | 'image' | 'video' | 'speech' | 'music' | 'transcribe';
export const BOARD_KEYS: readonly BoardKey[] = ['webdev', 'agents', 'image', 'video', 'speech', 'music', 'transcribe'];

/** How a board scores: Elo from blind votes between two (higher is better), a mean task score out of 100 (higher), words wrong in percent (lower). */
export type Metric = 'elo' | 'index' | 'wer';
/** What a board's prices are for. */
export type PriceUnit = 'task' | 'image' | 'minute' | 'chars10k' | 'hour';
/** A board's own further figure: WebDev's price of a million tokens, an agent's minutes on a task, a transcriber's speed. */
export type Extra = 'tokenPrice' | 'minutes' | 'speed';

export interface BoardRow {
  /** its own, within its board */
  key: string;
  name: string;
  /** the setting it is ranked at (reasoning effort, a resolution, a dated version), or '' */
  variant: string;
  maker: string;
  /** the agents board: the agent it ran in, its maker, and OpenFilm's own id for it when OpenFilm can run it */
  agent?: { name: string; maker: string; id: string | null };
  score: number;
  /** half the 95% interval, in the score's units */
  ci?: number;
  /** the places it could hold within that interval */
  ranks?: readonly [number, number];
  /** US dollars a unit of the board's; null: there is none to buy (no API yet) */
  price: number | null;
  released?: string | null;
  open?: boolean;
  extra?: number | null;
  /** WebDev: dollars a million input tokens, and a million output tokens */
  io?: readonly [number | null, number | null];
}

export interface BoardView { key: string; rows: readonly BoardRow[]; url?: string }

export interface Board {
  key: BoardKey;
  metric: Metric;
  /** null: the board gives no prices */
  unit: PriceUnit | null;
  /** what a model without a price is: one there is none to buy of (no API yet), or one the board did not cost (WebDev's older models) */
  unpriced?: 'noApi' | 'noData';
  extra?: Extra;
  source: { name: 'Arena' | 'Artificial Analysis'; url: string; date: string; votes?: number; models?: number };
  /** what it can be judged by (video with its sound or without; music sung or not); the first is shown first */
  views: readonly BoardView[];
}

type WebRow = readonly [string, string, string, number, number, number | null, number | null, number | null, 0 | 1, number, number];
type AgentRow = readonly [string, string, string, string, string, number, number | null, number | null, number | null, number | null, number | null];
type EloRow = readonly [string, string, string, number, number, string | null, number | null, 0 | 1, number, number];
type WerRow = readonly [string, string, string, number, number | null, number | null, string | null, 0 | 1];

/* [name, setting, maker, score, ± (95%), median $ a task, $ a million input tokens, $ a million output tokens, open weights, rank from, rank to] */
const WEBDEV: readonly WebRow[] = [
  ["Claude Fable 5.2", "xHigh", "Anthropic", 1822, 15, 11.86, 8, 40, 0, 1, 2],
  ["Claude Opus 5.5", "Max", "Anthropic", 1820, 11, 8.96, 4, 20, 0, 1, 2],
  ["Claude Sonnet 5.5", "xHigh", "Anthropic", 1773, 9, 3.04, 2, 10, 0, 3, 9],
  ["Gemini 4 Carbon", "High", "Google", 1769, 15, 1.61, 2, 10, 0, 3, 10],
  ["Gemini 4 Neon", "xHigh", "Google", 1765, 14, 2.58, 1.5, 7.5, 0, 3, 10],
  ["GPT-6 Astra", "Max", "OpenAI", 1764, 8, 9.53, 10, 50, 0, 3, 9],
  ["GPT-6.2 Astra", "Max", "OpenAI", 1761, 14, 5.5, 8, 40, 0, 3, 11],
  ["GPT-6.2 Sol", "Max", "OpenAI", 1755, 14, 1.49, 2, 10, 0, 3, 11],
  ["Qwen4-Max", "xHigh", "Alibaba", 1752, 16, 4.19, 1.5, 4.5, 0, 3, 12],
  ["GPT-6.1 Sol", "Max", "OpenAI", 1745, 9, 1.82, 2, 10, 0, 5, 12],
  ["Claude Fable 5.1", "Max", "Anthropic", 1742, 8, 11.55, 10, 50, 0, 7, 12],
  ["Muse Wonder Full", "Max", "Meta", 1724, 14, null, null, null, 0, 9, 14],
  ["Claude Sonnet 5.5", "High", "Anthropic", 1715, 8, 1.29, 2, 10, 0, 12, 14],
  ["Gemini 4 Hydrogen", "xHigh", "Google", 1701, 14, 1.35, 1.5, 7.5, 0, 12, 18],
  ["Claude Opus 5", "Max", "Anthropic", 1692, 6, 4.77, 5, 25, 0, 14, 18],
  ["GPT-6.1 Terra", "Max", "OpenAI", 1686, 9, 0.7, 1, 5, 0, 14, 21],
  ["Kimi K3.1 Pro", "Max", "Moonshot", 1683, 9, 0.81, 2, 10, 1, 14, 21],
  ["Gemini 4 Argon", "High", "Google", 1682, 9, 1.14, 2, 10, 0, 14, 21],
  ["GPT-6 Sol", "Max", "OpenAI", 1675, 8, 1.84, 2, 10, 0, 16, 21],
  ["Qwen3.8-Max", "0902", "Alibaba", 1673, 6, 1.87, 2, 6, 0, 16, 21],
  ["Qwen3.8-Max", "", "Alibaba", 1671, 12, 2.3, 2, 6, 0, 16, 27],
  ["DeepSeek-V4.1-Flash-20261017", "Max", "DeepSeek", 1659, 6, 0.11, 0.15, 0.6, 1, 21, 28],
  ["Kimi K3", "Max", "Moonshot", 1658, 6, 1.75, 3, 15, 1, 21, 28],
  ["Claude Opus 5", "High", "Anthropic", 1656, 5, 2.94, 5, 25, 0, 21, 28],
  ["Muse Spark 1.3", "Max", "Meta", 1652, 7, 0.76, 1.25, 4.25, 0, 21, 29],
  ["Hy4", "", "Tencent", 1650, 12, 0.33, null, null, 1, 21, 31],
  ["Muse Wonder", "Max", "Meta", 1646, 8, 1.59, 4, 20, 0, 22, 31],
  ["Inkling 2 Small", "", "Thinking Machines", 1642, 18, 0.31, 0.3, 1, 1, 21, 39],
  ["Grok 4.7", "xHigh", "SpaceXAI", 1639, 7, 3.79, 2, 6, 0, 25, 34],
  ["MiMo-V2.6-Flash", "", "Xiaomi", 1637, 7, 0.05, 0.14, 0.28, 1, 26, 34],
  ["Hy4 preview", "", "Tencent", 1631, 10, 0.35, 0.834, 2.501, 1, 26, 40],
  ["Qwen3.8-Flash-Next", "", "Alibaba", 1626, 7, 0.18, 0.16, 0.47, 1, 28, 41],
  ["Claude Fable 5", "High", "Anthropic", 1626, 6, 3.05, 10, 50, 0, 28, 41],
  ["GLM-5.3", "Max", "Z.ai", 1623, 7, 1.41, 1.4, 4.4, 1, 30, 42],
  ["MiMo-V2.6-Pro", "", "Xiaomi", 1622, 7, 0.1, 0.435, 0.87, 1, 30, 42],
  ["DeepSeek-V4.1-Flash-20260910", "Max", "DeepSeek", 1621, 11, 0.06, 0.3, 1.2, 1, 28, 43],
  ["Muse Spark 1.3", "xHigh", "Meta", 1620, 7, 0.48, 1.25, 4.25, 0, 30, 43],
  ["Grok 4.6", "High", "SpaceXAI", 1618, 7, 1.57, 1.6, 4.8, 0, 30, 43],
  ["GPT-5.6 Sol", "xHigh, Codex Harness", "OpenAI", 1616, 6, 1.47, 4, 20, 0, 32, 43],
  ["GLM-5.3-Flash", "", "Z.ai", 1611, 6, 0.16, 0.023, 0.068, 1, 34, 43],
  ["U2 Flash", "", "Unisound", 1609, 16, 0.11, 0.15, 0.3, 0, 30, 46],
  ["Muse Ember", "Max", "Meta", 1607, 17, 0.03, 0.1, 0.5, 0, 31, 49],
  ["GLM-5.2", "Max", "Z.ai", 1607, 6, 0.94, 1.4, 4.4, 1, 36, 44],
  ["Claude Haiku 5.5", "High", "Anthropic", 1595, 8, 0.12, 0.1, 0.5, 0, 41, 50],
  ["Qwen3.8-27B", "", "Alibaba", 1590, 6, 0.41, 0.4, 3, 1, 42, 51],
  ["Gemini 3.7 Flash", "High", "Google", 1589, 6, 0.7, 0.75, 3.75, 0, 42, 52],
  ["Gemini 3.8 Flash", "High", "Google", 1584, 6, 0.66, 0.75, 3.75, 0, 43, 53],
  ["DeepSeek-V4-Flash", "High", "DeepSeek", 1582, 9, 0.12, 0.3, 1.2, 1, 43, 54],
  ["MiniMax-M3.1-Flash", "", "MiniMax", 1582, 9, 0.15, 0.15, 0.6, 1, 44, 54],
  ["DeepSeek-V4-Pro", "High, 20260813", "DeepSeek", 1581, 10, 0.37, 1.32, 3.96, 1, 43, 54],
  ["GPT-6 Luna", "Max", "OpenAI", 1579, 6, 0.06, 0.1, 0.5, 0, 45, 54],
  ["Mistral Large 4", "", "Mistral", 1572, 12, 0.39, 0.7, 2.1, 1, 46, 57],
  ["Step 5 Preview", "High", "StepFun", 1570, 8, 0.86, 1, 2.7, 0, 47, 55],
  ["Inkling 2 Mini", "", "Thinking Machines", 1560, 17, 0.14, null, null, 1, 48, 63],
  ["Claude Opus 4.7", "High", "Anthropic", 1557, 6, 1.33, 5, 25, 0, 52, 59],
  ["Claude Opus 4.7", "", "Anthropic", 1556, 6, 1.22, 5, 25, 0, 53, 59],
  ["Claude Opus 4.8", "High", "Anthropic", 1556, 6, 1.7, 5, 25, 0, 53, 59],
  ["Grok 4.5", "", "SpaceXAI", 1552, 7, 0.35, 2, 6, 0, 54, 61],
  ["Claude Opus 4.6", "High", "Anthropic", 1546, 6, 1.67, 5, 25, 0, 54, 66],
  ["Muse Spark 1.1", "", "Meta", 1541, 8, 0.36, 1.25, 4.25, 0, 57, 66],
  ["Claude Sonnet 5", "High", "Anthropic", 1539, 6, 1, 2, 10, 0, 58, 66],
  ["Gemini 3.6 Flash", "High", "Google", 1538, 8, 0.76, 0.75, 3.75, 0, 58, 66],
  ["Claude Opus 4.6", "", "Anthropic", 1537, 5, 1.58, 5, 25, 0, 59, 66],
  ["Claude Opus 4.8", "", "Anthropic", 1536, 6, 1.46, 5, 25, 0, 59, 66],
  ["Muse Spark 1.2", "xHigh", "Meta", 1533, 14, 0.37, 1.25, 4.25, 0, 57, 72],
  ["Muse Spark Open", "Max", "Meta", 1527, 14, 0.15, 1.25, 4.25, 1, 59, 76],
  ["Claude Sonnet 4.6", "", "Anthropic", 1522, 5, 1.08, 1.5, 7.5, 0, 65, 73],
  ["GPT-5.6 Terra", "xHigh, Codex Harness", "OpenAI", 1520, 6, 0.56, 2, 12, 0, 65, 75],
  ["GPT-5.6 Luna", "xHigh, Codex Harness", "OpenAI", 1519, 6, 0.08, 0.2, 1.2, 0, 65, 76],
  ["Seed2.1 Pro Preview", "", "ByteDance", 1518, 5, 0.33, 0.88, 4.42, 0, 65, 76],
  ["Qwen3.7-Max", "20260517", "Alibaba", 1516, 7, 0.54, 1.475, 4.425, 0, 65, 76],
  ["GPT-5.5", "xHigh, Codex Harness", "OpenAI", 1513, 6, 1.45, 5, 30, 0, 66, 77],
  ["Kimi K2.6", "", "Moonshot", 1509, 7, 0.24, 0.95, 4, 1, 67, 79],
  ["GLM-5.1", "", "Z.ai", 1508, 7, 0.31, 1.4, 4.4, 1, 67, 79],
  ["gemini-3.5-flash", "", "Google", 1507, 16, 0.95, 0.75, 4.5, 0, 65, 82],
  ["Hy3", "", "Tencent", 1506, 8, 0.04, 0.132, 0.528, 1, 68, 79],
  ["Gemini 3.5 Flash", "High", "Google", 1500, 7, 0.99, 0.75, 4.5, 0, 72, 82],
  ["Claude Opus 4.5", "High, 32K, 20251101", "Anthropic", 1494, 8, null, 5, 25, 0, 73, 83],
  ["Gemini 3.5 Flash", "Medium", "Google", 1490, 7, 0.97, 0.75, 4.5, 0, 76, 85],
  ["GPT-5.5", "High, Codex Harness", "OpenAI", 1487, 6, 1.04, 5, 30, 0, 76, 85],
  ["Spark-X2.6", "", "XHToken", 1485, 19, 0.09, 0.14, 0.54, 0, 73, 90],
  ["MiniMax-M3", "", "MiniMax", 1484, 5, 0.11, 0.3, 1.2, 1, 78, 86],
  ["Qwen3.6-Max-Preview", "", "Alibaba", 1481, 13, 0.79, 1.268, 7.608, 0, 76, 89],
  ["MiMo-V2.5-Pro", "", "Xiaomi", 1479, 5, 0.07, 0.435, 0.87, 1, 79, 88],
  ["Kimi K2.7 Code", "", "Moonshot", 1475, 9, 0.2, 0.6, 3, 1, 79, 90],
  ["Claude Opus 4.5", "20251101", "Anthropic", 1469, 7, 0.9, 5, 25, 0, 82, 90],
  ["DeepSeek-V4-Pro Preview", "High", "DeepSeek", 1464, 6, 0.06, 1.32, 3.96, 1, 83, 92],
  ["Qwen3.6-Plus", "", "Alibaba", 1462, 6, 0.37, 0.5, 3, 0, 84, 92],
  ["GPT-5.4", "High, Codex Harness", "OpenAI", 1462, 19, null, 2.5, 15, 0, 81, 101],
  ["GPT-5.5", "Codex Harness", "OpenAI", 1456, 6, 0.65, 5, 30, 0, 87, 95],
  ["DeepSeek-V4-Pro", "", "DeepSeek", 1448, 6, 0.05, 1.32, 3.96, 1, 89, 101],
  ["Gemini 3.1 Pro Preview", "", "Google", 1446, 5, 0.5, 1, 6, 0, 89, 103],
  ["GPT-5.4", "Medium, Codex Harness", "OpenAI", 1442, 18, null, 2.5, 15, 0, 87, 105],
  ["Gemini 3 Pro", "", "Google", 1441, 9, null, 2, 12, 0, 90, 105],
  ["Gemini 3 Flash", "", "Google", 1440, 9, null, 0.675, 4.05, 0, 90, 105],
  ["MiMo-V2.5", "", "Xiaomi", 1438, 6, 0.02, 0.1859, 0.3718, 1, 90, 105],
  ["Beam 1.0 501B A23B", "", "Reflection", 1437, 14, null, 0.3, 1, 1, 89, 105],
  ["Kimi K2.5", "Thinking", "Moonshot", 1436, 5, 0.08, 0.6, 3, 1, 92, 105],
  ["GLM-4.7", "", "Z.ai", 1436, 12, null, 0.6, 2.2, 1, 90, 105],
  ["MiMo-V2-Pro", "", "Xiaomi", 1435, 8, 0.11, 1.1, 3.3, 0, 90, 105],
  ["GLM-5", "", "Z.ai", 1435, 8, 0.1, 1, 3.2, 1, 90, 105],
  ["Gemini 3.5 Flash-Lite", "", "Google", 1434, 41, 0.18, 0.15, 1.25, 0, 82, 119],
  ["DeepSeek-V4-Flash Preview", "High", "DeepSeek", 1431, 7, 0.04, 0.3, 1.2, 1, 93, 105],
  ["GPT-5.2", "", "OpenAI", 1419, 23, null, 0.875, 7, 0, 92, 117],
  ["GPT-5", "Medium", "OpenAI", 1418, 16, null, 1.25, 10, 0, 93, 115],
  ["Inkling", "", "Thinking Machines", 1414, 6, 0.28, 1, 4.05, 1, 103, 112],
  ["Inkling-Small", "", "Thinking Machines", 1407, 9, 0.09, 0.36, 0.96, 1, 103, 117],
  ["GPT-5.3-Codex", "Codex Harness", "OpenAI", 1406, 14, null, 1.75, 14, 0, 103, 119],
  ["Kimi K2.5", "Instant", "Moonshot", 1406, 12, null, 0.6, 3, 1, 103, 118],
  ["NVIDIA-Nemotron-3.5-Super-VL-120B-A12B", "NVFP4", "NVIDIA", 1400, 10, 0.91, null, null, 1, 103, 120],
  ["Qwen3.5-397B-A17B", "", "Alibaba", 1400, 5, 0.18, 0.5, 3.6, 1, 104, 117],
  ["GPT-5.4", "", "OpenAI", 1400, 10, 0.3, 2.5, 15, 0, 103, 120],
  ["GPT-5.4 mini", "High", "OpenAI", 1398, 7, 0.23, 0.75, 4.5, 0, 104, 120],
  ["MiniMax-M2.7", "", "MiniMax", 1398, 6, 0.06, 0.3, 1.2, 1, 104, 120],
  ["GPT-5.1", "Medium", "OpenAI", 1397, 12, null, 0.625, 5, 0, 103, 121],
  ["Claude Sonnet 4.5", "High, 32K, 20250929", "Anthropic", 1394, 8, null, 3, 15, 0, 105, 121],
  ["Claude Opus 4.1", "20250805", "Anthropic", 1390, 11, null, 7.5, 37.5, 0, 105, 124],
  ["MiniMax-M2.5", "", "MiniMax", 1386, 8, 0.02, 0.3, 1.2, 1, 108, 124],
  ["Claude Sonnet 4.5", "20250929", "Anthropic", 1385, 7, 0.49, 3, 15, 0, 111, 124],
  ["Gemini 3 Flash", "Minimal", "Google", 1384, 5, 0.07, 0.675, 4.05, 0, 115, 124],
  ["MiniMax-M2.1 Preview", "", "MiniMax", 1384, 10, null, 0.3, 1.2, 1, 109, 127],
  ["Grok 4.20 Beta", "Reasoning, 0309", "SpaceXAI", 1376, 6, 0.19, 1.25, 2.5, 0, 117, 128],
  ["GPT-5.3-Codex", "Codex Harness", "OpenAI", 1371, 11, 0.15, 1.75, 14, 0, 117, 132],
  ["Gemma 4 31B", "", "Google", 1371, 6, 0.01, 0.1642, 0.4689, 1, 121, 131],
  ["Solar Pro 4", "", "Upstage", 1369, 11, 0.09, 0.15, 0.6, 0, 117, 133],
  ["DeepSeek-V3.2", "Thinking", "DeepSeek", 1363, 9, null, 0.26, 0.38, 1, 122, 133],
  ["Qwen3.5-122B-A10B", "", "Alibaba", 1360, 8, 0.09, 0.26, 2.08, 1, 123, 134],
  ["Hy3 preview", "", "Tencent", 1359, 17, 0.07, 0.132, 0.528, 1, 121, 138],
  ["Gemma 4 26B A4B", "", "Google", 1358, 17, 0.01, 0.05, 0.29, 1, 121, 138],
  ["Grok 4.3", "", "SpaceXAI", 1357, 6, 0.08, 1.25, 2.5, 0, 124, 134],
  ["Qwen3.5-27B", "", "Alibaba", 1357, 8, 0.08, 0.26, 2.6, 1, 123, 136],
  ["Muse Glimmer", "", "Meta", 1353, 16, null, null, null, 1, 123, 138],
  ["Laguna M.1", "", "Poolside", 1350, 9, 0.15, 0.2, 0.4, 1, 125, 138],
  ["GPT-5.1", "", "OpenAI", 1342, 9, null, 0.625, 5, 0, 129, 140],
  ["GLM-4.6", "", "Z.ai", 1342, 11, null, 0.5, 2, 1, 127, 140],
  ["GPT-5.2-Codex", "", "OpenAI", 1339, 9, null, 1.75, 14, 0, 130, 140],
  ["GPT-5.1-Codex", "", "OpenAI", 1338, 12, null, 1.25, 10, 0, 129, 141],
  ["MiMo-V2-Flash", "Non-Thinking", "Xiaomi", 1332, 10, null, 0.1, 0.3, 1, 130, 141],
  ["Claude Haiku 4.5", "20251001", "Anthropic", 1330, 5, 0.31, 1, 5, 0, 134, 141],
  ["DeepSeek-V3.2", "", "DeepSeek", 1326, 8, null, 0.26, 0.38, 1, 134, 141],
  ["Kimi K2 Thinking Turbo", "", "Moonshot", 1322, 8, 0.1, 0.57, 2.3, 1, 137, 142],
  ["Laguna XS.2", "", "Poolside", 1304, 11, 0.07, 0.1, 0.2, 1, 141, 144],
  ["MiniMax-M2", "", "MiniMax", 1299, 11, null, 0.3, 1.2, 1, 142, 144],
  ["MiMo-V2-Flash", "Thinking", "Xiaomi", 1291, 17, null, 0.1, 0.3, 1, 142, 148],
  ["Qwen3-Coder-480B-A35B-Instruct", "", "Alibaba", 1274, 8, null, 0.65, 3.25, 1, 144, 149],
  ["DeepSeek-V3.2-Exp", "", "DeepSeek", 1271, 14, null, 0.27, 0.41, 1, 144, 153],
  ["Mistral Medium 3.5", "", "Mistral", 1263, 15, 0.14, 0.75, 3.75, 1, 144, 155],
  ["KAT-Coder-Pro V1", "", "Kuaishou", 1257, 20, null, 0.207, 0.828, 0, 144, 157],
  ["Gemini 3.1 Flash-Lite Preview", "", "Google", 1256, 7, 0.02, 0.25, 1.5, 0, 146, 155],
  ["Qwen3.5-35B-A3B", "", "Alibaba", 1253, 17, null, 0.14, 1, 1, 145, 157],
  ["Qwen3.5-Flash", "", "Alibaba", 1243, 20, null, 0.09, 0.368, 0, 146, 157],
  ["GPT-5.1-Codex-Mini", "", "OpenAI", 1243, 22, null, 0.25, 2, 0, 146, 157],
  ["Grok 4.1 Fast", "Reasoning", "SpaceXAI", 1242, 11, null, 0.2, 0.5, 0, 147, 157],
  ["Trinity Large Thinking", "", "Arcee AI", 1237, 20, 0.07, 0.25, 0.8, 1, 147, 157],
  ["Mistral Large 3", "", "Mistral", 1233, 26, null, 0.5, 1.5, 1, 146, 159],
  ["Gemini 2.5 Pro", "", "Google", 1226, 16, null, 1.25, 10, 0, 149, 159],
  ["Grok 4.1", "Thinking", "SpaceXAI", 1216, 25, null, null, null, 0, 149, 161],
  ["Devstral 2", "", "Mistral", 1196, 21, null, null, null, 1, 155, 162],
  ["Granite 4.1 8B", "", "IBM", 1193, 19, 0, 0.05, 0.1, 1, 155, 162],
  ["Mercury 2", "", "Inception AI", 1170, 25, null, 0.25, 0.75, 0, 157, 162],
  ["Grok Code Fast 1", "", "SpaceXAI", 1166, 28, null, 0.2, 1.5, 0, 157, 162],
  ["Grok 4 Fast", "Reasoning", "SpaceXAI", 1158, 27, null, 0.2, 0.5, 0, 158, 162],
  ["Devstral Medium", "2507", "Mistral", 1072, 31, null, 0.4, 2, 0, 163, 163],
];

/* [agent, its maker, model, setting, the model's maker, index, $ a task, minutes a task, FrontierCode, Terminal-Bench, SWE-Atlas QnA] */
const AGENTS: readonly AgentRow[] = [
  ["Antigravity CLI", "Google", "Gemini 4 Neon", "xHigh", "Google", 58.6, 6.86, 30.5, 43, 65.2, 67.7],
  ["Claude Code", "Anthropic", "Claude Fable 5.2", "xHigh", "Anthropic", 58.5, 15.47, 53.3, 49.2, 64.1, 62.1],
  ["Devin Fusion CLI", "Cognition", "Claude Opus 5.5 Max + GPT-6 Luna High", "", "Anthropic + OpenAI", 58.4, 8.75, 54.9, 44.3, 62.6, 68.3],
  ["Claude Code", "Anthropic", "Claude Fable 5.2", "High", "Anthropic", 58.2, 7.51, 31.3, 48.7, 64.1, 61.8],
  ["Claude Code", "Anthropic", "Claude Opus 5.5", "Max", "Anthropic", 58.2, 12.61, 65.3, 44, 64.6, 65.9],
  ["Claude Code", "Anthropic", "Claude Sonnet 5.5", "Max", "Anthropic", 56.3, 11.4, 86.8, 39.1, 65.7, 64.2],
  ["Claude Code", "Anthropic", "Claude Fable 5.2", "Max", "Anthropic", 55.7, 44.22, 129.5, 43.6, 63.1, 60.5],
  ["Antigravity CLI", "Google", "Gemini 4 Carbon", "High", "Google", 55.5, 9.75, 33.6, 38, 64.6, 63.7],
  ["Muse Code", "Meta", "Muse Wonder Full", "Max", "Meta", 54.5, null, 33.7, 35, 59.6, 68.8],
  ["Codex", "OpenAI", "GPT-6.2 Astra", "Max", "OpenAI", 53.5, 5.12, 25.1, 41.7, 63.6, 55.1],
  ["Codex", "OpenAI", "GPT-6 Astra", "Max", "OpenAI", 53.1, 7.63, 26, 42.6, 57.6, 59.1],
  ["Codex", "OpenAI", "GPT-6.2 Astra", "xHigh", "OpenAI", 53.1, 3.2, 16.5, 43.5, 62.1, 53.8],
  ["Claude Code", "Anthropic", "Claude Fable 5.2", "Medium", "Anthropic", 53, 2.89, 15.1, 35.8, 59.6, 63.7],
  ["Claude Code", "Anthropic", "Claude Fable 5.1", "Max", "Anthropic", 52.5, 11.7, 36.3, 33, 58.1, 66.4],
  ["Codex", "OpenAI", "GPT-6.2 Astra", "High", "OpenAI", 52.3, 2.37, 15.8, 42.2, 60.1, 54.6],
  ["Antigravity CLI", "Google", "Gemini 4 Hydrogen", "xHigh", "Google", 52.3, 4.45, 32.1, 36.6, 60.1, 60.2],
  ["Codex", "OpenAI", "GPT-6.1 Sol", "Max", "OpenAI", 52.2, 1.51, 21.9, 42.5, 54, 59.9],
  ["Codex", "OpenAI", "GPT-6.2 Sol", "xHigh", "OpenAI", 49.8, 0.9, 12.6, 40.4, 57.6, 51.3],
  ["Codex", "OpenAI", "GPT-6.2 Astra", "Medium", "OpenAI", 49.1, 1.2, 11.6, 39.9, 53.5, 53.8],
  ["Kimi Code CLI", "Moonshot", "Kimi K3.1 Pro", "Max", "Moonshot", 48.6, 2.94, 41.8, 22, 67.2, 56.7],
  ["Codex", "OpenAI", "GPT-6.2 Sol", "Max", "OpenAI", 48.6, 1.22, 17.5, 41.5, 58.1, 46.2],
  ["Codex", "OpenAI", "GPT-6.1 Terra", "Max", "OpenAI", 48.6, 1.53, 28.1, 41.4, 50.5, 54],
  ["Claude Code", "Anthropic", "Claude Fable 5.2", "Low", "Anthropic", 48, 2.49, 13.4, 30.9, 53, 59.9],
  ["Codex", "OpenAI", "GPT-6.2 Sol", "High", "OpenAI", 47.5, 0.76, 10.6, 38.3, 53.5, 50.5],
  ["Antigravity CLI", "Google", "Gemini 4 Argon", "High", "Google", 45.5, 9.46, 37.7, 24.8, 56.6, 55.1],
  ["Codex", "OpenAI", "GPT-6.2 Sol", "Medium", "OpenAI", 45.4, 0.57, 8.4, 36.3, 49.5, 50.3],
  ["Muse Code", "Meta", "Muse Wonder", "Max", "Meta", 44.5, 7.59, 27.2, 24.4, 47.5, 61.6],
  ["Grok Build", "SpaceXAI", "Grok 4.7", "xHigh", "SpaceXAI", 41.6, 15.35, 36.6, 29.7, 32.3, 62.9],
  ["Mistral Vibe", "Mistral", "Mistral Large 4", "High", "Mistral", 40.6, 1.34, 49, 20.5, 42.4, 58.9],
  ["OpenCode", "OpenCode", "GLM-5.3", "Max", "Z.ai", 40.1, 5.41, 52.8, 21.3, 40.4, 58.6],
  ["Muse Code", "Meta", "Muse Ember", "Max", "Meta", 39.7, 0.22, 19.9, 20.8, 43.4, 54.8],
  ["Claude Code", "Anthropic", "GLM-5.3-Flash", "Max", "Z.ai", 38.9, 0.58, 67.8, 18.8, 42.4, 55.6],
  ["OpenCode", "OpenCode", "GLM-5.3-Flash", "Max", "Z.ai", 38.5, 0.6, 72.6, 19.3, 40.9, 55.4],
  ["mini-swe-agent", "SWE-agent", "GLM-5.3-Flash", "Max", "Z.ai", 37.9, 0.65, 95.6, 16, 40.9, 56.7],
  ["Kimi Code CLI", "Moonshot", "GLM-5.3-Flash", "Max", "Z.ai", 37.5, 0.56, 74.5, 18.6, 37.9, 55.9],
  ["DeepSeek Harness", "DeepSeek", "GLM-5.3-Flash", "Max", "Z.ai", 37.4, 0.7, 64.2, 18, 36.9, 57.3],
  ["Codex", "OpenAI", "GPT-6.2 Sol", "Low", "OpenAI", 37.2, 0.33, 7.2, 28.1, 40.9, 42.5],
  ["Mistral Vibe", "Mistral", "GLM-5.3-Flash", "Max", "Z.ai", 36.8, 0.38, 100.5, 18.8, 34.3, 57.3],
  ["DeepSeek Harness", "DeepSeek", "DeepSeek V4.1 Flash 1017", "Max", "DeepSeek", 36.8, 0.32, 31.4, 20.7, 28.3, 61.6],
  ["Muse Code", "Meta", "Muse Spark 1.3", "Max", "Meta", 36.8, 4.34, 24.4, 21.9, 29.8, 58.6],
  ["Devin CLI", "Cognition", "GLM-5.3-Flash", "", "Z.ai", 36.4, 0.91, 44.8, 18.2, 36.4, 54.6],
  ["Claude Code", "Anthropic", "Step 5 Preview", "", "StepFun", 35.8, 5.99, 59.5, 18.5, 30.3, 58.6],
  ["Codex", "OpenAI", "GPT-6.2 Astra", "Low", "OpenAI", 35.6, 0.7, 7.8, 26.5, 43.9, 36.3],
  ["Grok Build", "SpaceXAI", "GLM-5.3-Flash", "Max", "Z.ai", 35.4, 0.59, 118.9, 16.5, 33.3, 56.5],
  ["GitHub Copilot", "GitHub", "GLM-5.3-Flash", "Max", "Z.ai", 35.2, 0.47, 79.4, 15.2, 35.9, 54.6],
  ["Qwen Code", "Alibaba", "GLM-5.3-Flash", "Max", "Z.ai", 34.7, 0.54, 87.8, 16.9, 32.8, 54.6],
  ["Claude Code", "Anthropic", "Qwen3.8 Max", "", "Alibaba", 32.7, 4.03, 81.4, 24.8, 17.2, 56.2],
  ["Muse Code", "Meta", "GLM-5.3-Flash", "Max", "Z.ai", 32.4, 0.8, 85.7, 17.5, 28.8, 51.1],
  ["Pi", "Earendil", "GLM-5.3-Flash", "Max", "Z.ai", 29.8, 0.41, 57.5, 15.5, 26.8, 47.3],
  ["Mistral Vibe", "Mistral", "Mistral Large 4", "Medium", "Mistral", 29.6, 1.02, 43.1, 17.9, 26.3, 44.6],
  ["Claude Code", "Anthropic", "Claude Haiku 5.5", "Max", "Anthropic", 29.6, 2.25, 77.4, 23.1, 31.8, 33.9],
  ["Codex", "OpenAI", "GLM-5.3-Flash", "Max", "Z.ai", 27.8, 0.59, 91.8, 15.1, 21.7, 46.5],
  ["Codex", "OpenAI", "GPT-6 Luna", "Max", "OpenAI", 25.9, 0.19, 23.5, 24.1, 15.2, 38.4],
  ["mini-swe-agent", "SWE-agent", "GPT-6 Luna", "Max", "OpenAI", 25.1, 0.16, 23.9, 23.9, 14.1, 37.1],
  ["Grok Build", "SpaceXAI", "GPT-6 Luna", "Max", "OpenAI", 24.8, 0.28, 26.5, 20.8, 16.7, 36.8],
  ["Muse Code", "Meta", "GPT-6 Luna", "Max", "OpenAI", 23.2, 0.62, 70.6, 17.5, 12.6, 39.5],
  ["OpenCode", "OpenCode", "GPT-6 Luna", "Max", "OpenAI", 22.9, 0.16, 20.4, 22.4, 12.6, 33.6],
  ["Claude Code", "Anthropic", "GPT-6 Luna", "Max", "OpenAI", 22.2, 0.18, 23, 22.1, 10.1, 34.4],
  ["DeepSeek Harness", "DeepSeek", "GPT-6 Luna", "Max", "OpenAI", 21.9, 0.35, 25, 22.4, 11.1, 32.3],
  ["Mistral Vibe", "Mistral", "GPT-6 Luna", "Max", "OpenAI", 21.4, 0.23, 32.6, 17.8, 15.7, 30.6],
  ["Pi", "Earendil", "GPT-6 Luna", "Max", "OpenAI", 21.2, 0.11, 18.9, 19.2, 8.1, 36.3],
  ["GitHub Copilot", "GitHub", "GPT-6 Luna", "Max", "OpenAI", 21.1, 0.16, 26.6, 20.8, 11.1, 31.5],
  ["Kimi Code CLI", "Moonshot", "GPT-6 Luna", "Max", "OpenAI", 20.4, 0.34, 44.6, 22.3, 14.6, 24.2],
  ["Devin CLI", "Cognition", "GPT-6 Luna", "Max", "OpenAI", 18, 0.2, 22.2, 20.7, 13.1, 20.2],
  ["Qwen Code", "Alibaba", "GPT-6 Luna", "Max", "OpenAI", 17.2, 0.17, 30.7, 17.5, 11.6, 22.3],
  ["Mirror", "Reflection", "Beam 1.0", "", "Reflection", 15.5, 0.31, 40.5, 4.8, 4, 37.6],
];

/* [name, setting, maker, Elo, ± (95%), released, $ an image, open weights, rank from, rank to] */
const IMAGE: readonly EloRow[] = [
  ["GPT Image 2.6 Sunburst", "Max", "OpenAI", 1266, 14, "2026-11-04", 0.21072, 0, 1, 1],
  ["GPT Image 2.5 Sunburst", "Max", "OpenAI", 1230, 10, "2026-09-08", 0.21072, 0, 2, 4],
  ["GPT Image 2.6 Flare", "Max", "OpenAI", 1227, 12, "2026-11-04", 0.21072, 0, 2, 4],
  ["MAI-Image-2.7", "", "Microsoft", 1216, 14, "2026-11-17", 0.034816, 0, 3, 5],
  ["GPT Image 2.5 Flare", "Max", "OpenAI", 1212, 10, "2026-09-08", 0.21072, 0, 4, 5],
  ["GPT Image 2", "High", "OpenAI", 1197, 11, "2026-04-21", 0.211, 0, 6, 6],
  ["Kling Image 4.0", "", "KlingAI", 1181, 12, "2026-11-17", 0.063, 0, 7, 9],
  ["Nano Banana 2.1", "", "Google", 1174, 11, "2026-10-06", 0.0336, 0, 7, 10],
  ["Grok Imagine Image 2.0", "", "SpaceXAI", 1169, 12, "2026-08-07", 0.06, 0, 7, 11],
  ["MAI-Image-2.6", "", "Microsoft", 1166, 11, "2026-08-10", 0.038912, 0, 8, 12],
  ["MAI-Image-2.7-Flash", "", "Microsoft", 1161, 12, "2026-11-17", 0.01024, 0, 9, 12],
  ["Canva Craft", "", "Canva", 1157, 12, "2026-10-22", 0.03, 0, 9, 13],
  ["Nano Banana 2", "Gemini 3.1 Flash Image", "Google", 1145, 10, "2026-02-26", 0.067, 0, 12, 14],
  ["Seedream 5.5", "", "ByteDance", 1134, 12, "2026-11-09", 0.02, 0, 13, 17],
  ["Muse Image", "", "Meta", 1127, 11, "2026-07-07", 0.01, 0, 14, 19],
  ["GPT Image 1.5", "High", "OpenAI", 1125, 11, "2025-12-16", 0.133, 0, 14, 20],
  ["MAI-Image-2.6-Flash", "", "Microsoft", 1124, 11, "2026-09-04", 0.019456, 0, 14, 21],
  ["MAI-Image-2.5", "", "Microsoft", 1117, 10, "2026-06-02", 0.048128, 0, 16, 22],
  ["Nano Banana Pro", "Gemini 3 Pro Image", "Google", 1117, 10, "2025-11-20", 0.134, 0, 16, 22],
  ["MAI-Image-2.5-Pro", "", "Microsoft", 1116, 9, "2026-07-23", 0.108544, 0, 16, 22],
  ["FLUX 3 Image", "", "Black Forest Labs", 1115, 12, "2026-10-01", 0.048, 0, 16, 23],
  ["Nano Banana 2 Lite", "Gemini 3.1 Flash Lite Image", "Google", 1110, 10, "2026-06-30", 0.0336, 0, 18, 23],
  ["Seedream 5.0 Pro", "", "ByteDance", 1103, 10, "2026-07-08", 0.09, 0, 21, 25],
  ["Ming-Image-0.2-Design", "", "InclusionAI", 1095, 12, "2026-11-25", null, 1, 23, 25],
  ["Qwen-Image-3.0-Pro", "", "Alibaba", 1093, 11, "2026-07-21", 0.04, 0, 23, 25],
  ["Qwen-Image-3.0", "", "Alibaba", 1075, 11, "2026-07-21", 0.03, 0, 26, 28],
  ["H3-Image Highspeed", "", "MiniMax", 1071, 14, "2026-11-10", 0.03529, 0, 26, 29],
  ["H3-Image", "", "MiniMax", 1067, 14, "2026-11-10", 0.02179, 1, 26, 29],
  ["Qwen-Image-2.1-Pro", "", "Alibaba", 1060, 11, "2026-10-09", 0.035333, 0, 27, 30],
  ["grok-imagine-image-quality", "", "SpaceXAI", 1050, 9, "2026-05-06", 0.05, 0, 29, 32],
  ["Qwen-Image-2.1", "", "Alibaba", 1049, 11, "2026-09-20", null, 1, 29, 33],
  ["FLUX 3 Image Klein", "", "Black Forest Labs", 1040, 11, "2026-10-15", 0.009, 1, 30, 37],
  ["Fibo 2.0", "", "Bria", 1037, 11, "2026-10-20", 0.032, 1, 31, 40],
  ["Krea 2 Large", "", "Krea", 1036, 9, "2026-05-26", 0.06, 0, 32, 39],
  ["MAI-Image-2.5-Flash", "", "Microsoft", 1035, 11, "2026-06-02", 0.019968, 0, 32, 42],
  ["Qwen Image 2.0 Pro", "2026-04-22", "Alibaba", 1033, 11, "2026-04-22", 0.075, 0, 32, 44],
  ["Seedream 4.5", "", "ByteDance", 1030, 11, "2025-12-05", 0.04, 0, 32, 47],
  ["FLUX.2 [flex]", "", "Black Forest Labs", 1027, 11, "2025-11-25", 0.06, 0, 34, 50],
  ["Recraft V4.1 Utility", "", "Recraft", 1026, 10, "2026-05-14", 0.035, 0, 35, 50],
  ["Ideogram 4.0", "Quality", "Ideogram", 1026, 10, "2026-06-03", 0.1, 1, 35, 49],
  ["Qwen-Image-2.1-Turbo", "", "Alibaba", 1026, 12, "2026-10-09", 0.016, 0, 34, 51],
  ["Wan 2.6 Image", "", "Alibaba", 1026, 11, "2025-12-17", 0.03, 0, 34, 51],
  ["Luma UNI 1 Max", "", "Luma Labs", 1026, 11, "2026-05-05", 0.1, 0, 35, 51],
  ["grok-imagine-image", "", "SpaceXAI", 1024, 11, "2026-01-28", 0.02, 0, 36, 51],
  ["FLUX.2 [max]", "", "Black Forest Labs", 1022, 10, "2025-12-16", 0.07, 0, 38, 52],
  ["HiDream-O1-Image-1.5", "", "HiDream", 1021, 10, "2026-06-04", 0.08, 0, 37, 53],
  ["Recraft V4.1 Utility Pro", "", "Recraft", 1021, 9, "2026-05-14", 0.21, 0, 39, 52],
  ["Krea 2 Medium Turbo", "", "Krea", 1020, 11, "2026-06-03", 0.015, 0, 38, 53],
  ["GPT Image 1", "High", "OpenAI", 1019, 11, "2025-04-23", 0.167, 0, 39, 53],
  ["Seedream 5.0 Lite", "", "ByteDance", 1019, 11, "2026-02-13", 0.035, 0, 39, 53],
  ["Wan2.6 Text to Image", "", "Alibaba", 1017, 11, "2026-01-19", 0.03, 0, 40, 54],
  ["Ideogram 4.5", "High", "Ideogram", 1017, 13, "2026-09-30", 0.1, 0, 39, 55],
  ["Krea 2 Medium", "", "Krea", 1014, 9, "2026-05-26", 0.03, 0, 47, 54],
  ["FLUX.2 [pro]", "", "Black Forest Labs", 1004, 10, "2025-11-25", 0.03, 0, 53, 61],
  ["Ideogram 4.0", "", "Ideogram", 1003, 10, "2026-06-03", 0.06, 1, 53, 61],
  ["Ming-Image-0.1-Design", "", "InclusionAI", 1001, 9, "2026-09-22", 0.03, 1, 54, 63],
  ["FLUX.2 [dev]", "", "Black Forest Labs", 1000, 0, "2025-11-25", 0.012, 1, 54, 63],
  ["Luma UNI 1", "", "Luma Labs", 998, 11, "2026-05-05", 0.0404, 0, 54, 67],
  ["FLUX.2 [dev] Turbo", "", "Fal", 997, 11, "2025-12-21", 0.008, 1, 54, 67],
  ["P-Image-Ideogram", "High", "Pruna AI", 997, 13, "2026-07-30", 0.015, 0, 54, 69],
  ["Cosmos3-Super-Text2Image", "agentic", "NVIDIA", 997, 9, "2026-05-31", null, 1, 55, 66],
  ["P-Image-Ideogram", "Very High", "Pruna AI", 995, 14, "2026-07-30", 0.033, 0, 54, 72],
  ["HunyuanImage 3.0", "Tencent Cloud", "Tencent", 993, 14, "2025-09-28", 0.032, 0, 55, 73],
  ["Qwen Image 2.0", "2026-03-03", "Alibaba", 991, 14, "2026-03-03", 0.035, 0, 55, 74],
  ["Wan 2.7", "", "Alibaba", 988, 11, "2026-04-03", 0.026, 0, 59, 74],
  ["Nano Banana", "Gemini 2.5 Flash Image", "Google", 988, 11, "2025-08-26", 0.039, 0, 59, 74],
  ["Cosmos3-Super-Text2Image", "", "NVIDIA", 987, 10, "2026-05-31", 0.04, 1, 61, 73],
  ["Ideogram 4.0 Instant", "", "Fal", 987, 11, "2026-07-13", 0.0075, 1, 60, 74],
  ["HunyuanImage 3.0 Instruct", "", "Tencent", 985, 11, "2026-01-26", null, 1, 61, 75],
  ["FLUX.2 [dev] Flash", "", "Fal", 985, 11, "2025-12-21", 0.005, 1, 61, 75],
  ["Ideogram 4.6", "High", "Ideogram", 985, 13, "2026-11-19", 0.1, 0, 60, 76],
  ["Ideogram 4.0 Fast", "Quality", "Fal", 983, 11, "2026-07-13", 0.0175, 1, 63, 76],
  ["Wan 2.7 Pro", "", "Alibaba", 982, 11, "2026-04-03", 0.075, 0, 63, 77],
  ["HiDream-O1-Image", "", "HiDream", 979, 10, "2026-05-08", 0.04, 1, 67, 77],
  ["P-Image-Ideogram", "Medium", "Pruna AI", 978, 13, "2026-07-30", 0.01, 0, 66, 78],
  ["Cosmos3-Super-Text2Image-4Step", "", "NVIDIA", 973, 10, "2026-07-20", null, 1, 72, 79],
  ["HunyuanImage 3.5", "Preview", "Tencent", 973, 11, "2026-09-22", 0.024, 0, 71, 79],
  ["P-Image-Ideogram", "Low", "Pruna AI", 965, 13, "2026-07-30", 0.0075, 0, 75, 80],
  ["Ideogram 4.0 Fast", "", "Fal", 965, 11, "2026-07-13", 0.0105, 1, 75, 80],
  ["Qwen Image Plus 2601", "", "Alibaba", 961, 15, "2026-01-16", 0.03, 0, 76, 81],
  ["Recraft V4.1 Flash", "", "Recraft", 948, 11, "2026-09-23", 0.007, 0, 80, 83],
  ["GPT Image 1 Mini", "Medium", "OpenAI", 943, 15, "2025-10-06", 0.011, 0, 80, 87],
  ["Z-Image Turbo", "", "Alibaba", 937, 11, "2025-12-02", 0.005, 1, 82, 87],
  ["HunyuanImage 3.0", "", "Tencent", 934, 15, "2025-09-28", null, 1, 81, 89],
  ["FLUX.2 [klein] 9B", "", "Black Forest Labs", 931, 10, "2026-01-15", 0.015, 1, 83, 89],
  ["FLUX.1 Kontext [max]", "", "Black Forest Labs", 931, 12, "2025-05-29", 0.08, 0, 82, 89],
  ["Dreamina 3.1", "", "ByteDance", 928, 15, "2025-08-01", 0.03, 0, 82, 91],
  ["FLUX.1 Kontext [pro]", "", "Black Forest Labs", 926, 16, "2025-05-20", 0.04, 0, 83, 92],
  ["Kling Image 3.0 Omni", "", "KlingAI", 926, 15, "2026-02-04", 0.028, 0, 83, 92],
  ["ERNIE Image Turbo", "", "Baidu", 916, 10, "2026-04-15", 0.01049, 1, 88, 94],
  ["P-Image-Ideogram", "Very Low", "Pruna AI", 914, 14, "2026-07-30", 0.003, 0, 87, 96],
  ["Qwen Image", "", "Alibaba", 911, 16, "2025-08-04", 0.02, 1, 88, 97],
  ["ADM 3 Cloud", "Image", "Apple", 909, 15, "2026-09-14", null, 0, 89, 97],
  ["ERNIE Image", "", "Baidu", 908, 10, "2026-04-15", 0.03146, 1, 90, 96],
  ["Ideogram 3.0", "", "Ideogram", 905, 16, "2025-03-26", 0.06, 0, 90, 98],
  ["Vidu Q2", "", "Vidu", 899, 15, "2025-11-28", 0.03, 0, 91, 99],
  ["Z-Image Base", "", "Alibaba", 894, 16, "2026-01-27", 0.01, 0, 93, 100],
  ["P-Image", "", "Pruna AI", 891, 16, "2025-12-02", 0.005, 0, 94, 101],
  ["GLM-Image", "", "Z.ai", 891, 16, "2026-01-13", 0.05, 1, 94, 101],
  ["Lucid Origin Ultra", "", "Leonardo.Ai", 876, 16, "2025-08-05", 0.08671, 0, 98, 104],
  ["FLUX.1 Krea [dev]", "", "Black Forest Labs", 873, 27, "2025-07-31", 0.025, 1, 96, 106],
  ["FLUX1.1 [pro]", "", "Black Forest Labs", 872, 17, "2024-10-02", 0.04, 0, 99, 105],
  ["Lucid Origin Fast", "", "Leonardo.Ai", 866, 16, "2025-08-05", 0.01794, 0, 100, 106],
  ["LongCat Image", "", "Meituan", 861, 17, "2025-12-05", 0.13, 1, 100, 107],
  ["FLUX1.1 [pro] Ultra", "", "Black Forest Labs", 856, 17, "2024-11-06", 0.06, 0, 102, 108],
  ["FIBO", "", "Bria", 854, 17, "2025-10-30", 0.04, 1, 102, 109],
  ["Phoenix 0.9 Ultra", "", "Leonardo.Ai", 839, 18, "2024-06-13", 0.07624, 0, 105, 111],
  ["FLUX.2 [klein] 4B", "", "Black Forest Labs", 838, 12, "2026-01-15", 0.014, 1, 106, 111],
  ["Luma Photon", "", "Luma Labs", 838, 17, "2024-12-02", 0.019, 0, 105, 112],
  ["SRPO", "", "Tencent", 835, 18, "2025-09-11", 0.026, 1, 106, 112],
  ["Phoenix 1.0 Fast", "", "Leonardo.Ai", 826, 18, "2024-12-18", 0.01943, 0, 107, 113],
  ["FIBO Lite", "", "Bria", 816, 15, "2025-11-27", 0.02, 1, 110, 114],
  ["FLUX.1 [dev]", "", "Black Forest Labs", 813, 30, "2024-08-01", 0.025, 1, 108, 114],
  ["HiDream-O1-Image-Dev", "", "HiDream", 806, 18, "2026-05-08", 0.005, 1, 111, 114],
  ["Luma Photon Flash", "", "Luma Labs", 774, 21, "2024-12-02", 0.005, 0, 114, 115],
  ["FLUX.1 [schnell]", "", "Black Forest Labs", 742, 18, "2024-08-02", 0.003, 1, 116, 116],
  ["OmniGen V2", "", "VectorSpaceLab", 702, 24, "2025-06-16", 0.15, 1, 117, 117],
  ["Bagel", "", "ByteDance", 603, 31, "2025-05-20", 0.1, 1, 118, 118],
];

/* [name, setting, maker, Elo, ± (95%), released, $ a minute, open weights, rank from, rank to] */
const VIDEO_AUDIO: readonly EloRow[] = [
  ["MAGI-2", "", "Sand.ai", 1163, 14, "2026-11-24", 4.8, 0, 1, 3],
  ["Dreamina Seedance 2.5", "", "ByteDance", 1158, 14, "2026-07-31", 34.12, 0, 1, 3],
  ["Utopai X", "", "Utopai Studios", 1148, 13, "2026-09-30", null, 0, 2, 6],
  ["Boreal-H3", "", "Creatify", 1145, 16, "2026-10-07", 2.42, 0, 2, 8],
  ["Dreamina Seedance 2.0", "", "ByteDance", 1140, 13, "2026-03-18", 22.45, 0, 3, 8],
  ["Kling 4.0", "", "KlingAI", 1139, 16, "2026-10-15", 12.6, 0, 3, 9],
  ["MiniMax H3", "768p", "MiniMax", 1135, 13, "2026-07-30", 4.8, 1, 4, 9],
  ["Dreamina Seedance 2.5 Flash", "720p", "ByteDance", 1135, 16, "2026-11-12", 9, 0, 3, 10],
  ["SkyReels V4", "", "Skywork AI", 1123, 14, "2026-03-18", 21, 0, 7, 14],
  ["HeyGen Video 1", "", "HeyGen", 1123, 13, "2026-10-13", 2.4, 0, 8, 14],
  ["Hyperflow H3", "", "Video Rebirth", 1120, 13, "2026-09-17", 9, 1, 8, 15],
  ["P-Video-2-Pro", "", "Pruna AI", 1118, 14, "2026-09-17", 5.7, 0, 9, 15],
  ["MiniMax H3 Max", "", "Fal", 1117, 13, "2026-08-26", 9.6, 0, 9, 15],
  ["Pika H3 Flex", "", "Pika Art", 1116, 14, "2026-10-29", 2.1, 1, 9, 15],
  ["Wan 3.0", "", "Alibaba", 1110, 13, "2026-08-19", 12, 0, 11, 16],
  ["HiDream-O1-Video-1.0", "", "HiDream", 1100, 13, "2026-08-28", 5.8, 0, 15, 17],
  ["Agnes-Video-2.5", "", "Sapiens AI", 1100, 14, "2026-08-22", 2.4, 0, 15, 18],
  ["Gemini Omni Flash 1.2", "", "Google", 1086, 14, "2026-11-05", 6.26, 0, 17, 18],
  ["FLUX 3", "", "Black Forest Labs", 1070, 13, "2026-07-23", 14.4, 0, 19, 20],
  ["FLUX 3 Max", "", "Fal", 1065, 13, "2026-10-19", 8.7, 0, 19, 21],
  ["PixVerse V6 Max", "", "PixVerse", 1052, 16, "2026-10-22", 7.47, 0, 20, 23],
  ["Grok Imagine Video 1.5", "", "SpaceXAI", 1047, 13, "2026-05-30", 15, 0, 21, 23],
  ["Gemini Omni Flash 1.1", "", "Google", 1043, 13, "2026-08-28", 9.12, 0, 21, 24],
  ["HappyHorse-1.1", "", "Alibaba", 1034, 13, "2026-06-22", 10.8, 0, 23, 25],
  ["Vidu Q4 Preview", "", "Vidu", 1028, 13, "2026-10-07", 5.04, 0, 24, 26],
  ["HappyHorse-1.0", "", "Alibaba", 1017, 14, "2026-04-07", 14.4, 0, 25, 27],
  ["Kling 3.0 Omni 1080p", "Pro", "KlingAI", 1003, 14, "2026-02-04", 8.4, 0, 26, 29],
  ["Kling 3.0 1080p", "Pro", "KlingAI", 1000, 0, "2026-02-04", 10.08, 0, 27, 29],
  ["Grok Imagine Video 1.5 Lite", "", "SpaceXAI", 994, 14, "2026-08-26", 8.4, 0, 27, 29],
  ["MAGI-2 Preview", "", "Sand.ai", 967, 15, "2026-09-12", null, 0, 30, 30],
  ["Veo 3.1", "", "Google", 951, 14, "2026-01-30", 24, 0, 31, 32],
  ["PixVerse V6", "", "PixVerse", 933, 16, "2026-03-23", 6.13, 0, 31, 35],
  ["Veo 3.1 Fast", "", "Google", 933, 14, "2026-01-30", 7.2, 0, 32, 35],
  ["Veo 3.1 Lite", "", "Google", 932, 14, "2026-03-31", 4.8, 0, 32, 35],
  ["Vidu Q3 Pro", "", "Vidu", 928, 14, "2026-01-30", 7.2, 0, 32, 36],
  ["LTX-2.5 Fast", "", "Lightricks", 914, 14, "2026-08-11", 7.8, 1, 35, 37],
  ["LTX-2.5 Pro", "", "Lightricks", 912, 14, "2026-08-11", 10.2, 1, 35, 38],
  ["Vidu Q3 Turbo", "", "Vidu", 899, 15, "2026-02-09", 3.9, 0, 37, 38],
  ["LTX-2.3 Pro", "", "Lightricks", 838, 15, "2026-03-05", 4.8, 1, 39, 40],
  ["LTX-2.3 Fast", "", "Lightricks", 832, 15, "2026-03-05", 3.6, 1, 39, 40],
];

/* the same, judged without sound */
const VIDEO_SILENT: readonly EloRow[] = [
  ["MAGI-2", "", "Sand.ai", 1153, 14, "2026-11-24", 4.8, 0, 1, 2],
  ["Utopai X", "", "Utopai Studios", 1147, 15, "2026-09-30", null, 0, 1, 3],
  ["Kling 4.0", "", "KlingAI", 1132, 16, "2026-10-15", 12.6, 0, 2, 8],
  ["Dreamina Seedance 2.5", "", "ByteDance", 1128, 15, "2026-07-31", 34.12, 0, 3, 9],
  ["Hyperflow H3", "", "Video Rebirth", 1125, 15, "2026-09-17", 9, 1, 3, 10],
  ["MiniMax H3 Max", "", "Fal", 1123, 15, "2026-08-26", 9.6, 0, 3, 11],
  ["Bach 1.0 Pro", "", "Video Rebirth", 1123, 15, "2026-09-29", 7.2, 0, 3, 10],
  ["Boreal-H3", "", "Creatify", 1117, 17, "2026-10-07", 2.42, 0, 4, 13],
  ["SkyReels V4", "", "Skywork AI", 1115, 14, "2026-03-18", 21, 0, 6, 14],
  ["Agnes-Video-2.5", "", "Sapiens AI", 1113, 15, "2026-08-22", 2.4, 0, 6, 14],
  ["Dreamina Seedance 2.5 Flash", "720p", "ByteDance", 1111, 16, "2026-11-12", 9, 0, 6, 15],
  ["MiniMax H3", "768p", "MiniMax", 1108, 15, "2026-07-30", 4.8, 1, 7, 15],
  ["P-Video-2-Pro", "", "Pruna AI", 1107, 15, "2026-09-17", 5.7, 0, 8, 15],
  ["HeyGen Video 1", "", "HeyGen", 1106, 14, "2026-10-13", 2.4, 0, 9, 15],
  ["Pika H3 Flex", "", "Pika Art", 1096, 14, "2026-10-29", 2.1, 1, 13, 18],
  ["Dreamina Seedance 2.0", "", "ByteDance", 1092, 15, "2026-03-18", 22.45, 0, 14, 18],
  ["HiDream-O1-Video-1.0", "", "HiDream", 1088, 15, "2026-08-28", 5.8, 0, 15, 18],
  ["Wan 3.0", "", "Alibaba", 1086, 15, "2026-08-19", 12, 0, 15, 18],
  ["PixVerse V6 Max", "", "PixVerse", 1055, 16, "2026-10-22", 5.87, 0, 19, 22],
  ["Gemini Omni Flash 1.2", "", "Google", 1050, 16, "2026-11-05", 6.26, 0, 19, 23],
  ["FLUX 3 Max", "", "Fal", 1047, 15, "2026-10-19", 8.7, 0, 19, 23],
  ["Grok Imagine Video 1.5", "", "SpaceXAI", 1045, 15, "2026-05-30", 15, 0, 19, 23],
  ["FLUX 3", "", "Black Forest Labs", 1038, 15, "2026-07-23", 14.4, 0, 21, 23],
  ["HappyHorse-1.1", "", "Alibaba", 1021, 15, "2026-06-22", 10.8, 0, 24, 27],
  ["Gemini Omni Flash 1.1", "", "Google", 1017, 15, "2026-08-28", 9.12, 0, 24, 27],
  ["HappyHorse-1.0", "", "Alibaba", 1012, 15, "2026-04-07", 14.4, 0, 24, 28],
  ["Kling 3.0 Omni 1080p", "Pro", "KlingAI", 1010, 15, "2026-02-04", 6.72, 0, 24, 28],
  ["Kling 3.0 1080p", "Pro", "KlingAI", 1000, 0, "2026-02-04", 6.72, 0, 26, 30],
  ["Grok Imagine Video 1.5 Lite", "", "SpaceXAI", 994, 15, "2026-08-26", 8.4, 0, 28, 30],
  ["Vidu Q4 Preview", "", "Vidu", 991, 14, "2026-10-07", 5.04, 0, 28, 31],
  ["MAGI-2 Preview", "", "Sand.ai", 978, 15, "2026-09-12", null, 0, 30, 31],
  ["Veo 3.1", "", "Google", 944, 15, "2026-01-30", 12, 0, 32, 33],
  ["PixVerse V6", "", "PixVerse", 941, 16, "2026-03-23", 4.8, 0, 32, 34],
  ["Veo 3.1 Fast", "", "Google", 924, 15, "2026-01-30", 6, 0, 33, 36],
  ["Vidu Q3 Turbo", "", "Vidu", 919, 15, "2026-02-09", 3.9, 0, 34, 37],
  ["Veo 3.1 Lite", "", "Google", 915, 15, "2026-03-31", 3, 0, 34, 38],
  ["LTX-2.5 Fast", "", "Lightricks", 909, 15, "2026-08-11", 7.8, 1, 35, 39],
  ["Vidu Q3 Pro", "", "Vidu", 906, 15, "2026-01-30", 7.2, 0, 36, 40],
  ["LTX-2.5 Pro", "", "Lightricks", 898, 15, "2026-08-11", 10.2, 1, 37, 40],
  ["Runway Gen-4.5", "720p", "Runway", 893, 15, "2025-12-01", 7.2, 0, 38, 40],
  ["Kling O1 Pro", "January", "KlingAI", 869, 16, "2026-01-13", 6.72, 0, 41, 41],
  ["Pika 2.5", "", "Pika Art", 837, 16, "2025-11-22", 3.6, 0, 42, 43],
  ["LTX-2.3 Fast", "", "Lightricks", 817, 16, "2026-03-05", 3.6, 1, 43, 45],
  ["Ray 3.2", "", "Luma Labs", 816, 18, "2026-06-09", 21.6, 0, 43, 45],
  ["LTX-2.3 Pro", "", "Lightricks", 812, 16, "2026-03-05", 4.8, 1, 43, 45],
];

/* [name, setting, maker, Elo, ± (95%), released, $ ten thousand characters, open weights, rank from, rank to] */
const SPEECH: readonly EloRow[] = [
  ["Qwen-Audio-3.1-TTS-Plus", "", "Alibaba", 1351, 19, "2026-09-24", 0.2759, 0, 0, 0],
  ["Eleven v4 Turbo", "", "ElevenLabs", 1344, 14, "2026-09-28", 0.4, 0, 0, 0],
  ["Eleven v4", "", "ElevenLabs", 1341, 14, "2026-09-28", 0.8, 0, 0, 0],
  ["StepAudio 3 TTS", "", "StepFun", 1309, 16, "2026-11-19", 0.14, 0, 0, 0],
  ["Simba 3.5", "", "SpeechifyAI", 1298, 15, "2026-11-03", 0.0658, 0, 0, 0],
  ["Sonic 3.6", "", "Cartesia", 1297, 12, "2026-08-17", 0.49, 0, 0, 0],
  ["Gemini 3.8 Flash TTS", "", "Google", 1286, 12, "2026-09-23", 0.1649, 0, 0, 0],
  ["Fish Audio Drama 3", "", "Fish Audio", 1280, 15, "2026-10-29", 0.15, 1, 0, 0],
  ["Lightning V3.1 Pro", "Oct 2026", "Smallest.ai", 1280, 14, "2026-10-28", 0.195, 0, 0, 0],
  ["Realtime TTS-2", "", "Inworld", 1273, 12, "2026-08-31", 0.2083, 0, 0, 0],
  ["Gemini 3.8 Flash-Lite TTS", "", "Google", 1266, 12, "2026-09-23", 0.1103, 0, 0, 0],
  ["Qwen-Audio-3.0-TTS-Plus", "", "Alibaba", 1262, 12, "2026-09-15", 0.1931, 0, 0, 0],
  ["Simba 3.2", "", "SpeechifyAI", 1257, 11, "2026-07-01", 0.0658, 0, 0, 0],
  ["Fish Audio Drama 3 Preview", "", "Fish Audio", 1241, 12, "2026-10-14", 0.15, 1, 0, 0],
  ["Breeze TTS 2", "", "BreezeBlue", 1231, 12, "2026-08-23", 0.34, 1, 0, 0],
  ["v3 Conversational", "", "ElevenLabs", 1220, 11, "2026-08-19", 0.5, 0, 0, 0],
  ["Gemini 3.1 Flash TTS", "", "Google", 1219, 10, "2026-04-15", 0.1831, 0, 0, 0],
  ["Realtime TTS-2 Flash", "", "Inworld", 1217, 11, "2026-08-25", 0.1042, 0, 0, 0],
  ["StepAudio 2.5 TTS", "Aug 2026", "StepFun", 1216, 12, "2026-08-26", 0.85, 0, 0, 0],
  ["Voxtral 3 TTS", "", "Mistral", 1212, 13, "2026-10-20", 0.13, 0, 0, 0],
  ["AssemblyAI-TTS-1", "", "AssemblyAI", 1207, 14, "2026-10-28", 0.15, 0, 0, 0],
  ["Sonic 3.5", "", "Cartesia", 1196, 10, "2026-05-04", 0.49, 0, 0, 0],
  ["Eleven v3", "", "ElevenLabs", 1195, 10, "2026-02-02", 1, 0, 0, 0],
  ["Luna TTS", "", "VUI Labs", 1189, 11, "2026-06-18", 0.15, 0, 0, 0],
  ["Soniox TTS Real-Time v2", "", "Soniox", 1181, 10, "2026-08-12", 0.1423, 0, 0, 0],
  ["StepAudio 2.5 TTS", "", "StepFun", 1181, 20, "2026-04-30", 0.85, 0, 0, 0],
  ["Fish Audio S2.1 Pro", "Oct 2026", "Fish Audio", 1179, 12, "2026-10-14", 0.15, 0, 0, 0],
  ["Ming-3.0-tts", "", "Ant Group", 1179, 12, "2026-10-19", null, 1, 0, 0],
  ["Gradium TTS", "Oct 2026", "Gradium", 1175, 13, "2026-09-30", 0.4778, 0, 0, 0],
  ["Gradium TTS", "Sep 2026", "Gradium", 1173, 12, "2026-09-22", 0.4778, 0, 0, 0],
  ["Speech 2.8 HD", "", "MiniMax", 1173, 10, "2026-02-14", 1, 0, 0, 0],
  ["SpaceXAI TTS", "", "SpaceXAI", 1163, 12, "2026-03-16", 0.15, 0, 0, 0],
  ["Falcon 2", "", "Murf AI", 1160, 11, "2026-07-21", 0.1, 0, 0, 0],
  ["Gradium TTS", "Aug 2026", "Gradium", 1154, 11, "2026-08-31", 0.4778, 0, 0, 0],
  ["Azure HD 2.5", "", "Microsoft", 1153, 11, "2026-03-30", 0.22, 0, 0, 0],
  ["Falcon 2.1", "", "Murf AI", 1153, 14, "2026-10-28", 0.1, 0, 0, 0],
  ["Speech 2.8 Turbo", "", "MiniMax", 1151, 10, "2026-02-14", 0.6, 0, 0, 0],
  ["Async Flash v1.5", "", "async", 1138, 11, "2026-05-25", 0.101, 0, 0, 0],
  ["Step TTS 2", "Mar 2026", "StepFun", 1136, 11, "2026-02-12", 0.4, 0, 0, 0],
  ["Async Pro v1.0", "", "async", 1134, 11, "2026-05-25", 0.202, 0, 0, 0],
  ["Speech 2.6 HD", "", "MiniMax", 1126, 10, "2025-10-30", 1, 0, 0, 0],
  ["Speech 2.6 Turbo", "", "MiniMax", 1126, 10, "2025-10-30", 0.6, 0, 0, 0],
  ["Coda v2", "", "Rime", 1119, 13, "2026-10-22", 0.5, 0, 0, 0],
  ["Simba 3.0", "", "SpeechifyAI", 1113, 11, "2026-02-19", 0.0658, 0, 0, 0],
  ["Chatterbox HD", "", "Resemble AI", 1112, 11, "2025-05-28", 0.4, 0, 0, 0],
  ["TTS-1 HD", "", "OpenAI", 1109, 11, "2023-11-06", 0.3, 0, 0, 0],
  ["Fish Audio S2 Pro", "", "Fish Audio", 1105, 11, "2026-03-10", 0.15, 1, 0, 0],
  ["Speech-02-HD", "", "MiniMax", 1105, 10, "2025-03-31", 1, 0, 0, 0],
  ["Step Audio EditX", "Mar 2026", "StepFun", 1101, 11, "2026-02-12", null, 1, 0, 0],
  ["Turbo v2.5", "", "ElevenLabs", 1095, 10, "2024-07-19", 0.5, 0, 0, 0],
  ["Voxtral TTS", "", "Mistral", 1094, 11, "2026-03-26", 0.16, 1, 0, 0],
  ["OpenAudio S1", "", "Fish Audio", 1092, 11, "2025-06-03", 0.15, 0, 0, 0],
  ["Multilingual v2", "", "ElevenLabs", 1091, 10, "2023-08-22", 1, 0, 0, 0],
  ["Speech 2.6", "", "Hithink", 1089, 11, "2026-07-05", null, 0, 0, 0],
  ["Speech-02-Turbo", "", "MiniMax", 1089, 11, "2025-03-31", 0.6, 0, 0, 0],
  ["TTS-1", "", "OpenAI", 1087, 10, "2023-11-06", 0.15, 0, 0, 0],
  ["Gemini 2.5 Flash Lite TTS", "", "Google", 1084, 11, "2025-12-10", 0.0915, 0, 0, 0],
  ["Gemini 2.5 Flash TTS", "Dec 2025", "Google", 1076, 11, "2025-12-10", 0.0915, 0, 0, 0],
  ["Flash v2.5", "", "ElevenLabs", 1075, 10, "2024-12-18", 0.5, 0, 0, 0],
  ["Studio", "", "Google", 1075, 11, "2023-02-08", 1.6, 0, 0, 0],
  ["T2A-01-HD", "", "MiniMax", 1072, 10, "2025-01-15", 0.5, 0, 0, 0],
  ["GPT-Realtime-2", "", "OpenAI", 1071, 11, "2026-05-07", 1.9156, 0, 0, 0],
  ["Journey", "", "Google", 1068, 12, "2023-12-23", 1.6, 0, 0, 0],
  ["Sonic 3", "", "Cartesia", 1065, 11, "2025-10-29", 0.49, 0, 0, 0],
  ["Magpie-Multilingual 357M", "Feb 2026", "NVIDIA", 1064, 11, "2026-02-27", null, 1, 0, 0],
  ["Chirp 3: HD", "", "Google", 1063, 11, "2025-03-12", 0.3, 0, 0, 0],
  ["Polly Generative", "", "Amazon", 1063, 11, "2024-05-08", 0.3, 0, 0, 0],
  ["Kokoro 82M v1.0", "", "Kokoro", 1061, 10, "2025-01-27", 0.0065, 1, 0, 0],
  ["Octave 2", "", "Hume AI", 1061, 11, "2025-10-01", 0.875, 0, 0, 0],
  ["Maya 2 Flash", "", "Maya Research", 1060, 12, "2026-07-17", null, 0, 0, 0],
  ["Coda", "", "Rime", 1053, 11, "2026-05-19", 0.5, 0, 0, 0],
  ["Flux TTS", "", "Deepgram", 1052, 12, "2026-08-12", 0.45, 0, 0, 0],
  ["Maya 2 Global", "", "Maya Research", 1050, 12, "2026-07-17", null, 0, 0, 0],
  ["Maya1", "", "Maya Research", 1050, 11, "2025-06-25", null, 1, 0, 0],
  ["MiMo-V2.5-TTS", "", "Xiaomi", 1050, 12, null, null, 0, 0, 0],
  ["Async Flash v1.0", "", "async", 1045, 11, "2025-07-08", 0.101, 0, 0, 0],
  ["Octave TTS", "", "Hume AI", 1039, 11, "2025-02-26", 0.875, 0, 0, 0],
  ["Gemini 2.5 Pro", "Dec 2025", "Google", 1038, 12, "2025-12-10", 0.1831, 0, 0, 0],
  ["Bland Speech v3", "", "Bland AI", 1036, 12, "2026-08-05", 0.4, 0, 0, 0],
  ["Azure Neural", "", "Microsoft", 1034, 20, "2018-09-24", 0.15, 0, 0, 0],
  ["Higgs Audio V3 TTS", "", "Boson AI", 1034, 12, "2026-06-04", 0.15, 1, 0, 0],
  ["Lightning v3.1", "", "Smallest.ai", 1029, 12, "2026-03-24", 0.25, 0, 0, 0],
  ["Polly Long-Form", "", "Amazon", 1029, 13, "2023-11-16", 1, 0, 0, 0],
  ["T2A-01-Turbo", "", "MiniMax", 1028, 11, "2025-01-20", 0.3, 0, 0, 0],
  ["MAI-Voice-1", "", "Microsoft", 1026, 12, "2026-04-02", null, 0, 0, 0],
  ["Chatterbox", "", "Resemble AI", 1023, 11, "2025-05-28", 0.25, 1, 0, 0],
  ["Raon SpeechLM", "", "Krafton", 1008, 12, "2026-04-08", null, 0, 0, 0],
  ["Zonos-v0.1", "", "Zyphra", 1000, 0, "2025-02-10", 0.2, 1, 0, 0],
  ["Murf Speech Gen 2", "", "Murf AI", 988, 12, "2024-07-23", 1, 0, 0, 0],
  ["OpenVoice v2", "", "OpenVoice", 957, 13, "2024-04-01", 0.0833, 1, 0, 0],
  ["VibeVoice 1.5B", "", "Microsoft", 955, 14, "2025-08-26", null, 1, 0, 0],
  ["Qwen3 TTS Flash", "", "Alibaba", 943, 14, "2025-09-22", 0.1103, 0, 0, 0],
  ["Kugel 3", "", "KugelAudio", 932, 13, "2026-06-06", null, 0, 0, 0],
  ["Qwen3 TTS", "", "Alibaba", 932, 13, "2026-01-22", 0.1379, 0, 0, 0],
  ["XTTS v2", "", "Coqui", 918, 15, "2023-11-08", 0.4044, 1, 0, 0],
  ["WaveNet", "", "Google", 917, 12, "2016-09-08", 0.04, 0, 0, 0],
  ["Mist V2", "", "Rime", 904, 15, "2025-03-06", 0.3113, 0, 0, 0],
  ["Polly Neural", "", "Amazon", 895, 14, "2019-07-30", 0.16, 0, 0, 0],
  ["Neural2", "", "Google", 892, 12, "2022-06-27", 0.16, 0, 0, 0],
  ["StyleTTS 2", "", "StyleTTS", 888, 15, "2023-06-13", 0.0282, 1, 0, 0],
  ["Standard", "", "Google", 887, 13, "2018-08-28", 0.04, 0, 0, 0],
  ["MetaVoice v1", "", "MetaVoice", 845, 18, "2024-02-06", 1.2397, 1, 0, 0],
  ["Polly Standard", "", "Amazon", 831, 16, "2016-11-30", 0.04, 0, 0, 0],
];

/* [name, setting, maker, Elo, ± (95%), released, (no price), open weights, rank from, rank to] */
const MUSIC_VOCALS: readonly EloRow[] = [
  ["ACE Music v1", "", "ACE Studio", 1161, 19, null, null, 0, 1, 2],
  ["Suno v6", "", "Suno", 1144, 17, "2026-09-09", null, 0, 1, 3],
  ["Suno v6-mini", "", "Suno", 1138, 17, "2026-09-09", null, 0, 2, 3],
  ["Mureka V9.5", "", "Mureka", 1108, 17, "2026-08-31", null, 0, 4, 5],
  ["Migu Music v1.0", "", "Migu", 1092, 20, "2026-11-25", null, 0, 4, 5],
  ["Mureka V9", "", "Mureka", 1061, 17, "2026-03-27", null, 0, 6, 8],
  ["Lyria 3.5", "", "Google", 1053, 17, "2026-07-29", null, 0, 6, 8],
  ["Lyria 3 Pro", "", "Google", 1050, 16, "2026-03-25", null, 0, 6, 8],
  ["Eleven Music v2.5", "", "ElevenLabs", 1021, 16, "2026-09-11", null, 0, 9, 10],
  ["Eleven Music v2", "", "ElevenLabs", 1007, 17, "2026-05-27", null, 0, 9, 13],
  ["Eleven Music", "", "ElevenLabs", 1002, 17, "2025-08-05", null, 0, 10, 14],
  ["MiniMax Music 3.0", "", "MiniMax", 1000, 0, "2026-08-13", null, 0, 10, 14],
  ["MiniMax Music 2.6", "", "MiniMax", 996, 17, "2026-04-10", null, 0, 10, 14],
  ["MiniMax Music 2.5+", "", "MiniMax", 991, 16, "2026-03-04", null, 0, 11, 14],
  ["Melodia v3", "", "Sonauto", 968, 17, null, null, 0, 15, 15],
];

/* the same, instrumental */
const MUSIC_INSTRUMENTAL: readonly EloRow[] = [
  ["Suno v6", "", "Suno", 1148, 22, "2026-09-09", null, 0, 1, 1],
  ["Suno v6-mini", "", "Suno", 1114, 21, "2026-09-09", null, 0, 2, 2],
  ["Mureka V9.5", "", "Mureka", 1084, 21, "2026-08-31", null, 0, 3, 6],
  ["Mureka V9", "", "Mureka", 1083, 21, "2026-03-27", null, 0, 3, 6],
  ["Lyria 3 Pro", "", "Google", 1080, 21, "2026-03-25", null, 0, 3, 6],
  ["Lyria 3.5", "", "Google", 1078, 21, "2026-07-29", null, 0, 3, 6],
  ["Eleven Music", "", "ElevenLabs", 1021, 21, "2025-08-05", null, 0, 7, 11],
  ["Stable Audio 3 Large", "", "Stability AI", 1014, 21, "2026-05-20", null, 0, 7, 12],
  ["Eleven Music v2", "", "ElevenLabs", 1011, 21, "2026-05-27", null, 0, 7, 13],
  ["MiniMax Music 2.5+", "", "MiniMax", 1007, 21, "2026-03-04", null, 0, 7, 14],
  ["Eleven Music v2.5", "", "ElevenLabs", 1001, 21, "2026-09-11", null, 0, 8, 15],
  ["MiniMax Music 2.6", "", "MiniMax", 1001, 21, "2026-04-10", null, 0, 8, 15],
  ["MiniMax Music 3.0", "", "MiniMax", 1000, 0, "2026-08-13", null, 0, 8, 15],
  ["Stable Audio 3 Medium", "", "Stability AI", 996, 21, "2026-05-20", null, 0, 9, 16],
  ["Melodia v3", "", "Sonauto", 986, 21, null, null, 0, 12, 16],
  ["Stable Audio 2.5", "", "Stability AI", 984, 21, "2025-09-10", null, 0, 12, 16],
  ["Stable Audio 3 Small", "", "Stability AI", 946, 21, "2026-05-20", null, 0, 17, 18],
  ["Lyria 2", "", "Google", 926, 22, "2025-04-05", null, 0, 17, 18],
  ["MusicGen", "", "Meta", 868, 23, "2023-06-05", null, 0, 19, 19],
];

/* [name, setting, maker, word error rate (%), $ an hour of audio, speed (seconds of audio a second), released, open weights] */
const TRANSCRIBE: readonly WerRow[] = [
  ["Fun-Realtime-ASR-preview", "", "Alibaba", 1.73, null, null, null, 0],
  ["Scribe v3", "", "ElevenLabs", 1.95, 0.19998, 54.2, "2026-11-10", 0],
  ["Xing Audio ASR", "", "China Telecom AI", 2, 0.0906, 7.5, "2026-11-15", 0],
  ["MAI-Transcribe-2", "", "Microsoft", 2.04, 0.1002, 348.8, "2026-09-03", 0],
  ["Zoom Scribe V2.1 Pro", "", "Zoom", 2.06, 0.34998, 187.9, null, 0],
  ["Voxtral Small Transcribe 3", "", "Mistral", 2.09, 0.24, 77.8, "2026-10-20", 0],
  ["Scribe v2", "", "ElevenLabs", 2.18, 0.2202, 100.8, "2026-01-09", 0],
  ["Voxtral Mini Transcribe 3", "", "Mistral", 2.22, 0.21, 89.5, "2026-10-20", 0],
  ["SOV-Transcribe-1", "", "Salesforce", 2.28, null, null, null, 1],
  ["Grok Voice Transcribe 2.0", "", "SpaceXAI", 2.29, 0.1002, 169.7, "2026-09-18", 0],
  ["MAI-Transcribe-1.5", "", "Microsoft", 2.38, 0.36, 79, "2026-06-02", 0],
  ["StepAudio 3 ASR", "", "StepFun", 2.5, 0.40002, 86, "2026-09-14", 0],
  ["STT 3.7", "", "AssemblyAI", 2.51, 0.21, 109.7, "2026-11-18", 0],
  ["Gemini 3.5 Transcribe", "", "Google", 2.6, 0.3, 109.9, "2026-08-26", 0],
  ["Rumble-2", "", "Reson8", 2.68, 1.33524, 304.7, "2026-11-10", 0],
  ["Zoom Scribe V2 Pro", "", "Zoom", 2.75, 0.34998, 128.4, null, 0],
  ["Voxtral Small", "", "Mistral", 2.77, 0.24, 61.8, "2025-07-15", 1],
  ["Nemotron 3.5 Transcribe", "", "NVIDIA", 2.81, null, null, null, 1],
  ["Gemini 3.1 Pro Preview", "High", "Google", 2.82, 1.089, 9.7, "2026-02-19", 0],
  ["Azure AI Speech LLM 09-2026", "", "Microsoft", 2.83, null, null, null, 0],
  ["Gemini 2.5 Pro", "", "Google", 2.86, 0.52128, 18.2, "2025-06-17", 0],
  ["Gemini 3 Flash", "High", "Google", 2.93, 0.25044, 20.3, "2025-12-17", 0],
  ["Soniox v6 Async", "", "Soniox", 2.96, null, null, null, 0],
  ["Universal-3.5 Pro", "", "AssemblyAI", 2.99, 0.21, 105.3, "2026-06-23", 0],
  ["Yoob ASR Pro v1", "", "Yoob", 3.04, null, null, null, 0],
  ["Universal-3 Pro", "", "AssemblyAI", 3.12, 0.21, 101.2, "2026-02-04", 0],
  ["Solaria-3", "", "Gladia", 3.23, 0.1788, 91.1, "2026-06-10", 0],
  ["GPT Transcribe", "", "OpenAI", 3.31, 0.27, 53, null, 0],
  ["Smallest AI Pulse", "", "Smallest.ai", 3.33, 0.18, 241.1, "2026-02-18", 0],
  ["Resonant-1", "", "Reson8", 3.39, 1.3398, 357.9, null, 0],
  ["Smallest AI Pulse Pro", "", "Smallest.ai", 3.41, 0.24, 294.2, "2026-01-01", 0],
  ["Gemini 3.1 Flash-Lite Preview", "Minimal", "Google", 3.43, 0.06624, 96.5, null, 0],
  ["Inkling", "", "Thinking Machines", 3.47, null, null, null, 1],
  ["Qwen3.5 Omni Plus Realtime", "", "Alibaba", 3.55, null, null, null, 0],
  ["Gemini 3.1 Pro Preview", "Low", "Google", 3.58, 0.4632, 52.6, "2026-02-19", 0],
  ["Voxtral Mini Transcribe 2", "", "Mistral", 3.59, 0.18, 107.5, "2026-02-04", 0],
  ["Soniox v5 Async", "", "Soniox", 3.81, 0.0996, 68.3, "2026-06-11", 0],
  ["Universal", "", "AssemblyAI", 3.82, 0.15, 98.9, "2024-10-30", 0],
  ["Voxtral Mini Transcribe", "", "Mistral", 3.84, 0.06, 52.1, "2025-07-15", 1],
  ["Inworld STT 1", "", "Inworld", 3.93, 0.15, 143.4, null, 0],
  ["GPT-4o Transcribe", "", "OpenAI", 3.96, 0.36, 40, "2025-03-20", 0],
  ["Speechmatics Enhanced", "", "Speechmatics", 4.05, 0.75, 69.2, "2023-03-07", 0],
  ["Whisper Large v2", "", "OpenAI", 4.06, 0.36, 33, "2022-12-08", 1],
  ["Whisper Large v3", "", "OpenAI", 4.07, 0.069, 119.6, "2023-11-06", 1],
  ["Solaria-1", "", "Gladia", 4.07, 0.3012, 94.4, "2025-04-02", 0],
  ["Qwen3 ASR Flash", "", "Alibaba", 4.09, null, null, null, 1],
  ["Amazon Transcribe", "", "Amazon", 4.12, 0.36, 34.9, "2023-11-26", 0],
  ["Yoob ASR Turbo v1", "", "Yoob", 4.13, null, null, null, 0],
  ["Modulate STT Batch English VFast", "", "Modulate", 4.23, 0.02502, 37.6, null, 0],
  ["Canary Qwen 2.5B", "", "NVIDIA", 4.27, 0.0444, 6.8, "2025-07-17", 1],
  ["Chirp 3", "", "Google", 4.32, 0.96, 31.5, "2025-03-17", 0],
  ["GPT-4o Mini Transcribe", "", "OpenAI", 4.47, 0.18, 72.5, "2025-03-20", 0],
  ["Parakeet TDT 0.6B V3", "", "NVIDIA", 4.55, 0.09, 596.6, "2025-08-14", 1],
  ["Cohere Transcribe", "03-2026", "Cohere", 4.57, 0, 222.4, "2026-03-01", 1],
  ["Rime STT", "", "Rime", 4.58, null, null, null, 0],
  ["Whisper Large v3 Turbo", "", "OpenAI", 4.62, 0.04002, 415, "2024-10-01", 1],
  ["StepAudio 2.5 ASR", "", "StepFun", 4.67, 0.02202, 133.4, "2026-04-22", 0],
  ["Nova 2 Pro", "", "Amazon", 4.86, 0.186, 24, "2025-12-02", 0],
  ["Melia", "", "Speechmatics", 4.87, 0.24, 207.2, "2026-06-16", 0],
  ["Speechmatics Standard", "", "Speechmatics", 5.12, 0.45, 100.9, "2023-03-07", 0],
  ["Gemini 2.5 Flash", "", "Google", 5.14, 0.15042, 66.7, "2025-06-17", 0],
  ["Gemini 2.5 Lite", "", "Google", 5.17, 0.04002, 82.8, "2025-07-22", 0],
  ["Nova-3", "", "Deepgram", 5.18, 0.258, 676.8, "2025-02-12", 0],
  ["Parakeet RNNT 1.1B", "", "NVIDIA", 5.42, null, null, null, 1],
  ["Chirp 2", "", "Google", 5.76, null, null, null, 0],
  ["Rev AI", "", "Rev AI", 5.92, 0.1998, 41.1, "2022-01-14", 0],
  ["Raon Speech", "", "Krafton", 5.96, null, null, null, 1],
  ["Parakeet TDT 0.6B V2", "", "NVIDIA", 6.43, 0, 151.6, "2025-05-01", 1],
  ["Gradium Speech-to-Text", "", "Gradium", 6.79, 0.78, 4.3, "2025-12-02", 0],
  ["Conv 2.0", "", "Lokutor", 7.49, null, null, null, 0],
  ["Gemma 4 12B", "", "Google", 8.77, null, null, null, 1],
  ["Qwen3.5 Omni Flash", "", "Alibaba", 13.52, 0.0906, 88.4, "2026-03-30", 0],
  ["Cloud Speech-To-Text", "Chirp", "Google", 31.21, 0.96, 14.4, "2023-05-01", 0],
];

/** The agents OpenFilm runs (Settings → Agents), by the name the board gives each. */
const OPENFILM_AGENTS: Readonly<Record<string, string>> = {
  'Antigravity CLI': 'antigravity', 'Claude Code': 'claude', Codex: 'codex', 'DeepSeek Harness': 'deepseek', 'Devin CLI': 'devin',
  'GitHub Copilot': 'copilot', 'Grok Build': 'grok', 'Kimi Code CLI': 'kimi', 'Muse Code': 'muse', OpenCode: 'opencode', 'Qwen Code': 'qwen',
};

/** Each row its own key (a model can be on a board at more than one setting, or in more than one agent). */
function keyed(rows: BoardRow[]): BoardRow[] {
  const seen = new Set<string>();
  for (const row of rows) {
    let key = [row.agent?.name, row.name, row.variant].filter(Boolean).join(' · ');
    for (let n = 2; seen.has(key); n += 1) key = `${key} (${n})`;
    seen.add(key);
    row.key = key;
  }
  return rows;
}

const web = (rows: readonly WebRow[]) => keyed(rows.map(([name, variant, maker, score, ci, cost, input, output, open, from, to]) => ({
  key: '', name, variant, maker, score, ...(ci ? { ci } : {}), ...(from ? { ranks: [from, to] as const } : {}), price: cost, open: open === 1,
  /* the board's own blend: output weighs three times input, as Arena quotes it */
  extra: input != null && output != null ? (input + 3 * output) / 4 : null, ...(input != null || output != null ? { io: [input, output] as const } : {}),
})));
const agents = (rows: readonly AgentRow[]) => keyed(rows.map(([agent, agentMaker, name, variant, maker, index, cost, minutes]) => ({
  key: '', name, variant, maker, agent: { name: agent, maker: agentMaker, id: OPENFILM_AGENTS[agent] ?? null }, score: index, price: cost, extra: minutes,
})));
const elo = (rows: readonly EloRow[]) => keyed(rows.map(([name, variant, maker, score, ci, released, price, open, from, to]) => ({
  key: '', name, variant, maker, score, ...(ci ? { ci } : {}), ...(from ? { ranks: [from, to] as const } : {}), price, released, open: open === 1,
})));
const wer = (rows: readonly WerRow[]) => keyed(rows.map(([name, variant, maker, score, price, speed, released, open]) => ({
  key: '', name, variant, maker, score, price, extra: speed, released, open: open === 1,
})));

const AA = 'Artificial Analysis' as const;
const READ = '2026-11-29';

export const BOARDS: readonly Board[] = [
  { key: 'webdev', metric: 'elo', unit: 'task', unpriced: 'noData', extra: 'tokenPrice', source: { name: 'Arena', url: 'https://arena.ai/leaderboard/code/webdev', date: '2026-11-23', votes: 1_047_754 }, views: [{ key: 'all', rows: web(WEBDEV) }] },
  { key: 'agents', metric: 'index', unit: 'task', extra: 'minutes', source: { name: AA, url: 'https://artificialanalysis.ai/agents/coding-agents', date: READ }, views: [{ key: 'all', rows: agents(AGENTS) }] },
  { key: 'image', metric: 'elo', unit: 'image', source: { name: AA, url: 'https://artificialanalysis.ai/image/leaderboard/text-to-image', date: READ }, views: [{ key: 'all', rows: elo(IMAGE) }] },
  { key: 'video', metric: 'elo', unit: 'minute', source: { name: AA, url: 'https://artificialanalysis.ai/video/leaderboard/image-to-video', date: READ }, views: [{ key: 'audio', rows: elo(VIDEO_AUDIO) }, { key: 'silent', rows: elo(VIDEO_SILENT) }] },
  { key: 'speech', metric: 'elo', unit: 'chars10k', source: { name: AA, url: 'https://artificialanalysis.ai/text-to-speech/models', date: READ }, views: [{ key: 'all', rows: elo(SPEECH) }] },
  { key: 'music', metric: 'elo', unit: null, source: { name: AA, url: 'https://artificialanalysis.ai/music/leaderboard/vocals', date: READ }, views: [
    { key: 'vocals', rows: elo(MUSIC_VOCALS), url: 'https://artificialanalysis.ai/music/leaderboard/vocals' },
    { key: 'instrumental', rows: elo(MUSIC_INSTRUMENTAL), url: 'https://artificialanalysis.ai/music/leaderboard/instrumental' },
  ] },
  { key: 'transcribe', metric: 'wer', unit: 'hour', extra: 'speed', source: { name: AA, url: 'https://artificialanalysis.ai/speech-to-text/non-streaming', date: READ }, views: [{ key: 'all', rows: wer(TRANSCRIBE) }] },
];

export const boardOf = (key: string | null | undefined): Board | undefined => BOARDS.find(board => board.key === key);

/** Which of two comes first on a board. */
export const order = (metric: Metric) => (a: BoardRow, b: BoardRow): number => (metric === 'wer' ? a.score - b.score : b.score - a.score);

/** A board's rows in its own order (first the best), each with its place. */
export function ranked(metric: Metric, rows: readonly BoardRow[]): readonly (BoardRow & { rank: number })[] {
  return [...rows].sort(order(metric)).map((row, i) => ({ ...row, rank: i + 1 }));
}

/** Whether a score is close to the strongest's, in its board's own terms (see the head of this file). */
export function near(metric: Metric, best: number, score: number): boolean {
  if (metric === 'elo') return best - score <= 75;
  if (metric === 'index') return score >= best * 0.9;
  return score - best <= 0.5;
}

export interface Picks {
  /** the board's first, whether or not it can be bought */
  first: BoardRow | undefined;
  /** the strongest that can be bought */
  best: (BoardRow & { price: number }) | null;
  /** the cheapest close to it, at 70% of its price or less */
  value: (BoardRow & { price: number }) | null;
  /** the strongest at a twentieth of its price or less */
  budget: (BoardRow & { price: number }) | null;
}

export function picksOf(metric: Metric, rows: readonly BoardRow[]): Picks {
  const byScore = [...rows].sort(order(metric));
  const priced = byScore.filter((row): row is BoardRow & { price: number } => row.price != null);
  const best = priced[0] ?? null;
  if (!best) return { first: byScore[0], best: null, value: null, budget: null };
  const value = priced.filter(row => row !== best && near(metric, best.score, row.score) && row.price <= best.price * 0.7)
    .sort((a, b) => a.price - b.price || order(metric)(a, b))[0] ?? null;
  const budget = priced.find(row => row !== best && row !== value && row.price <= best.price / 20) ?? null;
  return { first: byScore[0], best, value, budget };
}

/** The two models the agents board runs in every agent, at the same setting, to compare the agents alone. */
export const HARNESS_MODELS = ['GPT-6 Luna', 'GLM-5.3-Flash'] as const;

/** Each agent with both models: its index with each, and their mean (first the highest). */
export function harnessTable(rows: readonly BoardRow[]): { agent: NonNullable<BoardRow['agent']>; cells: readonly (BoardRow | undefined)[]; mean: number }[] {
  const agentsWith = new Map<string, BoardRow[]>();
  for (const row of rows) if (row.agent && (HARNESS_MODELS as readonly string[]).includes(row.name)) {
    agentsWith.set(row.agent.name, [...(agentsWith.get(row.agent.name) ?? []), row]);
  }
  return [...agentsWith.values()].map(list => {
    const cells = HARNESS_MODELS.map(model => list.find(row => row.name === model));
    const scores = cells.flatMap(cell => (cell ? [cell.score] : []));
    return { agent: list[0]!.agent!, cells, mean: scores.reduce((sum, n) => sum + n, 0) / scores.length };
  }).filter(entry => entry.cells.every(Boolean)).sort((a, b) => b.mean - a.mean);
}

/** The company whose mark a maker's models are drawn with (components/library/BrandIcon), when OpenFilm has its mark;
 * the rest are drawn with their logos (lib/maker-logos: ByteDance's own, not Volcano Engine's). */
const MARK: Readonly<Record<string, string>> = {
  Anthropic: 'claude', OpenAI: 'openai', Google: 'google', Meta: 'meta', Alibaba: 'dashscope', DeepSeek: 'deepseek',
  Moonshot: 'kimi', MiniMax: 'minimax', Xiaomi: 'mimo', ElevenLabs: 'elevenlabs', Cartesia: 'cartesia', Inworld: 'inworld', Fal: 'fal',
  SpaceXAI: 'grok', GitHub: 'copilot', Cognition: 'devin', OpenCode: 'opencode', Groq: 'groq',
};
export const markOfMaker = (maker: string): string => MARK[maker] ?? maker.toLowerCase().replace(/[^a-z0-9]/g, '');
/** A maker's name as a key of the words' tables (no dots or spaces). */
export const makerWordKey = (maker: string): string => maker.replace(/[^A-Za-z0-9]/g, '');
