import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { generateExecutionParser } from './scripts/generate-execution-parser.mjs'

/** 保留 @db alias；JSX automatic 与 build-plugin.mjs 注入保持一致（dev/build 等价） */
export default defineConfig({
  plugins: [{
    name: 'database-execution-parser',
    configResolved() { generateExecutionParser() },
  }],
  resolve: { alias: { '@db': fileURLToPath(new URL('./src/js', import.meta.url)) } },
  // 开发服务与插件构建共用同一份依赖清单：冷启动期间漏掉按需加载的包，
  // Vite 会在首屏加载后重新优化并整页重载，打断宿主正在等待的首次激活。
  optimizeDeps: {
    include: [
      'react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', '@radix-ui/react-toggle-group',
      'sql-formatter', 'markdown-it', 'mermaid', 'echarts', 'lossless-json',
      '@a2ui/react', '@a2ui/web_core', '@a2ui/agent', '@enest/ai-assistant'
    ]
  },
  esbuild: { jsx: 'automatic' },
})
