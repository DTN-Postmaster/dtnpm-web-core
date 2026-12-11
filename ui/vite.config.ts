import path from 'node:path';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

const rootDir = path.resolve(__dirname, '../..');

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: [
      { find: '@dtnpm/web-core-ui', replacement: path.resolve(__dirname, 'src') },
      { find: '@dtnpm/mod-chat-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-chat/ui/src/index.tsx') },
      { find: '@dtnpm/mod-files-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-files/ui/src/index.tsx') },
      { find: '@dtnpm/mod-senml-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-senml/ui/src/index.tsx') },
      { find: '@dtnpm/mod-rego-routing-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-rego-routing/ui/src/index.tsx') },
      { find: 'preact/hooks', replacement: path.resolve(__dirname, 'node_modules/preact/hooks/dist/hooks.module.js') },
      { find: 'preact/jsx-runtime', replacement: path.resolve(__dirname, 'node_modules/preact/jsx-runtime/dist/jsxRuntime.module.js') },
      { find: 'preact/jsx-dev-runtime', replacement: path.resolve(__dirname, 'node_modules/preact/jsx-runtime/dist/jsxRuntime.module.js') },
      { find: /^preact$/, replacement: path.resolve(__dirname, 'node_modules/preact/dist/preact.module.js') },
    ],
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
