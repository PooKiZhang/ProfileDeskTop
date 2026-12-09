import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    host: '127.0.0.1'
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        // 3D 主场景页
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        // 纯 HTML 简版页：弱网、无 WebGL、搜索引擎和 IM 预览的落地页
        lite: fileURLToPath(new URL('lite.html', import.meta.url))
      }
    }
  }
});