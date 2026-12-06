import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig } from 'vite'
import { nativeSurfacesAssets } from '@enest/native-surfaces/vite'

const require = createRequire(import.meta.url)
// 仅 WASM 且「运行时由外部提供」的入口没有公开子路径导出；借公开的 /wasm 入口定位 dist 目录后取同目录文件，
// 既不写死绝对路径，也不依赖该包被提升到哪一层 node_modules。
const ortWasmExternalEntry = join(dirname(require.resolve('onnxruntime-web/wasm')), 'ort.wasm.min.mjs')

/** 官方插件统一 React 技术栈：dev 与 build-plugin.mjs 注入保持一致的 JSX automatic 转换 */
export default defineConfig({
  plugins: [nativeSurfacesAssets()],
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [
      // 截图取字只用 WebAssembly，Worker 与 ppu-paddle-ocr 必须拿到同一份运行时。
      // 选「运行时由外部提供」的入口：它不带 wasm 资源引用，打包器不会再发出一份带哈希的运行时副本，
      // 加载器与二进制由 Worker 按固定路径从 assets/vendor/ort/ 读取。
      { find: /^onnxruntime-web$/, replacement: ortWasmExternalEntry }
    ]
  }
})
