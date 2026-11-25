import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import autoprefixer from 'autoprefixer';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '0.0.0.0',
    strictPort: true,
    // HMR: auto-detect host (works for localhost, LAN, Tailscale)
    // Jika perlu force: hmr: { host: '0.0.0.0', protocol: 'ws', clientPort: 5173 }
    hmr: {
      protocol: 'ws',
      clientPort: 5173,
    },
    // API proxy
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        ws: false
      }
    }
  },
  appType: 'spa',
  build: {
    rolldownOptions: {
      output: {
        // v3.0: vendor dipisah agar cache browser lebih efektif
        manualChunks(id: string) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/scheduler')) return 'react-vendor';
          if (id.includes('node_modules/@tanstack/react-query')) return 'query-vendor';
        }
      }
    }
  },
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()]
    }
  }
});
