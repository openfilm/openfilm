/**
 * The emoji a comment's box offers (library/EmojiPanel), set by kind as a phone's keyboard sets them, film-making's
 * own among them; and the ones the person used last, first. Plain Unicode: nothing to fetch, nothing to pay for, the
 * same in every language and on every computer.
 */

export type EmojiGroup = 'recent' | 'faces' | 'hands' | 'hearts' | 'film' | 'nature' | 'food' | 'fun' | 'symbols';

export const EMOJI: Record<Exclude<EmojiGroup, 'recent'>, readonly string[]> = {
  faces: [
    '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘',
    '😋', '😛', '😜', '🤪', '🤗', '🤭', '🤫', '🤔', '🫡', '🤐', '🤨', '😐', '😑', '😶', '🫠', '😏',
    '😒', '🙄', '😬', '😌', '😔', '😪', '😴', '😷', '🤒', '🥵', '🥶', '🥴', '😵', '🤯', '🤠', '🥳',
    '😎', '🤓', '🧐', '😕', '🫤', '😟', '🙁', '😮', '😯', '😲', '😳', '🥺', '🥹', '😦', '😧', '😨',
    '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬',
    '😈', '💀', '🤡', '👻', '👽', '🤖', '😺', '😸', '😹', '😻', '🙈', '🙉', '🙊',
  ],
  hands: [
    '👍', '👎', '👏', '🙌', '🫶', '👐', '🤲', '🤝', '🙏', '✍️', '💪', '👋', '🤚', '✋', '🖐️', '🖖',
    '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '🫵', '✊',
    '👊', '🤛', '🤜', '👀', '🧠', '👂', '👄',
  ],
  hearts: [
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🤎', '🖤', '🤍', '🩷', '🩵', '🩶', '💔', '❤️‍🔥', '💕', '💞',
    '💓', '💗', '💖', '💘', '💝', '💯', '💢', '💥', '💫', '💦', '💨', '💬', '💭', '💤',
  ],
  film: [
    '🎬', '🎥', '📽️', '🎞️', '📹', '📷', '📸', '🎦', '🍿', '🎟️', '🎫', '🎭', '🎨', '🖌️', '✂️', '🎙️',
    '🎤', '🎧', '🎵', '🎶', '🎹', '🥁', '🎸', '🎻', '🎼', '🔊', '💡', '🔦', '🖥️', '💻', '⌨️', '🖱️',
    '📱', '🎮', '🕹️', '📺', '📡', '🧩', '🛠️', '⚙️', '🤖', '✨', '🪄', '🌟', '⭐', '🏆', '🥇', '🎯',
  ],
  nature: [
    '🌞', '🌝', '🌙', '⭐', '☁️', '⛅', '🌈', '☔', '❄️', '⚡', '🔥', '🌊', '🌍', '🌸', '🌹', '🌻',
    '🌷', '🌱', '🌿', '🍀', '🍁', '🍂', '🌵', '🌴', '🐶', '🐱', '🐭', '🐰', '🦊', '🐻', '🐼', '🐨',
    '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦄', '🐝', '🦋', '🐢', '🐬', '🐳', '🐙',
  ],
  food: [
    '☕', '🍵', '🧋', '🥤', '🍺', '🍻', '🥂', '🍷', '🍕', '🍔', '🍟', '🌭', '🥪', '🌮', '🍜', '🍣',
    '🍱', '🥟', '🍚', '🍙', '🍩', '🍪', '🎂', '🍰', '🧁', '🍫', '🍬', '🍭', '🍎', '🍓', '🍉', '🍑',
  ],
  fun: [
    '🎉', '🎊', '🎈', '🎁', '🎀', '🪅', '🎇', '🎆', '🧨', '🏅', '🥈', '🥉', '⚽', '🏀', '🎾', '🏓',
    '🎲', '♟️', '🚀', '✈️', '🚗', '🏠', '🏖️', '🗺️', '⏰', '⏳', '📅', '📌', '📎', '📝', '📚', '💰',
  ],
  symbols: [
    '✅', '☑️', '✔️', '❌', '❎', '➕', '➖', '❓', '❗', '‼️', '⁉️', '⚠️', '🚫', '⛔', '🔴', '🟠',
    '🟡', '🟢', '🔵', '🟣', '⚫', '⚪', '🔺', '🔻', '▶️', '⏸️', '⏹️', '⏺️', '⏭️', '🔁', '🔀', '🆗',
    '🆕', '🆒', '🔝', '🔜', '💲', '©️', '®️', '™️',
  ],
};

export const EMOJI_GROUPS: readonly EmojiGroup[] = ['recent', 'faces', 'hands', 'hearts', 'film', 'nature', 'food', 'fun', 'symbols'];
/** Each group's mark on its tab. */
export const GROUP_MARK: Record<EmojiGroup, string> = { recent: '🕘', faces: '😀', hands: '👍', hearts: '❤️', film: '🎬', nature: '🌿', food: '🍔', fun: '🎉', symbols: '✅' };

const RECENT_AT = 'openfilm.emoji-recent';
/** The emoji the person used last, the latest first (24 at most); the faces most said when there are none yet. */
export function recentEmoji(): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(RECENT_AT) ?? '[]') as unknown;
    if (Array.isArray(kept) && kept.length) return kept.filter((e): e is string => typeof e === 'string').slice(0, 24);
  } catch { /* storage off */ }
  return ['👍', '❤️', '😂', '🔥', '🎉', '👏', '🙏', '😍', '🤔', '😭', '🎬', '✨'];
}
/** One emoji used: first of the recent ones. */
export function rememberEmoji(emoji: string): void {
  try { localStorage.setItem(RECENT_AT, JSON.stringify([emoji, ...recentEmoji().filter((e) => e !== emoji)].slice(0, 24))); } catch { /* storage off */ }
}
