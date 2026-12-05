import { defineConfig } from 'vite';
import { embeddedAssets } from './packaging/embedded-assets.mjs';

export default defineConfig({
  base: './',
  plugins: [embeddedAssets()],
  css: { postcss: { plugins: [] } },
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { watch: { ignored: ['**/releases/**'] } },
  build: {
    copyPublicDir: false,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
  },
});
