import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

/** 官方插件统一 React 技术栈：dev 与 build-plugin.mjs 注入保持一致的 JSX automatic 转换 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  // AI 助手带着 echarts / mermaid / @a2ui，按需加载的包要在冷启动就预构建，
  // 否则 Vite 会在首屏之后重新优化并整页重载（和数据库插件同样的处理）
  optimizeDeps: {
    include: [
      'react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 
      'mermaid', 'echarts', '@enest/ai-assistant', '@a2ui/react', '@a2ui/web_core', '@a2ui/agent', 'zod'
    ]
  },
  resolve: { alias: { '@ssh': fileURLToPath(new URL('./src', import.meta.url)) } }
})
