import type { Plugin } from 'vite';

/** Vite emits statically imported media even when the festival stays hidden at runtime.
 * Skip both artwork imports and the festival's CSS (which also references artwork) in ordinary builds. */
export function festivalAssets(): Plugin {
  let enabled = false;
  return {
    name: 'openfilm-festival-assets',
    apply: 'build',
    enforce: 'pre',
    configResolved({ env }) {
      enabled = env.VITE_OPENFILM_FESTIVAL_2027 === '1' || env.VITE_OPENFILM_FESTIVAL_PREVIEW === '1';
    },
    load(id) {
      if (enabled || !id.includes('/studio/ui/src/components/festival/')) return;
      if (id.endsWith('.module.css')) return '';
      if (id.includes('/festival/art/')) return 'export default "";';
    },
  };
}
