import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5180, // must match APP_URL in .env
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
