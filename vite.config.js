import { defineConfig } from 'vite';

// AIの背景消しを速く動かすための見出し。公開先ではfirebase.jsonが同じものを付ける。
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
// 公開先によっては.mjsをJavaScriptとして返さないので、名前を.jsにして置く
const output = { assetFileNames: (a) => (a.names?.[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]') };
export default defineConfig({
  base: './',
  worker: { format: 'es', rolldownOptions: { output } },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900, rolldownOptions: { output } },
  server: { headers }, preview: { headers },
});
