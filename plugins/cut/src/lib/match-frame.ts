export type FrameInfo = {
  clipId: string;
  /** Timeline seconds, and decoded source seconds when the picture is a video. */
  time: number;
  currentTime: number | null;
  purpose: 'original' | 'picker' | 'final' | 'reference';
  source: string;
  processing: { lut: boolean; vision: boolean; copy: boolean; lighter: boolean; grade: boolean; finish: boolean; css: boolean };
  baking?: boolean;
  placement?: import('./color-assist.ts').StageClipPlacement;
};

export type FrameSample = FrameInfo & { width: number; height: number; channels: 4; dataBase64: string };

export type MatchReference = {
  name: string;
  clipId?: string;
  frame?: FrameInfo;
  thumbUrl: string;
  width: number;
  height: number;
  data: Uint8Array;
};

/** Reject malformed or truncated samples instead of counting missing pixels as black. */
export function framePixels({ width, height, channels, dataBase64 }: FrameSample): Uint8Array {
  if (channels !== 4 || !Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > 1024 || height > 1024) throw new Error('Invalid frame size');
  const bytes = atob(dataBase64);
  if (bytes.length !== width * height * 4) throw new Error('Incomplete frame');
  const pixels = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) pixels[i] = bytes.charCodeAt(i);
  return pixels;
}

/** A private copy with the exact sample identity, independent of later seeks and previews. */
export function frameCanvas(sample: FrameSample) {
  const { width, height, channels, dataBase64, ...frame } = sample;
  const pixels = framePixels(sample);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const image = ctx.createImageData(width, height);
  image.data.set(pixels);
  ctx.putImageData(image, 0, 0);
  return { canvas, frame };
}
