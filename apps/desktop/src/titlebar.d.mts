export const TITLEBAR_HEIGHT: number;
export const MIN_ZOOM_LEVEL: number;
export function macButtonsAt(zoom: number): { x: number; y: number };
export function macInset(zoom: number): number;
export function windowsInset(zoom: number): number;
export function windowsButtonsHeight(zoom: number): number;
export function overlayButtons(platform: string): boolean;
