/**
 * `openfilm/studio/ui`: Studio's own controls, for a plugin's element drawn with React (the page's own, the import
 * map's `react`), so a workbench looks and behaves as the editor does without bringing a copy of its own. Named by the
 * page's import map (studio/ui/workbenches.ts), as `openfilm/studio` is; what a workbench needs more is added here,
 * not imported from the editor's insides (scripts/plugin-boundary.test.mjs holds that).
 */
/** A hint shown over an element while the pointer rests on it (its words, where, and how long before it shows). */
export { Tooltip } from '@/components/Tooltip';
