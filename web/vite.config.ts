import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

// 本地开发时，数据和照片直接用线上的
const online = { target: 'https://kadaliao.github.io', changeOrigin: true, rewrite: (path: string) => `/ufc-legends${path}` }

export default defineConfig({
  base: './',
  plugins: [preact()],
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { proxy: { '/data': online, '/p': online } },
})
