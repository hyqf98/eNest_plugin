/**
 * dict.js — 危险命令规则表与匹配（挂 window.SshDict）：rm -rf 根目录、fork 炸弹等；按环境等级返回原因文案
 */
;(function (global) {
  const DANGER_RULES = [
    { id:'rm-rf-root', re:/\brm\s+(-[a-zA-Z]*\s+)*(-\w*r\w*f|-\w*f\w*r)\b[^|;&]*\s(\/|\/\*|\.\s*$)/i, level:'danger', reason:'rm -rf 指向根目录或当前目录，可能导致数据全毁' },
    { id:'rm-rf', re:/\brm\s+(-[a-zA-Z]*\s+)*(-\w*r\w*f|-\w*f\w*r)\b/i, level:'danger', reason:'rm -rf 递归强制删除' },
    { id:'mkfs', re:/\bmkfs(\.\w+)?\b/i, level:'danger', reason:'mkfs 将格式化文件系统' },
    { id:'dd-dev', re:/\bdd\b[^|;&]*\bof=\/dev\//i, level:'danger', reason:'dd 写入块设备' },
    { id:'redirect-dev-sd', re:/>\s*\/dev\/sd[a-z]/i, level:'danger', reason:'重定向写入磁盘设备节点' },
    { id:'kill-init', re:/\bkill\s+(-9\s+)?1\b/i, level:'danger', reason:'对 PID 1 发送信号会导致主机重启/崩溃' },
    { id:'shutdown', re:/\b(shutdown|reboot|poweroff|halt)\b/i, level:'danger', reason:'关机/重启命令' },
    { id:'stop-process', re:/\b(?:kill\s+-(?:9|KILL)\b|taskkill(?:\.exe)?\b|Stop-Process\b)/i, level:'warn', reason:'此命令会终止进程，请核对完整命令和目标 PID' },
    { id:'drop-db', re:/\bDROP\s+(DATABASE|SCHEMA|TABLE)\b/i, level:'danger', reason:'DROP DATABASE/SCHEMA/TABLE' },
    { id:'chmod-777-root', re:/\bchmod\s+(-R\s+)?777\s+(\/|\s*$)/i, level:'danger', reason:'chmod -R 777 / 过度放开权限' },
    { id:'systemctl-stop-prod', re:/\bsystemctl\s+stop\b/i, level:'warn', reason:'systemctl stop 会停止服务', env:'prod' },
  ]
  function matchDanger(command, profileEnv) {
    const rule = DANGER_RULES.find(rule => (!rule.env || !profileEnv || profileEnv === rule.env) && rule.re.test(command || ''))
    return rule ? {id:rule.id, level:rule.level, reason:rule.reason} : null
  }
  const DEFAULT_SNIPPETS = [
    { id: 'snip-disk', title: '磁盘占用', command: 'df -h', tags: ['运维'], sort: 0, pinned: true },
    { id: 'snip-mem', title: '内存概览', command: 'free -h', tags: ['运维'], sort: 1, pinned: true },
    { id: 'snip-listen', title: '监听端口', command: 'ss -lntp', tags: ['网络'], sort: 2, pinned: false },
    { id: 'snip-docker-ps', title: 'Docker 容器', command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"', tags: ['容器'], sort: 3, pinned: false },
    { id: 'snip-journal', title: '服务日志（跟随）', command: 'journalctl -u <service> -f -n 200', tags: ['服务'], sort: 4, pinned: false },
    { id: 'snip-top-mem', title: '内存 Top 进程', command: 'ps aux --sort=-%mem | head -n 11', tags: ['运维'], sort: 5, pinned: false },
  ]
  const targetOS = [['linux','macos'],['linux'],['linux'],['linux','macos','windows'],['linux'],['linux']]
  const defaults = new Map(DEFAULT_SNIPPETS.map((item,index) => [item.id, {command:item.command, os:targetOS[index]}]))
  const matchesSnippet = (item,target) => { const original = defaults.get(item.id); return !original || original.command !== item.command || !target || original.os.includes(target.os) }
  global.SshDict = { DANGER_RULES, DEFAULT_SNIPPETS, matchDanger, matchesSnippet }
})(window)
