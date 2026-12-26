/** The covers of OpenFilm's own skills and of the models it knows, by name: `scene-add-captions`, `model-kling-4-5`. How they are made: README.md. */
const FILES = import.meta.glob('./*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
export const coverNamed = (name: string): string | undefined => FILES[`./${name}.webp`];
