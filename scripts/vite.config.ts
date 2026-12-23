import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Config for `vite-node` scripts: resolves the `~/` alias and supports import.meta.glob.
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  resolve: { alias: { '~': fileURLToPath(new URL('../src', import.meta.url)) } },
});
