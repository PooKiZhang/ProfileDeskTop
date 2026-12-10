import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    host: '127.0.0.1',
    // 后台服务（npm run server，默认 4317）：接口和上传的文件都转发过去。
    // changeOrigin: false —— 保留原来的 Host，后台的同源校验才认得；
    // 线上用 nginx 时同样要 proxy_set_header Host $host。
    proxy: {
      '/api': { target: 'http://127.0.0.1:4317', changeOrigin: false },
      '/uploads': { target: 'http://127.0.0.1:4317', changeOrigin: false },
    },
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        // 3D 主场景页
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        // 纯 HTML 简版页：弱网、无 WebGL、搜索引擎和 IM 预览的落地页
        lite: fileURLToPath(new URL('lite.html', import.meta.url)),
        // 后台管理页
        admin: fileURLToPath(new URL('admin.html', import.meta.url))
      }
    }
  }
});