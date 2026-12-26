import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const isOffline = process.env.CHECK_BUILD_MODE === 'offline'

export default defineConfig({
  base: './',
  plugins: isOffline ? [viteSingleFile()] : [],
  define: {
    __CHECK_OFFLINE_BUILD__: JSON.stringify(isOffline),
  },
  build: isOffline
    ? {
        outDir: path.resolve(rootDir, '../backend/internal/fingerprintcheck/dist'),
        emptyOutDir: true,
        target: 'es2022',
        cssCodeSplit: false,
        assetsInlineLimit: 100000000,
        rollupOptions: {
          input: path.resolve(rootDir, 'index.html'),
        },
      }
    : {
        outDir: path.resolve(rootDir, 'dist'),
        emptyOutDir: true,
        target: 'es2022',
        rollupOptions: {
          input: path.resolve(rootDir, 'index.html'),
        },
      },
})
