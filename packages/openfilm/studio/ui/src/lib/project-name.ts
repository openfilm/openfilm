/**
 * The name of the folder made for a conversation begun where its project was not yet (the app's chat at home, its
 * HomeChat; Chat's home, components/chat-home): from what was said, as a conversation's title is made (the chat's
 * App.tsx: references read as their words, spaces made one), its first line, at most 40 characters, cut where a word
 * ends when one ends late enough. Studio makes a folder's name of it (projects.mjs folderName: what a file system
 * refuses taken out) and numbers a taken one.
 */
const MOST = 40;

export function projectNameFrom(text: string, untitled: string): string {
  const line = text.replace(/\[\d+: ([^\]]*)\](?:\([^()]*\))?/g, '$1').split('\n').map((part) => part.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  if (!line) return untitled;
  if (line.length <= MOST) return line;
  // Keep the length limit without passing half a surrogate pair to the file system.
  const cut = line.slice(0, MOST).replace(/[\uD800-\uDBFF]$/, '');
  const space = cut.lastIndexOf(' ');
  const kept = (space >= MOST / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?…，。；：！？、]+$/u, '');
  return kept || untitled;
}
