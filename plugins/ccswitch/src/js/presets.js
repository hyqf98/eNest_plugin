/**
 * com.github.eNest.ccswitch — 内置预设库
 * 端点、模型与模型参数对照 cc-switch（Apache-2.0）各应用最新预设整理（不含任何密钥）；
 * 支持后续远程更新（结构预留 url+version）。
 * 命名空间挂 window.CCS.presets。
 */
/* 预设结构：
   { id, name, tag, baseUrl, model, apps: [...], quotaEndpoint?,
     modelDisplayName?, modelMeta?: { inputModalities, contextWindow, maxOutputTokens },
     modelFetch?, customKv?: [{ key, value }], reasoningEffort? }
   - tag: 官方 / DeepSeek / GLM / Kimi / Qwen / OpenRouter / SiliconFlow / 云厂商 / 社区中转 / 自建
   - quotaEndpoint: 余额查询端点（有则 UI 显示余额入口）
   - modelFetch: 模型拉取参数（完整 URL / API 格式 / 认证方式 / 请求头 / UA / 非聊天模型）
   - customKv: 应用专属 KV（Claude Code 写入 env） */

const meta = (inputModalities, contextWindow = 0, maxOutputTokens = 0) => ({
  inputModalities,
  contextWindow,
  maxOutputTokens,
})

const PRESETS = [
  // —— 官方 ——
  {
    id: 'official-anthropic', name: 'Anthropic 官方', tag: '官方', baseUrl: '', model: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    modelFetch: { modelsUrl: 'https://api.anthropic.com/v1/models', apiFormat: 'anthropic', authMode: 'anthropic' },
    apps: ['claude-code']
  },
  {
    id: 'official-openai', name: 'OpenAI 官方 API', tag: '官方', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.1-sol',
    modelDisplayName: 'GPT-6.1 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex']
  },
  {
    id: 'official-google', name: 'Google Gemini 官方', tag: '官方', baseUrl: '', model: 'gemini-3.8-flash',
    modelDisplayName: 'Gemini 3.8 Flash', modelMeta: meta(['text', 'image'], 1048576, 65536),
    modelFetch: { modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', apiFormat: 'gemini', authMode: 'google' },
    apps: ['gemini-cli']
  },
  {
    id: 'official-xai', name: 'xAI 官方', tag: '官方', baseUrl: 'https://api.x.ai/v1', model: 'grok-4.7',
    modelDisplayName: 'Grok 4.7', modelMeta: meta(['text', 'image'], 256000, 0),
    apps: ['grok-build']
  },

  // —— DeepSeek ——
  {
    id: 'deepseek-official', name: 'DeepSeek 官方（Codex / Hermes）', tag: 'DeepSeek', baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash', modelDisplayName: 'DeepSeek V4.1 Flash',
    modelMeta: meta(['text', 'image'], 1048576, 384000),
    modelFetch: { modelsUrl: 'https://api.deepseek.com/models' },
    apps: ['codex', 'hermes'], quotaEndpoint: 'https://api.deepseek.com/user/balance'
  },
  {
    id: 'deepseek-anthropic', name: 'DeepSeek（Anthropic 格式）', tag: 'DeepSeek', baseUrl: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-flash', modelDisplayName: 'DeepSeek V4.1 Flash',
    modelMeta: meta(['text', 'image'], 1048576, 384000),
    modelFetch: { modelsUrl: 'https://api.deepseek.com/models' },
    apps: ['claude-code'], quotaEndpoint: 'https://api.deepseek.com/user/balance'
  },
  {
    id: 'deepseek-openai', name: 'DeepSeek 官方（OpenAI 兼容）', tag: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash', modelDisplayName: 'DeepSeek V4.1 Flash',
    modelMeta: meta(['text', 'image'], 1048576, 384000),
    modelFetch: { modelsUrl: 'https://api.deepseek.com/models' },
    apps: ['opencode', 'pi'], quotaEndpoint: 'https://api.deepseek.com/user/balance'
  },

  // —— GLM（智谱）——
  {
    id: 'glm-official', name: '智谱 GLM（Claude Code）', tag: 'GLM', baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    model: 'glm-5.3', modelDisplayName: 'GLM-5.3', modelMeta: meta(['text'], 1048576, 128000),
    apps: ['claude-code'], quotaEndpoint: 'https://open.bigmodel.cn/api/paas/v4/users/balance'
  },
  {
    id: 'glm-coding-plan', name: '智谱 GLM Coding Plan（OpenAI 格式）', tag: 'GLM', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    model: 'glm-5.3', modelDisplayName: 'GLM-5.3', modelMeta: meta(['text'], 1048576, 128000),
    apps: ['opencode', 'pi'], quotaEndpoint: 'https://open.bigmodel.cn/api/paas/v4/users/balance'
  },
  {
    id: 'glm-bigmodel-openai', name: '智谱 GLM（Responses / Codex）', tag: 'GLM', baseUrl: 'https://open.bigmodel.cn/api/v1',
    model: 'glm-5.3', modelDisplayName: 'GLM-5.3', modelMeta: meta(['text'], 1048576, 128000),
    apps: ['codex'], quotaEndpoint: 'https://open.bigmodel.cn/api/paas/v4/users/balance'
  },
  {
    id: 'glm-global', name: '智谱 GLM 国际站（z.ai）', tag: 'GLM', baseUrl: 'https://api.z.ai/api/anthropic',
    model: 'glm-5.3', modelDisplayName: 'GLM-5.3', modelMeta: meta(['text'], 1048576, 128000),
    apps: ['claude-code']
  },
  {
    id: 'glm-global-coding', name: '智谱 GLM 国际站 Coding Plan', tag: 'GLM', baseUrl: 'https://api.z.ai/api/coding/paas/v4',
    model: 'glm-5.3', modelDisplayName: 'GLM-5.3', modelMeta: meta(['text'], 1048576, 128000),
    apps: ['opencode', 'pi']
  },

  // —— Kimi（月之暗面）——
  {
    id: 'kimi-official', name: 'Kimi 官方（Claude Code）', tag: 'Kimi', baseUrl: 'https://api.moonshot.cn/anthropic',
    model: 'kimi-k3.1-pro', modelDisplayName: 'Kimi K3.1 Pro',
    modelMeta: meta(['text', 'image'], 1048576, 131072),
    modelFetch: { modelsUrl: 'https://api.moonshot.cn/v1/models' },
    apps: ['claude-code']
  },
  {
    id: 'kimi-openai', name: 'Kimi 官方（OpenAI / Responses）', tag: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1',
    model: 'kimi-k3', modelDisplayName: 'Kimi K3',
    modelMeta: meta(['text', 'image'], 1048576, 131072),
    modelFetch: { modelsUrl: 'https://api.moonshot.cn/v1/models' },
    apps: ['codex', 'opencode', 'pi', 'hermes']
  },
  {
    id: 'kimi-openai-global', name: 'Kimi 国际站（OpenAI / Responses）', tag: 'Kimi', baseUrl: 'https://api.moonshot.ai/v1',
    model: 'kimi-k3', modelDisplayName: 'Kimi K3',
    modelMeta: meta(['text', 'image'], 1048576, 131072),
    modelFetch: { modelsUrl: 'https://api.moonshot.ai/v1/models' },
    apps: ['codex', 'opencode', 'pi', 'hermes']
  },
  {
    id: 'kimi-anthropic-cn', name: 'Kimi For Coding（Claude Code）', tag: 'Kimi', baseUrl: 'https://api.kimi.com/coding/',
    model: 'kimi-for-coding', modelDisplayName: 'Kimi For Coding',
    modelMeta: meta(['text', 'image'], 262144, 32768),
    customKv: [
      { key: 'CLAUDE_CODE_MAX_CONTEXT_TOKENS', value: '262144' },
      { key: 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', value: '262144' },
    ],
    apps: ['claude-code']
  },
  {
    id: 'kimi-coding-codex', name: 'Kimi For Coding（Codex）', tag: 'Kimi', baseUrl: 'https://api.kimi.com/coding/v1',
    model: 'kimi-for-coding', modelDisplayName: 'Kimi For Coding',
    modelMeta: meta(['text', 'image'], 1048576, 32768),
    apps: ['codex']
  },

  // —— Qwen（阿里）——
  {
    id: 'qwen-official', name: '阿里云百炼 Qwen（Claude Code）', tag: 'Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic',
    model: 'qwen3.8-max', modelDisplayName: 'Qwen3.8 Max',
    modelMeta: meta(['text', 'image', 'video'], 983616, 131072),
    modelFetch: { modelsUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/models' },
    apps: ['claude-code']
  },
  {
    id: 'qwen-openai', name: '阿里云百炼 Qwen（OpenAI / Responses）', tag: 'Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen3.8-max', modelDisplayName: 'Qwen3.8 Max',
    modelMeta: meta(['text', 'image', 'video'], 983616, 131072),
    modelFetch: { modelsUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/models' },
    apps: ['codex', 'opencode', 'pi', 'hermes']
  },
  {
    id: 'qwen-intl', name: 'Qwen 国际站（QwenCloud）', tag: 'Qwen',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    model: 'qwen3.8-max', modelDisplayName: 'Qwen3.8 Max',
    modelMeta: meta(['text', 'image', 'video'], 983616, 131072),
    modelFetch: { modelsUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models' },
    apps: ['codex', 'opencode', 'pi']
  },

  // —— OpenRouter ——
  {
    id: 'openrouter-main', name: 'OpenRouter（Claude Sonnet 5.5）', tag: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-5.5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    apps: ['codex', 'opencode', 'pi', 'hermes'], quotaEndpoint: 'https://openrouter.ai/api/v1/credits'
  },
  {
    id: 'openrouter-gpt5', name: 'OpenRouter（GPT-6.2 Sol）', tag: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex', 'opencode'], quotaEndpoint: 'https://openrouter.ai/api/v1/credits'
  },

  // —— SiliconFlow（硅基流动）——
  {
    id: 'siliconflow-kimi', name: 'SiliconFlow Kimi K3', tag: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1', model: 'moonshotai/kimi-k3',
    modelDisplayName: 'Kimi K3', modelMeta: meta(['text', 'image'], 1048576, 131072),
    apps: ['opencode', 'pi']
  },
  {
    id: 'siliconflow-deepseek', name: 'SiliconFlow DeepSeek V4 Flash', tag: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4-Flash',
    modelDisplayName: 'DeepSeek V4 Flash', modelMeta: meta(['text'], 1048576, 384000),
    apps: ['opencode', 'pi']
  },
  {
    id: 'siliconflow-qwen', name: 'SiliconFlow 国际站 MiniMax M3', tag: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.com/v1', model: 'MiniMaxAI/MiniMax-M3',
    modelDisplayName: 'MiniMax M3', modelMeta: meta(['text', 'image'], 1048576, 131072),
    apps: ['opencode', 'pi']
  },

  // —— 云厂商 ——
  {
    id: 'volces-doubao', name: '火山方舟 Doubao Seed 2.1 Pro', tag: '云厂商',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-1-pro-260915',
    modelDisplayName: 'Doubao Seed 2.1 Pro', modelMeta: meta(['text'], 262144, 0),
    apps: ['opencode', 'pi', 'hermes']
  },
  {
    id: 'volces-doubao-cc', name: '火山方舟（Claude Code）', tag: '云厂商',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/compatible', model: 'doubao-seed-2-1-pro-260915',
    modelDisplayName: 'Doubao Seed 2.1 Pro', modelMeta: meta(['text'], 262144, 0),
    apps: ['claude-code']
  },
  {
    id: 'volces-coding-plan', name: '火山 Coding Plan（Claude Code）', tag: '云厂商',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding', model: 'ark-code-latest',
    modelDisplayName: 'Volcengine Coding Plan', modelMeta: meta(['text'], 262144, 0),
    apps: ['claude-code']
  },
  {
    id: 'volces-agent-plan', name: '火山 Agent Plan（Claude Code）', tag: '云厂商',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/plan', model: 'ark-code-latest',
    modelDisplayName: 'Volcengine Agent Plan', modelMeta: meta(['text'], 262144, 0),
    apps: ['claude-code']
  },
  {
    id: 'tencent-hunyuan', name: '腾讯 Token Plan（Claude Code）', tag: '云厂商',
    baseUrl: 'https://api.lkeap.cloud.tencent.com/plan/anthropic', model: 'tc-code-latest',
    modelDisplayName: 'Tencent Auto', modelMeta: meta(['text'], 196608, 0),
    modelFetch: { modelsUrl: 'https://api.lkeap.cloud.tencent.com/plan/v3/models' },
    apps: ['claude-code']
  },
  {
    id: 'baidu-qianfan', name: '百度千帆（Responses）', tag: '云厂商',
    baseUrl: 'https://qianfan.baidubce.com/v2', model: 'deepseek-v4-flash',
    modelDisplayName: 'DeepSeek V4 Flash', modelMeta: meta(['text'], 1048576, 0),
    modelFetch: { modelsUrl: 'https://qianfan.baidubce.com/v2/models' },
    apps: ['codex', 'opencode']
  },
  {
    id: 'baidu-qianfan-claude', name: '百度千帆 Coding Plan（Claude Code）', tag: '云厂商',
    baseUrl: 'https://qianfan.baidubce.com/anthropic/coding', model: 'qianfan-code-latest',
    modelDisplayName: 'Qianfan Coding Plan', modelMeta: meta(['text'], 0, 0),
    apps: ['claude-code']
  },
  {
    id: 'stepfun', name: '阶跃星辰 StepFun API', tag: '云厂商',
    baseUrl: 'https://api.stepfun.com/v1', model: 'step-3.7-flash',
    modelDisplayName: 'Step 3.7 Flash', modelMeta: meta(['text'], 262144, 0),
    apps: ['codex', 'opencode', 'pi']
  },
  {
    id: 'stepfun-claude', name: '阶跃星辰 StepFun Coding Plan（Claude Code）', tag: '云厂商',
    baseUrl: 'https://api.stepfun.com/step_plan', model: 'step-5-preview',
    modelDisplayName: 'Step 5 Preview', modelMeta: meta(['text'], 0, 0),
    apps: ['claude-code']
  },
  {
    id: 'minimax-official', name: 'MiniMax 官方（国内站）', tag: '云厂商',
    baseUrl: 'https://api.minimax.cn/v1', model: 'MiniMax-M4',
    modelDisplayName: 'MiniMax M4', modelMeta: meta(['text', 'image'], 1000000, 131072),
    apps: ['codex', 'opencode', 'pi', 'minimax-code', 'hermes']
  },
  {
    id: 'minimax-global', name: 'MiniMax 官方（国际站）', tag: '云厂商',
    baseUrl: 'https://api.minimax.io/v1', model: 'MiniMax-M4',
    modelDisplayName: 'MiniMax M4', modelMeta: meta(['text', 'image'], 1000000, 131072),
    apps: ['codex', 'opencode', 'pi']
  },
  {
    id: 'minimax-anthropic', name: 'MiniMax 官方（Claude Code · 国内站）', tag: '云厂商',
    baseUrl: 'https://api.minimax.cn/anthropic', model: 'MiniMax-M4',
    modelDisplayName: 'MiniMax M4', modelMeta: meta(['text', 'image'], 1000000, 131072),
    apps: ['claude-code']
  },
  {
    id: 'minimax-anthropic-global', name: 'MiniMax 官方（Claude Code · 国际站）', tag: '云厂商',
    baseUrl: 'https://api.minimax.io/anthropic', model: 'MiniMax-M4',
    modelDisplayName: 'MiniMax M4', modelMeta: meta(['text', 'image'], 1000000, 131072),
    apps: ['claude-code']
  },

  // —— 社区中转（端点取自 cc-switch 现行预设）——
  {
    id: 'packycode', name: 'PackyCode（Claude Code）', tag: '社区中转',
    baseUrl: 'https://www.packyapi.net', model: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    apps: ['claude-code']
  },
  {
    id: 'packycode-codex', name: 'PackyCode（Codex）', tag: '社区中转',
    baseUrl: 'https://www.packyapi.net/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex']
  },
  {
    id: 'packycode-gemini', name: 'PackyCode（Gemini CLI）', tag: '社区中转',
    baseUrl: 'https://www.packyapi.net', model: 'gemini-3.8-flash',
    modelDisplayName: 'Gemini 3.8 Flash', modelMeta: meta(['text', 'image'], 1048576, 65536),
    apps: ['gemini-cli']
  },
  {
    id: 'aicodemirror', name: 'AI Code Mirror（Claude Code）', tag: '社区中转',
    baseUrl: 'https://api.aicodemirror.net', model: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    apps: ['claude-code']
  },
  {
    id: 'aicodemirror-codex', name: 'AI Code Mirror（Codex）', tag: '社区中转',
    baseUrl: 'https://api.aicodemirror.net/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex']
  },
  {
    id: 'apinebula', name: 'APINebula（Claude Code）', tag: '社区中转',
    baseUrl: 'https://apinebula.cc', model: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    apps: ['claude-code']
  },
  {
    id: 'apinebula-codex', name: 'APINebula（Codex）', tag: '社区中转',
    baseUrl: 'https://apinebula.cc/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex']
  },
  {
    id: 'apinebula-opencode', name: 'APINebula（OpenAI 兼容）', tag: '社区中转',
    baseUrl: 'https://apinebula.cc/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['opencode', 'pi']
  },
  {
    id: 'patewayai', name: 'PatewayAI（Claude Code）', tag: '社区中转',
    baseUrl: 'https://api.pateway.ai', model: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    apps: ['claude-code']
  },
  {
    id: 'patewayai-codex', name: 'PatewayAI（Codex）', tag: '社区中转',
    baseUrl: 'https://api.pateway.ai/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex']
  },
  {
    id: 'modelflare', name: 'Modelflare（Claude Code）', tag: '社区中转',
    baseUrl: 'https://modelflare.dev', model: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5', modelMeta: meta(['text', 'image'], 1000000, 128000),
    apps: ['claude-code']
  },
  {
    id: 'modelflare-codex', name: 'Modelflare（Codex）', tag: '社区中转',
    baseUrl: 'https://modelflare.dev/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex']
  },

  // —— 自建 / 本地 ——
  {
    id: 'new-api-self', name: 'New API 自建中转（OpenAI 兼容）', tag: '自建',
    baseUrl: 'https://your-new-api.example.com/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex', 'opencode', 'pi']
  },
  {
    id: 'oneapi-self', name: 'One API 自建中转', tag: '自建',
    baseUrl: 'https://your-oneapi.example.com/v1', model: 'deepseek-flash',
    modelDisplayName: 'DeepSeek Flash', modelMeta: meta(['text'], 131072, 0),
    apps: ['opencode', 'pi']
  },
  {
    id: 'ollama-local', name: 'Ollama 本地', tag: '自建',
    baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5',
    modelDisplayName: 'Qwen3.5', modelMeta: meta(['text', 'image'], 262144, 32768),
    apps: ['opencode', 'pi']
  },
  {
    id: 'llamacpp-local', name: 'llama.cpp 本地', tag: '自建',
    baseUrl: 'http://127.0.0.1:9931/v1', model: 'ggml-org/Qwen3-Coder-30B-A3B-Instruct-Q8_0-GGUF',
    modelDisplayName: 'Qwen3-Coder 30B A3B', modelMeta: meta(['text'], 262144, 65536),
    apps: ['opencode', 'pi']
  },
  {
    id: 'litellm-proxy', name: 'LiteLLM 代理', tag: '自建',
    baseUrl: 'http://127.0.0.1:4000/v1', model: 'gpt-6.2-sol',
    modelDisplayName: 'GPT-6.2 Sol', modelMeta: meta(['text', 'image'], 272000, 128000),
    apps: ['codex', 'opencode', 'pi']
  },
  {
    id: 'openai-compatible', name: '通用 OpenAI 兼容端点', tag: '自建',
    baseUrl: 'https://your-endpoint.example.com/v1', model: 'your-model',
    modelMeta: meta(['text'], 0, 0),
    apps: ['codex', 'opencode', 'pi', 'hermes']
  }
]

/** 预设元信息：内置版本 + 远程更新源预留（当前不请求网络） */
const META = {
  version: 2,
  source: '内置（移植自 cc-switch Apache-2.0 社区清单）',
  remote: { url: '', version: 0, enabled: false } // 后续远程更新预留
}

function search(q) {
  const kw = String(q || '').trim().toLowerCase()
  if (!kw) return PRESETS.slice()
  return PRESETS.filter(p =>
    (p.name + ' ' + p.tag + ' ' + p.baseUrl + ' ' + p.model + ' ' + (p.modelDisplayName || '')).toLowerCase().includes(kw)
  )
}

function byId(id) {
  return PRESETS.find(p => p.id === id) || null
}

function tags() {
  const set = new Set(PRESETS.map(p => p.tag))
  return [...set]
}

/** 预设 → 供应商实例（不含密钥；secretRef 由用户保存时录入 vault） */
function instantiate(preset, overrides) {
  return {
    id: '',
    name: preset.name,
    tag: preset.tag,
    baseUrl: preset.baseUrl || '',
    model: preset.model || '',
    modelDisplayName: preset.modelDisplayName || '',
    modelMeta: preset.modelMeta ? { ...preset.modelMeta, inputModalities: [...(preset.modelMeta.inputModalities || ['text'])] } : null,
    modelFetch: preset.modelFetch ? { ...preset.modelFetch } : null,
    customKv: Array.isArray(preset.customKv) ? preset.customKv.map(row => ({ ...row })) : null,
    reasoningEffort: preset.reasoningEffort || '',
    secretRef: '',
    apps: [...preset.apps],
    extraEnv: null,
    tomlExtra: null,
    quotaEndpoint: preset.quotaEndpoint || '',
    universal: false,
    ...(overrides || {})
  }
}

export { PRESETS, META, search as searchPresets, byId, tags as presetTags, instantiate }
