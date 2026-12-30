/** The header asks for free service only. The service decides eligibility, never this clock. */
const startsAt = Date.parse('2026-12-30T00:00:00+08:00');
export const offerEndsAt = Date.parse('2027-01-11T00:00:00+08:00');

export function freeDeepSeekTurn(model, now = Date.now()) {
  return model?.keyEnv === 'OPENFILM_ACCOUNT_KEY' && /^deepseek\/deepseek-v4\.1-flash(?:-1214|-1017)?$/.test(model.model)
    && now >= startsAt && now < offerEndsAt;
}

const reasons = {
  concurrency: 'another request is still running',
  rate: 'too many requests',
  hourly: 'hourly limit reached',
  daily: '24-hour limit reached',
  cooldown: 'temporary cooldown',
  unavailable: 'temporarily unavailable',
};

/**
 * Pi receives the OpenAI-style error body. Some SDKs and saved chats keep just its
 * message. In that case count from the original failure, never from reopening a chat.
 */
export function deepSeekPause(error, failedAt = Date.now()) {
  let message = String(error ?? '').trim();
  if (!/festival_(busy|closed|unavailable)|Free DeepSeek:/.test(message)) return null;
  let metadata, code;
  const body = message.match(/^(?:(?:\S+ API error \(\d+\)|\d+):\s*)?(\{[\s\S]*\})$/);
  if (body) {
    try {
      const json = JSON.parse(body[1]);
      const refusal = json.error ?? json;
      code = refusal.code ?? refusal.type;
      if (!['festival_busy', 'festival_unavailable', 'festival_closed'].includes(code)) return null;
      message = String(refusal.message ?? '');
      metadata = refusal.metadata;
    } catch { return null; }
  }
  const words = /^(?:(?:API Error: )?(?:409|429|503)[: ]+)?Free DeepSeek: ([^.]+)\. (?:Try again in (\d+) seconds?\.|The free offer ends before you can retry\.)/.exec(message);
  if (!code && !words) return null;
  const reason = Object.hasOwn(reasons, metadata?.reason) ? metadata.reason
    : Object.keys(reasons).find(key => reasons[key] === words?.[1]) ?? 'unavailable';
  const seconds = metadata?.retry_after_seconds ?? Number(words?.[2]);
  const retryAt = Number.isSafeInteger(metadata?.retry_at) ? metadata.retry_at
    : Number.isFinite(seconds) && seconds > 0 ? failedAt + seconds * 1000 : null;
  const end = Number.isSafeInteger(metadata?.offer_ends_at) ? metadata.offer_ends_at : offerEndsAt;
  const closed = code === 'festival_closed' || message.includes('The free offer ends before you can retry.')
    || (retryAt !== null && retryAt >= end);
  return { reason, retryAt, end, closed };
}
