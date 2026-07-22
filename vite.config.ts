import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  worker: {
    format: 'es',
  },
  server: {
    // Forwards /tiles/* to the standalone offline tile server (tools/tile-server.mjs)
    // so `npm run dev` transparently uses it instead of the ~350k loose files under
    // public/tiles. Run `npm run tile-server` alongside `npm run dev` for this to work —
    // tile requests will fail if the tile server isn't also running.
    proxy: {
      '/tiles': {
        target: 'http://localhost:5500',
        changeOrigin: true,
      },
      // Forwards /api/* to the standalone Flight Debrief backend (backend/flightdebrief,
      // Python/FastAPI) so the frontend can call relative /api/... paths in both dev and
      // production — run `uvicorn app.server:app --reload --port 8787` inside
      // backend/flightdebrief (see its README) alongside this dev server.
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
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
