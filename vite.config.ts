import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    rollupOptions: {
      output: {
        // Mirrors the vendor chunk split seen in the original production build
        // (echarts-*.js, three-*.js, leaflet-*.js loaded via modulepreload).
        manualChunks: {
          echarts: ['echarts', 'echarts-for-react'],
          three: ['three'],
          leaflet: ['leaflet'],
        },
      },
    },
  },
});
