import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 3000 },
  preview: { port: 3000 },
  // The preview is one page at an address of its own, so its files are found relative to it.
  base: mode === 'preview' ? './' : '/',
  build: { outDir: mode === 'preview' ? 'dist-preview' : 'dist' },
  ssr: { noExternal: true },
  test: { include: ['tests/**/*.test.ts'] },
}));
