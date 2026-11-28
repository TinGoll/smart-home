import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const serverPort = loadEnv(mode, root, 'SERVER_PORT').SERVER_PORT ?? '3000';
  return {
    plugins: [react()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      host: '127.0.0.1', port: 5173, strictPort: true,
      proxy: {
        '^/devices(?:[/?]|$)': { target: `http://127.0.0.1:${serverPort}`, ws: true },
        '^/home-settings(?:[/?]|$)': { target: `http://127.0.0.1:${serverPort}` },
        '^/api/(?:automations|scenes|telemetry|monitoring|assistant)(?:[/?]|$)': { target: `http://127.0.0.1:${serverPort}` },
      },
    },
    test: { environment: 'jsdom' },
  };
});
