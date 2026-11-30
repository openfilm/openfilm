/**
 * A block's "+" and handle (BlockNote's side menu) as Notion's: "+" adds a block under it and opens "/" (Option-click:
 * over it); the handle drags it (with the others chosen with it) and opens its menu: Delete, Duplicate, Turn into,
 * Colour, and a table's headers. What each does is said over it while the pointer rests on it (their labels, in the
 * editor's dictionary: ArticleBlockEditor).
 */
import * as React from 'react';
import { SideMenuExtension, SuggestionMenu } from '@blocknote/core/extensions';
import {
  BlockColorsItem, DragHandleButton, DragHandleMenu, RemoveBlockItem, SideMenu, TableColumnHeaderItem, TableRowHeaderItem,
  useBlockNoteEditor, useComponentsContext, useDictionary, useExtension, useExtensionState, usePortalElement, type SideMenuProps,
} from '@blocknote/react';
import { Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { duplicateBlocks } from './article-selection';

/* the block the menu is beside, and the blocks a menu item acts on: the chosen ones when it is one of them */
function useSideBlock() {
  const editor = useBlockNoteEditor();
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.block });
  const acted = () => {
    if (!block) return [];
    const chosen = editor.getSelection()?.blocks;
    return chosen?.some((b) => b.id === block.id) ? chosen : [block];
  };
  return { editor, block, acted };
}

/** "+": a block under this one (over it, with Option), "/" open in it; this one when it is empty. */
function AddBlock() {
  const Components = useComponentsContext()!;
  const dictionary = useDictionary();
  const suggestions = useExtension(SuggestionMenu);
  const { editor, block } = useSideBlock();
  if (!block) return null;
  const add = (event: { altKey: boolean }) => {
    const empty = Array.isArray(block.content) && block.content.length === 0;
    const target = empty && !event.altKey ? block : editor.insertBlocks([{ type: 'paragraph' }], block, event.altKey ? 'before' : 'after')[0];
    if (!target) return;
    editor.setTextCursorPosition(target);
    suggestions.openSuggestionMenu('/');
  };
  return <Components.SideMenu.Button className="bn-button" label={dictionary.side_menu.add_block_label} onClick={add} icon={<Plus size={19} strokeWidth={1.75} data-test="dragHandleAdd" />} />;
}

function DuplicateItem({ children }: { children: React.ReactNode }) {
  const Components = useComponentsContext()!;
  const { editor, block, acted } = useSideBlock();
  if (!block) return null;
  return <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => duplicateBlocks(editor, acted().map((b) => b.id))}>{children}</Components.Generic.Menu.Item>;
}

/* what a block of words can be turned into, Notion's list, in the editor's words */
function useTurnInto() {
  const t = useT();
  const d = useDictionary().slash_menu;
  return [
    { key: 'paragraph', type: 'paragraph', label: d.paragraph.title },
    { key: 'h1', type: 'heading', props: { level: 1 }, label: d.heading.title },
    { key: 'h2', type: 'heading', props: { level: 2 }, label: d.heading_2.title },
    { key: 'h3', type: 'heading', props: { level: 3 }, label: d.heading_3.title },
    { key: 'bullet', type: 'bulletListItem', label: d.bullet_list.title },
    { key: 'numbered', type: 'numberedListItem', label: d.numbered_list.title },
    { key: 'check', type: 'checkListItem', label: d.check_list.title },
    { key: 'toggle', type: 'toggleListItem', label: d.toggle_list.title },
    { key: 'quote', type: 'quote', label: d.quote.title },
    { key: 'code', type: 'codeBlock', label: d.code_block.title },
    { key: 'callout', type: 'callout', label: t('articleEditor.callout') },
  ] as const;
}

/** Turn into ▸ another kind of block of words (the chosen ones too), its words kept. */
function TurnIntoItem({ children }: { children: React.ReactNode }) {
  const Components = useComponentsContext()!;
  const portal = usePortalElement();
  const kinds = useTurnInto();
  const { editor, block, acted } = useSideBlock();
  /* only words become other words: a picture, a film or a table has none to keep */
  if (!block || !Array.isArray(block.content)) return null;
  const level = (block.props as { level?: number }).level;
  const on = (k: (typeof kinds)[number]) => k.type === block.type && (!('props' in k) || k.props.level === level);
  const turn = (k: (typeof kinds)[number]) => {
    for (const b of acted()) {
      if (!Array.isArray(b.content)) continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      editor.updateBlock(b, { type: k.type, ...('props' in k ? { props: k.props } : {}) } as any);
    }
  };
  return (
    <Components.Generic.Menu.Root position="right" sub portalElement={portal}>
      <Components.Generic.Menu.Trigger sub>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger>{children}</Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown">
        {kinds.map((k) => <Components.Generic.Menu.Item key={k.key} className="bn-menu-item" checked={on(k)} onClick={() => turn(k)}>{k.label}</Components.Generic.Menu.Item>)}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

function HandleMenu() {
  const t = useT();
  const d = useDictionary().drag_handle;
  return (
    <DragHandleMenu>
      <RemoveBlockItem>{d.delete_menuitem}</RemoveBlockItem>
      <DuplicateItem>{t('articleEditor.duplicate')}</DuplicateItem>
      <TurnIntoItem>{t('articleEditor.turnInto')}</TurnIntoItem>
      <BlockColorsItem>{d.colors_menuitem}</BlockColorsItem>
      <TableRowHeaderItem>{d.header_row_menuitem}</TableRowHeaderItem>
      <TableColumnHeaderItem>{d.header_column_menuitem}</TableColumnHeaderItem>
    </DragHandleMenu>
  );
}

/** The side menu itself: "+" and the handle with its menu. */
export function ArticleSideMenu(props: SideMenuProps) {
  return (
    <SideMenu {...props}>
      <AddBlock />
      <DragHandleButton {...props} dragHandleMenu={HandleMenu} />
    </SideMenu>
  );
}
