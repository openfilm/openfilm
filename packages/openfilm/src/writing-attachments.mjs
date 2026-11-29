// @ts-check
/**
 * What may go with a request for the person's own agent to write something (studio/server/agent-write.mjs): text files
 * read as they are, pictures and clips looked at (a clip by a few of its frames), five at most. The canvas's text
 * nodes and the library's generation pane attach them.
 */

const TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.srt', '.vtt', '.log'];

export const WRITING_ATTACHMENT_ACCEPT = [...TEXT_EXTENSIONS, 'image/*', 'video/*', '.mkv', '.avi'].join(',');
export const WRITING_ATTACHMENT_LIMIT = 5;

/* a picture and a clip, as an agent is shown them (plugins/film/lib/film-doc.mjs names the same files so) */
const STILLS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg']);
const CLIPS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv']);

/** What an attachment is read as: text, a picture (`still`), a clip (`video`), or null (not one it takes). @param {string} path */
export function writingAttachmentKind(path) {
  if (TEXT_EXTENSIONS.includes(path.slice(path.lastIndexOf('.')).toLowerCase())) return 'text';
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return STILLS.has(ext) ? 'still' : CLIPS.has(ext) ? 'video' : null;
}
