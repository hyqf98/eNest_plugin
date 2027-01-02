/**
 * toolAgent.mjs — 通用对话循环：给「有工具、有作用域」的工作台插件直接用（中间件、SSH）。
 * 数据库不用它：数据库的循环长在 SQL 审批、上下文附件、::ai 会话映射上，留在插件自己的 agent.mjs。
 *
 * 状态机：idle → streaming → executing(tools) → [awaiting-confirm] → streaming … → idle
 * 每会话单 flight（运行中忽略新输入）；最多 12 轮工具循环。
 * A2UI：onDelta 文本喂 openStream().feed()，产出 {text|a2ui} 分流——text 进流式气泡，
 *   线报经 ui.applyA2ui 落渲染器；坏块 afterRejectedBlock:'continue' 跳过不杀流。
 *   工具结果经 ui.injectToolResult 注入本轮 surfaces 的 dataModel /toolResults/<i>。
 * 写操作：工具声明 needsConfirm，或插件在 options.isWriteCall 里判定；确认后执行，
 *   取消把「用户拒绝执行」作为工具错误回给模型。
 * 停止：abort fetch + 未完成 tool 标 cancelled，历史保留可续答。
 *
 * 插件通过 options 提供业务：
 *   toolDefs(scope) -> [{ name, description, parameters, needsConfirm }]   当前作用域可用的工具
 *   runTool(name, args, scope) -> Promise<{ text, structured }>             执行一个工具
 *   systemPrompt(scope, promptSnippet) -> string                            提示词
 *   isWriteCall?(name, args, scope) -> boolean                              额外的写操作判定
 *   confirmText?(name, args, scope) -> { title, summary, target }           确认卡文案（写操作用）
 *   noProviderText?() -> string                                             没配供应商时的提示
 */

import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import {
  activeProvider, activeReasoningEffort, chat, listProviders
} from './models.mjs'
import { autoTitle, persistSession } from './sessions.mjs'
import { getOptions } from './assistant.mjs'

const MAX_ROUNDS = 12
const TOOL_RESULT_CAP = 24 * 1024
const SURFACE_OPERATIONS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface', 'callRendererFunction']
let requestSequence = 0

/** 历史压缩：turn 压成「[调用 工具(参数键) → 摘要]」，最近 2 轮保留结构化结果 */
function historyMessages(session) {
  const out = []
  for (const message of session.messages) {
    if (message.role === 'user') out.push({ role: 'user', content: String(message.content || '') })
    else if (message.role === 'assistant' && message.content) out.push({ role: 'assistant', content: String(message.content).slice(0, 4000) })
  }
  const turns = session.messages.filter((message) => message.role === 'assistant-turn')
  const recentTurns = new Set(turns.slice(-2))
  for (const turn of turns) {
    const calls = (turn.toolCalls || []).map((call) => {
      const summary = call.status === 'error'
        ? `错误: ${String(call.text || '').slice(0, 120)}`
        : String(call.text || '').slice(0, 160)
      const argSummary = Object.keys(call.args || {}).slice(0, 4).join(',')
      return `[调用 ${call.tool}(${argSummary}) → ${summary}]`
    })
    if (calls.length) out.push({ role: 'user', content: calls.join('\n') })
    if (turn.content) out.push({ role: 'assistant', content: String(turn.content).slice(0, 2000) })
    if (recentTurns.has(turn)) {
      for (const call of turn.toolCalls || []) {
        if (call.status === 'ok' && call.structured) {
          try { out.push({ role: 'user', content: `工具 ${call.tool} 的结构化结果（截断）：${JSON.stringify(call.structured).slice(0, 3000)}` }) } catch { /* 不可序列化跳过 */ }
        }
      }
    }
  }
  return out.slice(-30)
}

/** 工具结果回填消息（content=text + JSON 摘要，截 24KB） */
function toolResultContent(text, structured) {
  const parts = [String(text || '')]
  if (structured !== undefined && structured !== null) {
    try { parts.push(JSON.stringify(structured)) } catch { /* 不可序列化 */ }
  }
  const joined = parts.join('\n')
  return joined.length > TOOL_RESULT_CAP ? `${joined.slice(0, TOOL_RESULT_CAP)}…（结果过长已截断）` : joined
}

function isAbort(error) {
  return error?.name === 'AbortError' || /已停止|aborted|abort/i.test(String(error?.message || ''))
}

/** 线报里出现的 surfaceId（createSurface 顺序） */
function surfacesOf(messages) {
  const ids = []
  for (const message of messages || []) {
    const sid = message?.createSurface?.surfaceId
    if (sid) ids.push(sid)
  }
  return ids
}

/** 给本轮线报的 surfaceId 加前缀，多次对话的界面互不串号 */
function namespaceSurfaces(prefix0) {
  const prefix = `${prefix0}-${Date.now().toString(36)}-${++requestSequence}`
  const ids = new Map()
  return (messages) => messages.map((message) => {
    const scoped = { ...message }
    for (const kind of SURFACE_OPERATIONS) {
      const operation = message[kind]
      if (typeof operation?.surfaceId !== 'string') continue
      if (!ids.has(operation.surfaceId)) ids.set(operation.surfaceId, `${prefix}-${ids.size + 1}`)
      scoped[kind] = { ...operation, surfaceId: ids.get(operation.surfaceId) }
    }
    return scoped
  })
}

/** 把任意结果压成 { text, structured }：对象给 structured 并用 JSON 当文本，字符串原样 */
function outcomeOf(result) {
  if (result === undefined || result === null) return { text: '完成', structured: undefined }
  if (typeof result === 'string') return { text: result, structured: undefined }
  let json = ''
  try { json = JSON.stringify(result) } catch { return { text: String(result), structured: undefined } }
  return { text: json.length > 600 ? `${json.slice(0, 600)}…（共 ${json.length} 字符）` : json, structured: result }
}

/**
 * 取当前作用域的工具定义并校验形状。循环要的是扁平的 { name, description, parameters, needsConfirm }，
 * 翻成 OpenAI 的 { type: 'function', function: {... } } 是 toolsPayload 的事。
 * 插件如果给了多包一层的，循环按 name 找不到定义：工具全部报「未知工具」，更糟的是写操作的
 * needsConfirm 读不到、确认会被跳过。所以这里直接抛错，不让它带着错误的形状跑起来。
 */
function toolDefsOf(toolDefs, scope) {
  const list = toolDefs(scope) || []
  for (const tool of list) {
    if (tool && typeof tool === 'object' && typeof tool.name !== 'string' && tool.function?.name) {
      throw new Error(`toolDefs 返回的工具多了一层 function 包装（${tool.function.name}）：循环要扁平的 { name, description, parameters, needsConfirm }`)
    }
    if (!tool || typeof tool.name !== 'string' || !tool.name) {
      throw new Error('toolDefs 返回了没有 name 的工具定义')
    }
  }
  return list
}

/**
 * ui 契约（panel 提供，全部可选但运行中必须实现）：
 *   beginTurn() / pushText(delta) / pushReasoning(delta) / endStream()   流式气泡生命周期
 *   beginTurnEntries(entries) / syncTurnEntry() / finishTurn()            工具轮次实时状态
 *   applyA2ui(messages) / takeA2ui() / injectToolResult(i, structured)    A2UI 与工具结果
 *   a2uiProcessor() -> processor | null
 *   confirm({ callId, name, args }) -> Promise<boolean>
 *   notice(message) / done()
 */
export function createToolAgent(ui) {
  let running = false
  let controller = null
  let generation = 0

  // 旧代的 ui 调用一律吞掉：停止后迟到的流式片段不能落进新一轮的气泡
  function runUi(runGeneration) {
    return new Proxy(ui, {
      get(target, key) {
        const value = target[key]
        if (typeof value !== 'function') return value
        return (...args) => {
          if (key !== 'done' && generation !== runGeneration) return undefined
          return value.apply(target, args)
        }
      }
    })
  }

  async function run(session, input) {
    if (running) return false
    const options = getOptions()
    const agentOptions = options.agent
    const runGeneration = ++generation
    const ui = runUi(runGeneration)
    running = true
    controller = new AbortController()
    const signal = controller.signal
    session.messages.push({ role: 'user', content: String(input || ''), at: Date.now() })
    autoTitle(session, input)
    persistSession(session.id)

    try {
      const provider = activeProvider(await listProviders())
      if (signal.aborted) throw Object.assign(new Error('已停止'), { name: 'AbortError' })
      if (!provider) {
        ui.notice?.(agentOptions.noProviderText?.() || '尚未配置 AI 模型供应商，请先在设置里添加。')
        return true
      }
      const reasoningEffort = activeReasoningEffort(provider)
      const scope = agentOptions.currentScope?.() || null
      const toolDefs = toolDefsOf(agentOptions.toolDefs, scope)
      let a2uiProcessor = null
      try { a2uiProcessor = ui.a2uiProcessor?.() || null } catch { /* 仅文本模式 */ }
      const scopeMessages = namespaceSurfaces(options.namespace || 'ai')
      const conversation = [{
        role: 'system',
        content: agentOptions.systemPrompt(scope, a2uiProcessor?.promptSnippet || '')
      }, ...historyMessages(session)]

      for (let round = 1; round <= MAX_ROUNDS; round += 1) {
        // 1) streaming：文本经解析器进气泡（不闪 <a2ui 标记）；线报落渲染器
        ui.beginTurn?.()
        const stream = a2uiProcessor?.openStream({ afterRejectedBlock: 'continue' }) || null
        const questions = new Set()
        let text = ''
        let result
        const consumePart = (part) => {
          if (part.type === 'text') {
            if (part.text) { text += part.text; ui.pushText?.(part.text) }
          } else if (part.type === 'a2ui') {
            const messages = scopeMessages(part.a2ui || [])
            ui.applyA2ui?.(messages)
            for (const message of messages) {
              if (message.deleteSurface) questions.delete(message.deleteSurface.surfaceId)
              const operation = message.updateComponents || message.createSurface
              if (operation?.components?.some((component) => component.component === 'AskUser')) questions.add(operation.surfaceId)
            }
          }
          // error part：afterRejectedBlock:'continue' 的坏块，文本回退继续
        }
        try {
          const onDelta = (chunk) => {
            if (!stream) {
              text += chunk
              ui.pushText?.(chunk)
              return
            }
            try {
              for (const part of stream.feed(chunk)) consumePart(part)
            } catch { /* 坏 chunk：解析器已尽力吐出部分，跳过 */ }
          }
          // 思维链与正文分流：reasoning 只进思考行，不混进回答气泡。
          const onReasoning = (chunk) => { ui.pushReasoning?.(chunk) }
          result = await chat({ provider, messages: conversation, toolDefs, onDelta, onReasoning, signal, reasoningEffort })
          if (stream) {
            try { for (const part of stream.close()) consumePart(part) } catch { /* 收尾坏块：丢弃 */ }
          }
          if (generation !== runGeneration) throw Object.assign(new Error('已停止'), { name: 'AbortError' })
        } catch (error) {
          ui.endStream?.()
          throw error
        }
        ui.endStream?.()

        // 2) 无工具调用：最终回答，落库退出
        if (!result.toolCalls.length || questions.size) {
          const a2uiMessages = ui.takeA2ui?.() || []
          session.messages.push({
            role: 'assistant',
            content: stream ? text : (text || result.content),
            at: Date.now(),
            ...(result.reasoning ? { reasoning: result.reasoning } : {}),
            ...(a2uiMessages.length ? { a2ui: a2uiMessages, surfaces: surfacesOf(a2uiMessages) } : {})
          })
          break
        }

        // 3) executing(tools)：逐个顺序执行
        const turnStarted = Date.now()
        const turnMessage = {
          role: 'assistant-turn',
          toolCalls: result.toolCalls.map((call) => ({ tool: call.name, args: call.args, status: 'running', text: '', structured: undefined, ms: null })),
          content: text,
          at: Date.now()
        }
        session.messages.push(turnMessage)
        conversation.push({
          role: 'assistant',
          content: text || '',
          tool_calls: result.toolCalls.map((call, index) => ({
            id: call.id || `call_${index}`,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) }
          }))
        })

        ui.beginTurnEntries?.(turnMessage.toolCalls)
        let cancelledHere = false

        for (let i = 0; i < turnMessage.toolCalls.length; i += 1) {
          const entry = turnMessage.toolCalls[i]
          const call = result.toolCalls[i]
          const definition = toolDefs.find((tool) => tool.name === call.name)
          const args = { ...(call.args || {}) }
          const started = Date.now()

          try {
            if (signal.aborted) throw Object.assign(new Error('已停止'), { name: 'AbortError' })
            delete args.confirmed
            if (!definition) throw new Error(`未知工具：${call.name}`)

            // awaiting-confirm：写操作先问用户。标题与摘要由插件给（它知道「删除主题」该怎么讲），
            // 插件没给才回落到确认卡内置的数据库规则
            const write = !!definition.needsConfirm || !!agentOptions.isWriteCall?.(call.name, args, scope)
            if (write) {
              const text = agentOptions.confirmText?.(call.name, args, scope) || {}
              const ok = await ui.confirm({
                callId: call.id || `call_${i}`,
                name: call.name,
                args,
                target: text.target || scope?.label || '',
                title: text.title || '',
                summary: text.summary || '',
                signal
              })
              if (signal.aborted) throw Object.assign(new Error('已停止'), { name: 'AbortError' })
              if (!ok) {
                entry.status = 'error'
                entry.text = '用户拒绝执行'
                entry.ms = Date.now() - started
                ui.syncTurnEntry?.()
                conversation.push({ role: 'tool', tool_call_id: call.id || `call_${i}`, content: '用户拒绝执行' })
                continue
              }
            }

            const outcome = outcomeOf(await agentOptions.runTool(call.name, args, scope))
            if (generation !== runGeneration) throw Object.assign(new Error('已停止'), { name: 'AbortError' })
            entry.status = 'ok'
            entry.text = outcome.text
            entry.structured = outcome.structured
            ui.injectToolResult?.(i, outcome.structured)
          } catch (error) {
            if (isAbort(error) || signal.aborted) {
              entry.status = 'cancelled'
              cancelledHere = true
            } else {
              entry.status = 'error'
              entry.text = String(error?.message || error)
            }
          }
          entry.ms = Date.now() - started
          ui.syncTurnEntry?.()
          conversation.push({
            role: 'tool',
            tool_call_id: call.id || `call_${i}`,
            content: entry.status === 'error'
              ? toolResultContent(entry.text, undefined)
              : toolResultContent(entry.text, entry.structured)
          })
        }
        // 轮次结算：计时 + 线报并入消息持久化
        turnMessage.ms = Date.now() - turnStarted
        const turnA2ui = ui.takeA2ui?.() || []
        if (turnA2ui.length) {
          turnMessage.a2ui = turnA2ui
          turnMessage.surfaces = surfacesOf(turnA2ui)
        }
        ui.finishTurn?.()
        persistSession(session.id)
        if (cancelledHere || signal.aborted) break
      }
    } catch (error) {
      if (isAbort(error)) ui.notice?.('已停止；可以继续提问接上。')
      else ui.notice?.(pluginErrorMessage(error, '助手未能完成回答，请检查模型设置后重试。'))
    } finally {
      // 异常退出也要把已产出的线报并入最后一条消息，避免丢失已渲染界面
      const leftover = ui.takeA2ui?.() || []
      if (leftover.length) {
        const last = session.messages[session.messages.length - 1]
        if (last && (last.role === 'assistant' || last.role === 'assistant-turn') && !last.a2ui) {
          last.a2ui = leftover
          last.surfaces = surfacesOf(leftover)
        } else if (last?.role === 'user') {
          session.messages.push({ role: 'assistant', content: '', at: Date.now(), a2ui: leftover, surfaces: surfacesOf(leftover) })
        }
      }
      persistSession(session.id)
      running = false
      controller = null
      ui.done?.()
    }
    return true
  }

  return {
    run,
    isRunning: () => running,
    stop({ invalidate = false } = {}) {
      if (invalidate) generation += 1
      controller?.abort()
    }
  }
}

/**
 * 把通用循环包成面板要的 options.agent：插件只需给出 toolDefs / runTool / systemPrompt。
 *
 * 面板会调 setBound / getBound / getBoundScope 追踪「当前绑的是哪个连接」（切换连接、显示标签、
 * 决定工具打到哪里都用它）。这里用一个绑定槽实现：面板绑过就以面板为准，没绑过就回落到
 * 插件给的 currentScope()（通常是工作台正在看的那个）。工具执行时拿的作用域和面板显示的一致，
 * 不会出现面板显示 A 连接、工具打到 B 连接。
 * 作用域对象就是插件自己的作用域形状（有 id），面板按 connectionId 读它。
 */
export function toolAgentOptions(agent) {
  // 绑定槽只记 connectionId 和面板给的附加字段（数据库是 database / schema）；作用域对象每次向插件要最新的
  let bound = null
  const scopeById = (id) => agent.scopeOf?.(id) || null
  const current = () => (bound ? scopeById(bound.connectionId) : null) || agent.currentScope?.() || null
  return {
    create: ui => createToolAgent(ui),
    setBound(id, scope = null) {
      bound = id ? { ...(scope && typeof scope === 'object' ? scope : {}), connectionId: id } : null
    },
    getBound: () => (bound ? scopeById(bound.connectionId) : null),
    getBoundScope: () => bound,
    currentScope: current,
    toolDefs: scope => agent.toolDefs(scope) || [],
    runTool: (name, args, scope) => agent.runTool(name, args, scope),
    systemPrompt: (scope, promptSnippet) => agent.systemPrompt(scope, promptSnippet),
    isWriteCall: (name, args, scope) => !!agent.isWriteCall?.(name, args, scope),
    confirmText: (name, args, scope) => agent.confirmText?.(name, args, scope) || {},
    noProviderText: () => agent.noProviderText?.() || '',
  }
}
