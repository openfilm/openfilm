import { addPluginWords, lookup } from 'openfilm/studio';
import type { CutState, cut } from 'openfilm/workbench/cut';
import { RepairRow } from './RepairRow';

addPluginWords('sound', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));
const languages = ['en', 'zh-CN', 'ja', 'ko', 'es'] as const;

/** The AI repair of a recording, with what else Cut's inspector does to the voice of the clip in hand. */
export function register(plugin: string, editor: typeof cut) {
  editor.inspector.add({
    plugin, id: 'repair', within: 'speech',
    title: Object.fromEntries(languages.map((language) => [language, lookup('plugin.sound.repair', language)])),
    when: (clips) => clips.length === 1 && (clips[0]!.kind === 'sound' || clips[0]!.kind === 'video'),
    Section: ({ cut: now }: { cut: CutState }) => <RepairRow plugin={plugin} editor={editor} now={now} />,
  });
}
