import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

export default defineConfig({
  base: './',
  plugins: [preact()],
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: {
    proxy: {
      '/data': 'http://127.0.0.1:8790', '/p': 'http://127.0.0.1:8790',
      '/api': { target: 'http://127.0.0.1:18799', rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
})
