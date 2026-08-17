import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite 建置輸出到 build/(避免與 electron-builder 的 dist/ 衝突)
export default defineConfig({
  plugins: [react()],
  base: './',   // 相對路徑,供 Electron loadFile 使用
  build: {
    outDir: 'build',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
