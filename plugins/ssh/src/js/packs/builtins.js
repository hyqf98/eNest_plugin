/**
 * packs/builtins.js — 内置命令包：把 unixGrammar 的常用命令规整成可检索的 pack
 */
import { emptyPack, parsePack } from './format.js'
import { unixGrammar } from './unixGrammar.js'

const item = (id, template, zh, en, aliases = [], slots = []) => ({ id, name: template.split(' ')[0], template, description: { zh, en }, aliases, placeholders: slots.map(([key,type = 'text',required = true]) => ({ key, type, required })) })
const linuxOnly = new Set('free ss iptables systemctl journalctl service'.split(' '))
const descriptions = {
  ls:'List directory contents', cd:'Change directory', pwd:'Print working directory', mkdir:'Create directory', rm:'Remove files or directories', cp:'Copy files', mv:'Move or rename files', chmod:'Change file permissions', chown:'Change file owner',
  ps:'List processes', top:'Monitor running processes', free:'Show memory usage', df:'Show free disk space', du:'Show directory sizes', uname:'Show system information', uptime:'Show uptime and load', kill:'Send a signal to a process', nice:'Set process priority',
  ss:'Show socket statistics', netstat:'Show network connections', ping:'Check network reachability', curl:'Make an HTTP request', wget:'Download files', iptables:'Manage firewall rules', scp:'Copy files over SSH', rsync:'Synchronize files and directories',
  systemctl:'Manage systemd services', journalctl:'Read system logs', service:'Manage system services', grep:'Search text by pattern', sed:'Edit text streams', awk:'Process text columns', tail:'Read end of file', head:'Read start of file', less:'Page through a file', cat:'Print file contents', echo:'Print text', xargs:'Build commands from arguments', find:'Find files',
  docker:'Manage containers', 'docker-compose':'Manage container services', kubectl:'Manage Kubernetes resources', helm:'Manage Kubernetes packages', git:'Manage version control', 'redis-cli':'Open Redis client', mysql:'Open MySQL client', nginx:'Manage web server', tar:'Create or extract archives', gzip:'Compress files', gunzip:'Decompress files', zip:'Create zip archive', unzip:'Extract zip archive',
}
export function builtInPacks() {
  const unix = emptyPack('builtin.unix','Unix 常用命令', { os: ['macos','linux'], shell: ['bash','zsh'] }), linux = emptyPack('builtin.linux','Linux 系统工具', { os: ['linux'] })
  const mac = emptyPack('builtin.macos','macOS / BSD 工具', { os: ['macos'] }), ubuntu = emptyPack('builtin.ubuntu','Ubuntu 软件包', { os: ['linux'], distro: ['ubuntu'] })
  const cmd = emptyPack('builtin.cmd','Windows 命令提示符', { os: ['windows'], shell: ['cmd'] }), ps = emptyPack('builtin.powershell','Windows PowerShell', { os: ['windows'], shell: ['powershell','pwsh'] })
  for (const { cmd: name, desc, usage, flags, subcommands } of unixGrammar) {
    const command = item(name, name, desc, descriptions[name])
    command.grammar = { ...(usage && {usage}), ...(flags && {flags}), ...(subcommands && {subcommands}) }
    if (name === 'netstat' || name === 'ls') {
      linux.commands.push(command)
      mac.commands.push({ ...command, grammar: { ...command.grammar, flags: name === 'ls' ? flags.filter(flag => !flag.name.startsWith('--')) : [{ name: '-an', desc: '显示所有网络连接' }] } })
    } else (linuxOnly.has(name) ? linux : unix).commands.push(command)
  }
  unix.commands.push(item('kill-pid','kill -9 {pid} {xxx}','杀掉进程','Force kill process by PID',['结束进程','终止进程','kill process'],[['pid','pid'],['xxx','pid',false]]),
    item('print-pair',"printf '%s %s\\n' {first} {second}",'打印两个参数','Print two arguments',['打印参数','print pair'],[['first'],['second']]),
    item('disk','df -h','查看磁盘空间','Show disk usage'), item('process-list','ps aux','查看进程列表','List running processes'),
    item('copy-file','cp {source} {destination}','复制文件','Copy a file',[],[['source','path'],['destination','path']]), item('follow-log','tail -f {file}','跟随文件日志','Follow a log file',[],[['file','path']]))
  mac.commands.push(item('services','launchctl list','列出系统服务','List launch services'),item('logs','log show --last 5m','最近五分钟系统日志','Show recent system logs'),item('network','networksetup -listallhardwareports','列出网络接口','List network interfaces'),item('packages','brew list','列出 Homebrew 软件包','List Homebrew packages'),item('disks','diskutil list','列出磁盘分区','List disks and partitions'))
  linux.commands.push(item('service-status','systemctl status {unit}','查看服务状态','Show service status',[],[['unit']]),item('log-unit','journalctl -u {unit}','查看服务日志','Read service logs',[],[['unit']]),item('interfaces','ip addr','查看网络地址','List interface addresses'),item('block','lsblk','查看块设备','List block devices'))
  ubuntu.commands.push(item('apt-list','apt list --installed','列出已安装软件包','List installed packages'),item('apt-search','apt search {package}','搜索软件包','Search for a package',[],[['package']]),item('apt-show','apt show {package}','查看软件包详情','Show package details',[],[['package']]))
  cmd.commands.push(item('list','dir','列出文件','List directory'),item('process','tasklist','查看进程','List processes'),item('kill','taskkill /PID {pid} /F','杀掉进程','Force stop a process',[],[['pid','pid']]),item('disk','fsutil volume diskfree {drive}','查看磁盘空间','Show disk space',[],[['drive']]),item('network','ipconfig /all','查看网络配置','Show network configuration'),item('service','sc query','列出系统服务','List services'),item('log','wevtutil qe System /c:10 /rd:true /f:text','查看系统日志','Read system log'),item('packages','winget list','列出已安装软件','List installed packages'))
  ps.commands.push(item('list','Get-ChildItem','列出文件','List directory'),item('process','Get-Process','查看进程','List processes'),item('kill','Stop-Process -Id {pid}','杀掉进程','Stop a process',[],[['pid','pid']]),item('disk','Get-PSDrive -PSProvider FileSystem','查看磁盘空间','Show filesystem drives'),item('network','Get-NetIPConfiguration','查看网络配置','Show network configuration'),item('service','Get-Service','列出系统服务','List services'),item('log','Get-WinEvent -LogName System -MaxEvents 10','查看系统日志','Read system log'),item('packages','Get-Package','列出已安装软件','List installed packages'))
  return [unix, mac, linux, ubuntu, cmd, ps].map(parsePack)
}
