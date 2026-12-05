/**
 * adapters.ts — AI CLI 应用白名单：路径展开、活跃判定与会话/资产目录声明
 */
import { join } from 'node:path'
import type { AgentAdapter } from './contracts'

export interface AdapterFsDeps {
  existsSync(path: string): boolean
  readFileSync(path: string, encoding: BufferEncoding): string
}

/** claude-code 会话目录结构白名单（对齐 cc-switch session_usage / session_manager）：
 * 白名单根即 ~/.claude/projects，相对路径形如：
 * <项目目录>/xxx.jsonl（主会话）或 <项目目录>/<sessionId>/subagents/…/xxx.jsonl（子 agent）
 * 项目目录为编码后的路径（本机实测可为单段 `-` 或多段编码），至少一段且文件 .jsonl 结尾。
 */
function claudeSessionMatch(relPath: string): boolean {
  const segs = relPath.split('/').filter(Boolean)
  return segs.length >= 2 && segs[segs.length - 1].endsWith('.jsonl')
}

/** zcode 会话白名单：rollout 根下平铺的 model-io-sess_<id>.jsonl（含子代理会话，同前缀） */
function zcodeSessionMatch(relPath: string): boolean {
  const segs = relPath.split('/').filter(Boolean)
  return segs.length === 1 && /^model-io-sess_[A-Za-z0-9_-]+\.jsonl$/.test(segs[0])
}

/** 11 应用白名单（路径展开硬编码；新增应用必须改此处） */
export function createAgentAdapters(HOME: string, desktopRoot: string, fs: AdapterFsDeps): AgentAdapter[] {
  const CLAUDE_DIR = join(HOME, '.claude')
  const MAC_CLAUDE_DESKTOP = join(desktopRoot, 'Claude', 'claude_desktop_config.json')
  const { existsSync, readFileSync } = fs
  return [
    {
      app: 'claude-code',
      name: 'Claude Code',
      configPaths: [join(CLAUDE_DIR, 'settings.json'), join(HOME, '.claude.json')],
      formats: ['json', 'json'],
      // 活跃 = settings.json 存在（env 注入型配置；cc-switch 切换器活跃时含 127.0.0.1 代理指向）
      isActive: () => existsSync(join(CLAUDE_DIR, 'settings.json')),
      sessionDirs: [join(CLAUDE_DIR, 'projects')],
      sessionMatch: claudeSessionMatch
    },
    {
      app: 'claude-desktop',
      name: 'Claude Desktop',
      configPaths: [MAC_CLAUDE_DESKTOP],
      formats: ['json'],
      isActive: () => existsSync(MAC_CLAUDE_DESKTOP)
    },
    {
      app: 'codex',
      name: 'Codex CLI',
      configPaths: [join(HOME, '.codex', 'config.toml'), join(HOME, '.codex', 'auth.json')],
      formats: ['toml', 'json'],
      sessionDirs: [join(HOME, '.codex', 'sessions'), join(HOME, '.codex', 'archived_sessions')],
      // 资产通道：pets 子目录（Codex 桌面宠物包 = pets/<id>/{pet.json,spritesheet.webp}）
      assetRoot: join(HOME, '.codex'),
      assetSubdirs: ['pets'],
      // 活跃 = auth.json 存在登录材料（tokens 或 OPENAI_API_KEY）
      isActive: () => {
        const authPath = join(HOME, '.codex', 'auth.json')
        if (!existsSync(authPath)) return false
        try {
          const auth = JSON.parse(readFileSync(authPath, 'utf-8')) as Record<string, unknown>
          if (auth.auth_mode === 'chatgpt' && auth.tokens && typeof auth.tokens === 'object') return true
          return typeof auth.OPENAI_API_KEY === 'string' && (auth.OPENAI_API_KEY as string).length > 0
        } catch {
          return false
        }
      }
    },
    {
      app: 'gemini-cli',
      name: 'Gemini CLI',
      configPaths: [join(HOME, '.gemini', 'settings.json')],
      formats: ['json'],
      isActive: () => existsSync(join(HOME, '.gemini', 'settings.json')),
      sessionDirs: [join(HOME, '.gemini', 'tmp')]
    },
    {
      app: 'grok-build',
      name: 'Grok Build',
      configPaths: [join(HOME, '.grok', 'config.toml')],
      formats: ['toml'],
      isActive: () => existsSync(join(HOME, '.grok', 'config.toml'))
    },
    {
      app: 'opencode',
      name: 'OpenCode',
      configPaths: [join(HOME, '.opencode', 'opencode.json')],
      formats: ['json'],
      isActive: () => existsSync(join(HOME, '.opencode', 'opencode.json')),
      sessionDirs: [join(HOME, '.local', 'share', 'opencode')]
    },
    {
      app: 'openclaw',
      name: 'OpenClaw',
      configPaths: [join(HOME, '.openclaw', 'openclaw.json')],
      formats: ['json'],
      isActive: () => existsSync(join(HOME, '.openclaw', 'openclaw.json')),
      sessionDirs: [join(HOME, '.openclaw', 'sessions')]
    },
    {
      app: 'hermes',
      name: 'Hermes',
      configPaths: [join(HOME, '.hermes', 'config.yaml')],
      formats: ['yaml'],
      isActive: () => existsSync(join(HOME, '.hermes', 'config.yaml'))
    },
    {
      app: 'pi',
      name: 'Pi',
      configPaths: [join(HOME, '.pi', 'pi.json')],
      formats: ['json'],
      isActive: () => existsSync(join(HOME, '.pi', 'pi.json')),
      sessionDirs: [join(HOME, '.pi', 'sessions')]
    },
    {
      app: 'minimax-code',
      name: 'MiniMax Code',
      configPaths: [join(HOME, '.mcode', 'mcode.json')],
      formats: ['json'],
      isActive: () => existsSync(join(HOME, '.mcode', 'mcode.json'))
    },
    {
      app: 'zcode',
      name: 'ZCode',
      // magpie 网关的「已应用供应商」清单：只允许写 zcode 段（providers.json 含密钥，绝不开白名单）
      configPaths: [join(HOME, '.config', 'magpie', 'applied.json')],
      formats: ['json'],
      isActive: () => existsSync(join(HOME, '.config', 'magpie', 'applied.json')),
      // 会话用量：rollout/model-io-sess_*.jsonl（每次模型调用一行，response.usage）
      sessionDirs: [join(HOME, '.zcode', 'cli', 'rollout')],
      sessionMatch: zcodeSessionMatch
    }
  ]
}

export function findAdapterIn(adapters: AgentAdapter[], app: string): AgentAdapter {
  const adapter = adapters.find(a => a.app === app)
  if (!adapter) {
    const allowed = adapters.map(a => a.app).join(', ')
    throw new Error(`unknown app "${app}" (allowed: ${allowed})`)
  }
  return adapter
}
