import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'underlock-build-only',
    config(_, { command, isPreview }) {
      if (command === 'serve' && !isPreview) {
        throw Error('Underlock does not serve source files. Use npm run dev.');
      }
    },
  }],
  build: {
    rollupOptions: {
      output: { manualChunks: { 'three-vendor': ['three'] } },
    },
    chunkSizeWarningLimit: 640,
  },
});
