import { defineConfig } from 'vite';

// Relative asset paths so the static build works from any folder (e.g. GitHub Pages /RTW/).
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1500 },
});
