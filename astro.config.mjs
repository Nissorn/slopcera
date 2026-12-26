import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  output: 'static',
  adapter: cloudflare({
    imageService: 'passthrough',
    // `npm run test:e2e` serves a throwaway database here, so it never touches the one in `.cloudflare/state`.
    persistState: process.env.SLOPCERA_STATE_DIR ? { path: process.env.SLOPCERA_STATE_DIR } : true,
  }),
  session: false,
  vite: {
    resolve: { alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) } },
  },
});
