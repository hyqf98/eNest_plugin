/**
 * adapters.ts — AI CLI 应用白名单：路径展开、活跃判定与会话/资产目录声明
 *
 * 路径对照 cc-switch 原版（src-tauri/src/*_config.rs）与 magpie（internal/appdir）：
 * 1. 各应用默认把配置放在用户目录下，支持改位置的应用优先读它自己的环境变量。
 * 2. 相对路径的环境变量按未设置处理：应用把它当成相对运行目录，这里无从得知。
 * 3. 桌面应用的配置在 %APPDATA% / %LOCALAPPDATA%（Windows）或 ~/Library/Application Support（macOS）。
 */
import { join } from 'node:path'
import type { AgentAdapter } from './contracts'

export interface AdapterFsDeps {
  existsSync(path: string): boolean
  readFileSync(path: string, encoding: BufferEncoding): string
}

/** 一次解析出的平台与各应用配置目录，适配器与安全文件层共用 */
export interface AdapterEnv {
  platform: NodeJS.Platform
  home: string
  /** 桌面应用数据目录：Windows %APPDATA%，macOS Application Support，Linux XDG 配置目录 */
  desktopRoot: string
  /** Claude 桌面版候选目录，按优先级排列 */
  claudeDesktop: string[]
  claudeCode: string
  codex: string
  grok: string
  opencode: string
  hermes: string
  pi: string
  minimax: string
  /** ZCode 数据目录：默认是用户目录，被用户挪走时是另一个绝对路径 */
  zcodeData: string
}

/** 读目录型环境变量：去空白、展开 ~；空值或相对路径按未设置 */
function dirVar(env: Record<string, string | undefined>, name: string, home: string): string | undefined {
  const raw = env[name]?.trim()
  if (!raw) return undefined
  let value = raw
  if (raw === '~') value = home
  else if (raw.startsWith('~/') || raw.startsWith('~\\')) value = join(home, raw.slice(2))
  const absolute = /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\')
  return absolute ? value : undefined
}

/** 解析各应用配置目录；platform / env 可注入供测试，缺省取当前进程 */
export function resolveAdapterEnv(options: { home: string; platform?: NodeJS.Platform; env?: Record<string, string | undefined> }): AdapterEnv {
  const home = options.home
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const windows = platform === 'win32'
  const configRoot = dirVar(env, 'XDG_CONFIG_HOME', home) ?? join(home, '.config')
  const localAppData = windows ? (dirVar(env, 'LOCALAPPDATA', home) ?? join(home, 'AppData', 'Local')) : ''
  const desktopRoot = windows
    ? (dirVar(env, 'APPDATA', home) ?? join(home, 'AppData', 'Roaming'))
    : platform === 'darwin' ? join(home, 'Library', 'Application Support') : configRoot
  return {
    platform, home, desktopRoot,
    // 商店版把数据放在包目录下，所以 Windows 给两个位置
    claudeDesktop: windows
      ? [join(localAppData, 'Claude'), join(desktopRoot, 'Claude')]
      : [join(desktopRoot, 'Claude')],
    claudeCode: dirVar(env, 'CLAUDE_CONFIG_DIR', home) ?? join(home, '.claude'),
    codex: dirVar(env, 'CODEX_HOME', home) ?? join(home, '.codex'),
    grok: dirVar(env, 'GROK_HOME', home) ?? join(home, '.grok'),
    opencode: dirVar(env, 'OPENCODE_CONFIG_DIR', home) ?? join(configRoot, 'opencode'),
    // Hermes 在 Windows 的默认目录不在用户目录下
    hermes: dirVar(env, 'HERMES_HOME', home) ?? (windows ? join(localAppData, 'hermes') : join(home, '.hermes')),
    pi: dirVar(env, 'PI_CODING_AGENT_DIR', home) ?? join(home, '.pi', 'agent'),
    minimax: dirVar(env, 'MINIMAX_DATA_DIR', home) ?? dirVar(env, 'MAVIS_DATA_DIR', home) ?? join(home, '.minimax'),
    zcodeData: home
  }
}

/** 适配器集合里落在用户目录之外的根目录；环境变量把配置指到别处时才有内容 */
export function adapterExtraRoots(ctx: AdapterEnv): string[] {
  const paths = [ctx.desktopRoot, ...ctx.claudeDesktop, ctx.claudeCode, ctx.codex, ctx.grok, ctx.opencode, ctx.hermes, ctx.pi, ctx.minimax, ctx.zcodeData]
  return [...new Set(paths.filter(path => {
    const delta = path.length > ctx.home.length ? path.slice(ctx.home.length) : ''
    return !(path === ctx.home || delta.startsWith('/') || delta.startsWith('\\'))
  }))]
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

/**
 * 11 应用白名单（路径在此展开；新增应用必须改此处）。
 * env 缺省按当前进程解析；ZCode 的数据目录可能被用户挪走，读 setting.json 里的 dataBaseDir。
 */
export function createAgentAdapters(HOME: string, desktopRoot: string, fs: AdapterFsDeps, envIn?: AdapterEnv): AgentAdapter[] {
  const env = envIn ?? resolveAdapterEnv({ home: HOME })
  const { existsSync, readFileSync } = fs
  const CLAUDE_DIR = env.claudeCode
  const zcodeData = (() => {
    const setting = join(HOME, '.zcode', 'v2', 'setting.json')
    if (!existsSync(setting)) return HOME
    try {
      const dir = String(JSON.parse(readFileSync(setting, 'utf-8'))?.dataBaseDir ?? '').trim()
      return dir && (dir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dir)) ? dir : HOME
    } catch {
      return HOME
    }
  })()
  const ZCODE_DIR = join(zcodeData, '.zcode')
  const claudeDesktopConfig = env.claudeDesktop
    .map(dir => join(dir, 'claude_desktop_config.json'))
    .find(path => existsSync(path)) ?? join(env.claudeDesktop[0], 'claude_desktop_config.json')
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
      configPaths: [claudeDesktopConfig],
      formats: ['json'],
      isActive: () => existsSync(claudeDesktopConfig)
    },
    {
      app: 'codex',
      name: 'Codex CLI',
      configPaths: [join(env.codex, 'config.toml'), join(env.codex, 'auth.json')],
      formats: ['toml', 'json'],
      sessionDirs: [join(env.codex, 'sessions'), join(env.codex, 'archived_sessions')],
      // 资产通道：pets 子目录（Codex 桌面宠物包 = pets/<id>/{pet.json,spritesheet.webp}）
      assetRoot: env.codex,
      assetSubdirs: ['pets'],
      // 活跃 = 有登录材料：auth.json 里有 ChatGPT 登录或 API Key；
      // 或者没有 auth.json，但 config.toml 的供应商表里直接写了令牌（magpie 这类网关工具的写法）
      isActive: () => {
        const authPath = join(env.codex, 'auth.json')
        if (existsSync(authPath)) {
          try {
            const auth = JSON.parse(readFileSync(authPath, 'utf-8')) as Record<string, unknown>
            if (auth.auth_mode === 'chatgpt' && auth.tokens && typeof auth.tokens === 'object') return true
            if (typeof auth.OPENAI_API_KEY === 'string' && auth.OPENAI_API_KEY.length > 0) return true
          } catch {
            return false
          }
        }
        const configPath = join(env.codex, 'config.toml')
        if (!existsSync(configPath)) return false
        return /^\s*experimental_bearer_token\s*=\s*["'][^"']+["']/m.test(readFileSync(configPath, 'utf-8'))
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
      configPaths: [join(env.grok, 'config.toml')],
      formats: ['toml'],
      isActive: () => existsSync(join(env.grok, 'config.toml'))
    },
    {
      app: 'opencode',
      name: 'OpenCode',
      // OpenCode 在所有平台都读 XDG 风格目录（macOS 也是 ~/.config），文件名可能是 opencode.jsonc
      configPaths: [join(env.opencode, 'opencode.json'), join(env.opencode, 'opencode.jsonc')],
      formats: ['json', 'json'],
      isInstalled: () => existsSync(join(env.opencode, 'opencode.json')) || existsSync(join(env.opencode, 'opencode.jsonc')),
      isActive: () => existsSync(join(env.opencode, 'opencode.json')) || existsSync(join(env.opencode, 'opencode.jsonc')),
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
      configPaths: [join(env.hermes, 'config.yaml')],
      formats: ['yaml'],
      isActive: () => existsSync(join(env.hermes, 'config.yaml'))
    },
    {
      app: 'pi',
      name: 'Pi',
      // Pi 的供应商在 models.json，默认供应商在 settings.json
      configPaths: [join(env.pi, 'models.json'), join(env.pi, 'settings.json')],
      formats: ['json', 'json'],
      isActive: () => existsSync(join(env.pi, 'models.json')),
      sessionDirs: [join(env.pi, 'sessions')]
    },
    {
      app: 'minimax-code',
      name: 'MiniMax Code',
      configPaths: [join(env.minimax, 'config.yaml')],
      formats: ['yaml'],
      isActive: () => existsSync(join(env.minimax, 'config.yaml'))
    },
    {
      app: 'zcode',
      name: 'ZCode',
      // 供应商规则在 provider_config.json（含 API Key，列表只取名称、端点、模型，密钥仅在编辑回显时按需读取）；
      // 旧版 ZCode 的供应商在 config.json 的 provider 段
      configPaths: [join(ZCODE_DIR, 'v2', 'provider_config.json'), join(ZCODE_DIR, 'v2', 'config.json')],
      formats: ['json', 'json'],
      // 旧版 ZCode 只有 config.json，没有 provider_config.json
      isInstalled: () => existsSync(join(ZCODE_DIR, 'v2', 'provider_config.json')) || existsSync(join(ZCODE_DIR, 'v2', 'config.json')),
      isActive: () => existsSync(join(ZCODE_DIR, 'v2', 'provider_config.json')),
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
