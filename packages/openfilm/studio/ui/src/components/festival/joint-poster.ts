import { participationLabels } from './i18n/participation';
import artwork from './art/stills/joint.webp';
import type { Entry } from './festival-client';

// A print for the selected contributor. No submitted links, contact details or third-party fonts.
export async function jointPoster(entry: Entry, en: boolean): Promise<Blob> {
  if (entry.state !== 'awarded' || !entry.timecode) throw new Error('No published credit');
  const words = participationLabels(en);
  const stills = new Image();
  stills.src = artwork;
  await stills.decode();
  const page = document.createElement('canvas');
  page.width = 1440;
  page.height = 1980;
  const ctx = page.getContext('2d');
  if (!ctx) throw new Error('Missing canvas');
  const paper = '#f8f1df', ink = '#101c26', copper = '#ad452f';
  const book = 'Baskerville, "Songti SC", Georgia, serif';
  const line = (value: string, y: number, size: number, font: string, colour = ink) => {
    ctx.fillStyle = colour;
    ctx.font = size + 'px ' + font;
    ctx.textAlign = 'center';
    ctx.fillText(value.replace(/\s+/g, ' '), 720, y, 1280);
  };
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, page.width, page.height);
  line('O P E N F I L M     /     2 0 2 7', 103, 32, 'monospace', copper);
  line(words.posterTitle, 274, en ? 127 : 146, book);
  line(words.posterSubtitle, 371, 39, book);
  ctx.fillStyle = ink;
  ctx.fillRect(0, 440, 1440, 1040);
  ctx.fillStyle = '#deba8d';
  for (let i = 0; i < 30; i++) {
    ctx.fillRect(11 + i * 48, 455, 26, 17);
    ctx.fillRect(11 + i * 48, 1448, 26, 17);
  }
  ctx.drawImage(stills, 12, 488, 1416, 944);
  line(words.posterCredit, 1570, 32, 'system-ui', copper);
  line(entry.author, 1712, 106, book);
  line(entry.title, 1800, 48, book);
  line('TC    ' + entry.timecode + '     +     02 s', 1900, 38, 'monospace', copper);
  return new Promise((resolve, reject) => page.toBlob(value => value ? resolve(value) : reject(new Error('Missing print')), 'image/png'));
}
