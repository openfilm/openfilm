import { join } from 'node:path';
import { serve } from 'openfilm/project-tools';
import { editorSpec, tools, validReport } from './tools.mjs';
import { studioTools } from './studio.mjs';

serve({
  id: 'after-effects', tools: [...tools, ...studioTools], script: join(import.meta.dirname, 'OpenFilmInspect.jsx'),
  ...editorSpec,
  valid: validReport,
});
