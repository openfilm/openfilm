/**
 * `openfilm/studio/base`: the editor's services a library's page side builds on (the film library's, `@openfilm/film/page`),
 * none of which shows or changes a film, so the editor's own code that shows a film can build on that library in turn,
 * and the page loads each once. Studio's routes a plugin asks (`pluginApi`) and those of a project's (`projectCalls`: the
 * project as Studio reads it, its pages as text, its media's loudness, what it is missing, a still of a video, its
 * cover), the person's language (`useT`), a tooltip, which browser the page
 * runs in, a Library file's address. What else of the editor such code takes is types, from
 * `openfilm/studio`, which gives all of these too.
 */
import { api } from '@/api';

export { pluginApi, type PluginApi } from '@/lib/plugin-api';
export { useT } from '@/i18n';
export { Tooltip } from '@/components/Tooltip';
export { chromiumBased } from '@/lib/browser';
export { libraryUrl } from '@/lib/library-url';

export const projectCalls = {
  read: api.read, readPage: api.readPage, writePage: api.writePage, loudness: api.loudness, sceneCuts: api.sceneCuts, follow: api.follow,
  colorFileGroups: api.colorFileGroups,
  missingMedia: api.missingMedia, setCover: api.setCover, freezeFrame: api.freezeFrame,
};
