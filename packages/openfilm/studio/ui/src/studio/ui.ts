/**
 * `openfilm/studio/ui`: Studio's own controls, for a plugin's element drawn with React (the page's own, the import
 * map's `react`), so a workbench looks and behaves as the editor does without bringing a copy of its own. Named by the
 * page's import map (studio/ui/workbenches.ts), as `openfilm/studio` is; what a workbench needs more is added here,
 * not imported from the editor's insides (scripts/plugin-boundary.test.mjs holds that).
 */
/** A hint shown over an element while the pointer rests on it (its words, where, and how long before it shows). */
export { Tooltip } from '@/components/Tooltip';
/** A surface that floats over the page, anchored to an element; a card with its actions and buttons, as Studio's. */
export { Popover } from '@/components/Popover';
export { Card, CardActions, CardButton, POPOVER_CHROME } from '@/components/Card';
/** OpenFilm's own mark, in the text's color (an agent of the app's own, where others show theirs). */
export { BrandLogo } from '@/components/BrandLogo';
/** Menus: a right-click one, and a button that opens a list to pick from. */
export { ContextMenu, type ContextMenuEntry, type ContextMenuItem, type ContextMenuSeparator } from '@/components/ContextMenu';
export { MenuSelect, type MenuChoice, type MenuGroup } from '@/components/MenuSelect';
/** Dialogs: a question to confirm, and a large one with a side and pages (its chrome's sizes too). */
export { ConfirmDialog } from '@/components/ConfirmDialog';
/** The one-line pill that says what happened and goes away on its own, for a window of a plugin's own over the page
    (the page's toast is drawn under the windows over it). */
export { Toast, useToast, type ToastState } from '@/components/Toast';
export { LargeDialog, LargeDialogGroup, LargeDialogPage, LargeDialogPlace, LargeDialogSearch } from '@/components/LargeDialog';
export { LARGE_DIALOG, LARGE_DIALOG_BACKDROP, LARGE_DIALOG_COLUMN, LARGE_DIALOG_SIDE, LARGE_DIALOG_SIZE, LARGE_DIALOG_SURFACE } from '@/components/dialog-chrome';
/** A color, picked or shown as a swatch. */
export { ColorPicker, ColorSwatch } from '@/components/ColorPicker';
/** A pane's edge dragged to resize it, and the sizes the editor's panes keep to. */
export { DEFAULT_INSPECTOR, DOCK_GAP, DockPaneDivider, MIN_DOCK_H, MIN_INSPECTOR, MIN_STAGE_H, MIN_VIEWER, PaneDivider, usePaneSize } from '@/components/PaneDivider';
/** Whether a key went to something the person types in, not to the page's shortcuts. */
export { inHostPanel, isTextField, isTypingTarget } from '@/components/typing-target';
export { projectTakesKey } from '@/lib/side-page';
/* asking a model to make something: the composer's look, as the canvas's nodes and the library's generation pane have
   it; a service's mark */
export { GENERATION_PANEL, GENERATION_PROMPT, GENERATION_SEND } from '@/components/generation-style';
export { ProviderMark } from '@/components/settings/ProviderMark';
export { ModelMark } from '@/components/models/ModelMark';
/** The model tag and menu every place that makes media shows (what it makes with, how it is paid). */
export { ModelMenu, ModelTag, type ModelMenuProps } from '@/components/models/ModelMenu';
/* a pane's bar in the dock (its title, its buttons, its toggle), and a button of the top bar */
export { PANE_BAR, PANE_BTN, PANE_BTN_ON, PANE_ICON, PANE_TITLE, PANE_TOGGLE, PANE_TOGGLE_ICON } from '@/components/dock-pane-bar';
export { TOP_BTN } from '@/shell/top-bar';
/* a file of the project previewed, its kind's mark; a library category's icon; the captions' mark */
export { CLEAR, KIND_ICON, MediaPreview } from '@/components/MediaPreview';
export { CategoryIcon } from '@/components/library/icons';
export { CcMark } from '@/components/CcMark';
/* the library drawer's room under its panes; Settings' rows, groups and switches, for a plugin's rows (studio/parts) */
export { FOOT_ROOM } from '@/components/library/AudioList';
export { SettingsGroup, SettingsItem, SettingsSwitch } from '@/components/settings/ui';
export { SettingsSelect } from '@/components/settings/SettingsSelect';
/** How heavy footage plays (a lighter copy, and its height): the rows a plugin that plays footage shows on its settings. */
export { ProxySettingsRows } from '@/components/settings/ProxySettings';
