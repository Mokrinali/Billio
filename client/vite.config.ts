import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The app version (root package.json, bumped with every release) is shown in the window title.
const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

// Ports can be overridden so a check run does not clash with the normal app.
const clientPort = Number(process.env.BILLIO_CLIENT_PORT ?? 5173);
const apiPort = Number(process.env.BILLIO_API_PORT ?? 3001);

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    // This computer only. Opening it to the local network is a deliberate later step.
    host: '127.0.0.1',
    port: clientPort,
    strictPort: true,
    proxy: {
      // changeOrigin: false keeps the browser's Host (127.0.0.1:5173). The API checks that a change
      // comes from the page it was sent to (Origin host = Host), see server/src/localOnly.ts.
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
});
