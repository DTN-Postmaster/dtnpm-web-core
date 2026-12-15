import path from 'node:path';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';

const rootDir = path.resolve(__dirname, '../..');

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [preact(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@dtnpm/web-core-ui', replacement: path.resolve(__dirname, 'src') },
      { find: '@dtnpm/mod-chat-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-chat/ui/src/index.tsx') },
      { find: '@dtnpm/mod-files-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-files/ui/src/index.tsx') },
      { find: '@dtnpm/mod-senml-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-senml/ui/src/index.tsx') },
      { find: '@dtnpm/mod-rego-routing-ui', replacement: path.resolve(rootDir, 'dtnpm-mod-rego-routing/ui/src/index.tsx') },
      { find: 'preact/hooks', replacement: path.resolve(__dirname, 'node_modules/preact/hooks/dist/hooks.mjs') },
      { find: 'preact/jsx-runtime', replacement: path.resolve(__dirname, 'node_modules/preact/jsx-runtime/dist/jsxRuntime.mjs') },
      { find: 'preact/jsx-dev-runtime', replacement: path.resolve(__dirname, 'node_modules/preact/jsx-runtime/dist/jsxRuntime.mjs') },
      { find: /^preact$/, replacement: path.resolve(__dirname, 'node_modules/preact/dist/preact.mjs') },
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
