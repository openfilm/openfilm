/** Vite emits one hashed file per presenter. The picker and project import share the same URL. */
export function portraitUrl(id: string): string {
  return new URL(`../../portraits/${id}.jpg`, import.meta.url).href;
}
