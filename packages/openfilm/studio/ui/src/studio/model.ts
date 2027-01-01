/**
 * `openfilm/studio` as Node loads it (the package's `./studio`): the part of Studio's page interface (index.ts) that needs
 * no page, so a plugin's code that Node runs in its tests imports Studio by the same name as on the page. The page's
 * `openfilm/studio` (its import map) is index.ts, which gives all of it. Studio's server is `openfilm/server`.
 *
 *   media     a project's media fetched one at a time, as the page reads it (`mediaFetch`, `mediaImage`)
 *   names     the one rule for names and uids (`isName`, `isUid`; src/plugin-rules.mjs)
 *   words     the person's language: a plugin's own words (`addPluginWords`) and any said (`lookup`)
 *   for a plugin's page side  a key press as the editor reads it, the keymap a table of keys makes, a file as the
 *             chat names it, a length as a clock says it, what of the Library a clip's things are (as index.ts gives
 *             them)
 */
export { mediaFetch, mediaImage } from '../lib/media-queue.ts';
export { frameQueue } from '../lib/frame-queue.ts';
export { isName, isUid } from '../../../../src/plugin-rules.mjs';
export * from '../lib/key-press.ts';
export {
  actionOf, comboOf, conflictOf, customKeymap, hintOf, isCombo, keyTableOf, parseCombo, platformCombo, schemeKeymap,
  type ActionId, type Binding, type DeclaredKeys, type FixedKey, type KeyAction, type Keymap, type KeyTab, type KeyTable,
} from '../lib/keymap.ts';
export { fileRef, frameUrl, stillUrl } from '../lib/file-refs.ts';
export { formatDuration } from '../lib/duration.ts';
export { isClipMotion, libraryBox, BUILT_IN, TEXT_COMPONENT } from '../lib/library.ts';
import { boxOf, parseLink, timeOf } from '../lib/links.ts';
/** A link read: its file and what in it, its time and its part of the picture (as index.ts gives them). */
export const links = { parse: parseLink, time: timeOf, box: boxOf };
export { addPluginWords, lookup } from '../i18n/index.ts';
export { references } from '../lib/references.ts';
export { factsOfProbe, mediaListingOf, resourceKindOf } from '../lib/workspace-resources.ts';
export { keepsakeFields, type KeepsakeEvidence } from '../../../server/keepsake-facts.mjs';
