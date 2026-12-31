import { thirdPartyNotices } from '../../../../scripts/third-party.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { workbenchImportMap, workbenchInputs } from './workbenches';
import { festivalAssets } from './festival-assets';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/* Studio's editor: built once into dist/ and served by Studio's own server (studio/server/server.mjs), with the
   workbenches of OpenFilm's own plugins as entries of their own (workbenches.ts) */
export default defineConfig({
  root: __dirname,
  plugins: [festivalAssets(), react(), tailwind(), workbenchImportMap(), thirdPartyNotices(__dirname, at('../..'))],
  resolve: { alias: { '@': at('./src') } },
  build: {
    outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false,
    /* a workbench's entry keeps what it exports (its element): it is imported by name, from outside the build */
    rollupOptions: {
      preserveEntrySignatures: 'exports-only', input: { main: at('./index.html'), ...workbenchInputs() },
      output: {
        // Shared icons otherwise split into many requests of a few hundred bytes each.
        // Group only the icons in use. Keep React and the pages on their own boundaries.
        onlyExplicitManualChunks: true,
        manualChunks(id) { if (id.includes('/lucide-react/')) return 'icons'; },
      },
    },
  },
});
