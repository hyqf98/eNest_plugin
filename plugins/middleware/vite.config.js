import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: { alias: { '@mw': fileURLToPath(new URL('./src/js', import.meta.url)) } },
  /** 官方插件统一 React 技术栈：dev 与 build-plugin.mjs 注入保持一致的 JSX automatic 转换 */
  esbuild: { jsx: 'automatic' },
  // AI 助手带着 echarts / mermaid / @a2ui，按需加载的包要在冷启动就预构建，
  // 否则 Vite 会在首屏之后重新优化并整页重载（和数据库插件同样的处理）
  optimizeDeps: {
    include: [
      'react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', '@radix-ui/react-toggle-group',
      'mermaid', 'echarts', '@enest/ai-assistant', '@a2ui/react', '@a2ui/web_core', '@a2ui/agent', 'zod'
    ]
  }
})
