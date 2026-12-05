/**
 * badges.js — chip / 环境徽章 / 健康徽标 / 堆积条 / 类型徽章
 * 均返回已转义的 HTML 片段字符串，供 simpleGrid 列渲染或 innerHTML 使用。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'
import { ENV_LABEL } from '../constants.js'
import { fmt } from './format.js'
import { lagBarTemplate, placeholder } from './templates.js'

/** 环境徽章；class 后缀 env-<env> 对应 workbench.css 的 .chip.env-staging / .env-prod */
export function envChip(env) {
  return env ? `<span class="chip env-${escapeHtml(env)}">${escapeHtml(ENV_LABEL[env] ?? env)}</span>` : ''
}

export function chip(text, cls = '', title = '') {
  return `<span class="chip ${cls}"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`
}

/** 消费组堆积健康三档：≤100 正常 / ≤5000 轻微 / 其余告警 */
export function healthChip(lag) {
  const n = Number(lag)
  if (!Number.isFinite(n)) return chip('未知', '')
  if (n <= 100) return chip('正常', 'ok')
  if (n <= 5000) return chip('轻微堆积', 'warn')
  return chip('堆积告警', 'bad')
}

/** 堆积条：对数刻度，最小 3% 最大 100% */
export function lagBar(lag) {
  const n = Number(lag)
  if (!Number.isFinite(n)) return placeholder()
  const pct = Math.min(100, Math.max(3, (Math.log10(n + 1) / 6) * 100))
  const cls = n <= 100 ? '' : n <= 5000 ? 'warn' : 'bad'
  return lagBarTemplate(fmt.num(n), fmt.compact(n), cls, pct.toFixed(0))
}

export function booleanChip(v) {
  return v ? chip('是', 'ok') : chip('否', '')
}

export function typeChipText(type) {
  if (!type) return placeholder()
  const t = String(type).toLowerCase()
  const cls = ['fifo', 'dlq'].includes(t) ? 'accent' : ['delay', 'retry'].includes(t) ? 'warn' : ['partitioned', 'stream', 'channel', 'x-delayed-message'].includes(t) ? 'accent' : ''
  return chip(String(type), cls)
}

