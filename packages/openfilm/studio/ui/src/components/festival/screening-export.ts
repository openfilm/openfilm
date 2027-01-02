import { filmBytes } from './festival-upload.ts';

const reference = /^private:(mp4|webm):([1-9]\d{0,9}):[a-f0-9]{64}$/;

export function screeningFormat(video: string) {
  const match = reference.exec(video);
  if (!match || Number(match[2]) > filmBytes) throw { code: 'invalid_video' };
  return { type: 'video/' + match[1], size: Number(match[2]) };
}
