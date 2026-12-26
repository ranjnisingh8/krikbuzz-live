import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs separately; see README.
const api = process.env.API_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: { '/api': api, '/ws': { target: api, ws: true } } },
});
