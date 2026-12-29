/**
 * fab.js —— 右下角悬浮按钮做什么、显不显示。纯函数，界面和测试共用同一套判定。
 *
 * 正在看        有未保存内容    悬浮按钮
 * 环境          否              切换（要密码）
 * 环境          是              保存
 * 已生效的环境   否              不显示
 * 公共          否              不显示
 * 公共          是              保存
 * 系统当前       否              不显示
 * 系统当前       是              保存到系统（要密码）
 */

import { COMMON_ID, SYSTEM_ID } from './model.js'

/**
 * @returns {{ action: 'switch'|'save'|'saveSystem', label: string } | null}
 *          null 表示不显示按钮
 */
export function fabAction({ selected, dirty, switchedTo }) {
  if (dirty) {
    if (selected === SYSTEM_ID) return { action: 'saveSystem', label: '写入系统' }
    return { action: 'save', label: selected === COMMON_ID ? '保存公共规则' : '保存模板' }
  }
  if (selected === SYSTEM_ID || selected === COMMON_ID) return null
  if (selected === switchedTo) return null
  return { action: 'switch', label: '应用到系统' }
}

/** 左栏某一项是不是「已写入系统」的那个环境。公共和系统当前不是环境，永远不算生效。 */
export function isLive(id, switchedTo) {
  if (id === SYSTEM_ID || id === COMMON_ID) return false
  return Boolean(switchedTo) && id === switchedTo
}
