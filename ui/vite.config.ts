import path from 'node:path';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

const rootDir = path.resolve(__dirname, '../..');

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: {
      '@dtnpm/web-core-ui': path.resolve(__dirname, 'src'),
      '@dtnpm/mod-chat-ui': path.resolve(rootDir, 'dtnpm-mod-chat/ui/src/index.tsx'),
      '@dtnpm/mod-files-ui': path.resolve(rootDir, 'dtnpm-mod-files/ui/src/index.tsx'),
      '@dtnpm/mod-senml-ui': path.resolve(rootDir, 'dtnpm-mod-senml/ui/src/index.tsx'),
      '@dtnpm/mod-rego-routing-ui': path.resolve(rootDir, 'dtnpm-mod-rego-routing/ui/src/index.tsx'),
    },
    dedupe: ['preact', 'preact/hooks'],
  },
  server: {
    port: 5173,
    fs: {
      allow: [rootDir],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
