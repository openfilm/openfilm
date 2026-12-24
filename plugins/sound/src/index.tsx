import * as React from 'react';
import { addPluginWords, lookup } from 'openfilm/studio';
import type { CutState, cut } from 'openfilm/workbench/cut';
import { SoundPanel } from './Panel';

addPluginWords('sound', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));
const languages = ['en', 'zh-CN', 'ja', 'ko', 'es'] as const;

export function register(plugin: string, editor: typeof cut) {
  editor.inspector.add({
    plugin, id: 'mix', scope: 'film',
    title: Object.fromEntries(languages.map(language => [language, lookup('plugin.sound.mixTitle', language)])),
    Section: ({ cut: now }: { cut: CutState }): React.ReactElement =>
      <SoundPanel key={now.projectId} plugin={plugin} editor={editor} now={now} />,
  });
}
