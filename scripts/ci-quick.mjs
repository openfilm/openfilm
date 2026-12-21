// Keep these groups independent of installed browsers, media tools and GPU drivers.
// Paths from the diff only select groups. Node receives test patterns from this file.
import { execFileSync, spawnSync } from 'node:child_process';

const common = [
  'scripts/*.test.mjs',
  'packages/openfilm/src/plugin-manifest.test.mjs',
  'e2e/studio/server/service-plugins.test.mjs',
];

const groups = {
  'apps/desktop/': [
    'apps/desktop/src/agent-usage.test.mjs',
    'apps/desktop/src/menu.test.mjs',
    'apps/desktop/src/pi-config.test.mjs',
    'apps/desktop/src/update*.test.mjs',
  ],
  'packages/openfilm/src/': [
    'e2e/src/vision-assets.test.mjs',
    'packages/openfilm/src/library-words.test.mjs',
    'packages/openfilm/src/webvtt.test.mjs',
    'packages/openfilm/src/hevc-index.test.mjs',
  ],
  'packages/openfilm/studio/ui/': [
    'packages/openfilm/studio/ui/src/lib/*.test.ts',
    'packages/openfilm/studio/ui/src/components/*.test.ts',
  ],
  'packages/openfilm/studio/server/': [
    'packages/openfilm/studio/server/community-search.test.mjs',
    'packages/openfilm/studio/server/providers/web.test.mjs',
  ],
  'plugins/canvas/': ['plugins/canvas/add.test.mjs', 'plugins/canvas/src/lib/*.test.ts'],
  'plugins/cut/': ['plugins/cut/src/lib/*.test.ts'],
  'plugins/film/': [
    'plugins/film/src/lib/*.test.ts',
    'plugins/film/lib/film-doc.test.mjs',
    'plugins/film/lib/hevc-preview-playback.test.mjs',
    'plugins/film/lib/hevc-preview-surfaces.test.mjs',
    'plugins/film/lib/vision-track.test.mjs',
    'plugins/film/lib/clip-motion.test.mjs',
    'plugins/film/server/nle-fractional-cut.test.mjs',
    'plugins/film/server/nle-markers.test.mjs',
  ],
};

// Other providers use real FFmpeg fixtures in their full suites.
const providers = ['azure', 'brave', 'cartesia', 'elevenlabs', 'fal', 'groq', 'inworld',
  'keenable', 'openai', 'pexels', 'pixabay', 'tavily', 'volcengine'];
for (const id of providers) groups[`plugins/${id}/`] = [`plugins/${id}/*.test.mjs`];

export function quickTests(paths) {
  const changed = paths?.filter(path => !/^(docs\/|\.changeset\/)|\.md$/.test(path)) ?? [];
  const all = !changed.length || changed.some(path =>
    !Object.keys(groups).some(dir => path.startsWith(dir)) || path.endsWith('/package.json'));
  return common.concat(Object.entries(groups)
    .filter(([dir]) => all || changed.some(path => path.startsWith(dir)))
    .flatMap(([, tests]) => tests));
}

if (import.meta.main) {
  const base = process.argv[2];
  const paths = base && execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--'],
    { encoding: 'utf8' }).split('\0').filter(Boolean);
  const tests = quickTests(paths);
  console.log('Quick tests\n' + tests.join('\n'));
  const result = spawnSync(process.execPath,
    ['--test', '--test-concurrency=4', '--test-timeout=30000', ...tests], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
