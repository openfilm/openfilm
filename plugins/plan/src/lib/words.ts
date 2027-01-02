/**
 * The plan's words: `w('outline.title')` reads `plugin.plan.outline.title` from the plugin's i18n (i18n/<language>.json,
 * brought in by index.tsx's addPluginWords), in the person's language, English behind it. `{n}` in a phrase takes a
 * value: `w('common.tasks', { n: 12 })`. Re-renders whoever uses it when the language changes (useT).
 */
import * as React from 'react';
import { useT } from 'openfilm/studio/react';
import type { Words } from './store-api';

export function useWords(): Words {
  const t = useT();
  return React.useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      let said = t(`plugin.plan.${key}`);
      if (vars) for (const [name, value] of Object.entries(vars)) said = said.replaceAll(`{${name}}`, String(value));
      return said;
    },
    [t],
  );
}
