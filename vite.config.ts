import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Tauri 开发时前端固定跑在 1420，端口被占用就报错而不是悄悄换端口
// （换了端口 Tauri 连不上，界面会白屏 —— 那种「白屏」最难查）。
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    // Tauri 桌面端只用 WebView2，不需要兼容老浏览器
    target: 'chrome110',
    sourcemap: false,
  },
});
