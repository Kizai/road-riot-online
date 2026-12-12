import { defineConfig } from 'vite'
export default defineConfig({
  server: { proxy: { '/api': { target: 'http://127.0.0.1:3140', ws: true } } },
  build: { target: 'es2022', rollupOptions: { output: { manualChunks: { three: ['three'] } } } },
})
