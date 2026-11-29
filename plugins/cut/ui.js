// Cut's workbench: a custom element, built with Studio's editor and named to this page by its import map
// (studio/ui/workbenches.ts). Studio loads this module as it loads the `browser` of any plugin. Its plug-in points
// (`cut`, `useCut`) are this module's too: another plugin imports them from 'openfilm/workbench/cut'. Its `activate`,
// called as its element is put in the page, gives the editor's places what Cut fills (its own settings).
export { default, activate } from 'openfilm/workbench/cut';
