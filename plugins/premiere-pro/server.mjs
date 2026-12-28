import { serve } from 'openfilm/project-tools';
import { editorSpec, tools } from './tools.mjs';

serve({
  id: 'premiere-pro', tools, report: false,
  ...editorSpec,
});
