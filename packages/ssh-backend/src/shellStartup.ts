export interface TerminalTarget { os: 'macos' | 'linux' | 'windows'; shell: 'bash' | 'zsh' | 'cmd' | 'powershell' | 'pwsh' | 'other'; distro?: string }

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`
const cwdMarker = `__enest_pwd="$PWD"; case "$__enest_pwd" in *[[:cntrl:]]*) printf '\\033]7;\\007';; *) __enest_pwd=\${__enest_pwd//\\%/%25}; __enest_pwd=\${__enest_pwd//\\#/%23}; __enest_pwd=\${__enest_pwd//\\?/%3F}; __enest_pwd=\${__enest_pwd//\\\\/%5C}; __enest_pwd=\${__enest_pwd// /%20}; printf '\\033]7;file://localhost%s\\007' "$__enest_pwd";; esac; unset __enest_pwd`
export const promptToken = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[a-f0-9]{32}$/.test(value)) throw Error('Invalid prompt identity')
  return value
}

export function zshStartup(token: string): string {
  const marker = promptToken(token)
  return `command rm -f -- "$ZDOTDIR/.zshenv"; command rmdir -- "$ZDOTDIR"
if [[ -n $ENEST_ZDOT_SET ]]; then export ZDOTDIR=$ENEST_ZDOT; else unset ZDOTDIR; fi
unset ENEST_ZDOT ENEST_ZDOT_SET
[[ ! -r "\${ZDOTDIR:-$HOME}/.zshenv" ]] || source "\${ZDOTDIR:-$HOME}/.zshenv"
__enest_before_prompt() {
  local last_status=$?
  printf '\\033]133;D;${marker};%d\\007' "$last_status"
  ${cwdMarker}
  printf '\\033]133;A;${marker}\\007'
  [[ $PROMPT == *'133;B;${marker}'* ]] || PROMPT+=$'%{\\e]133;B;${marker}\\a%}'
  return 0
}
__enest_before_command() { printf '\\033]133;C;${marker}\\007'; }
typeset -ga precmd_functions preexec_functions
precmd_functions+=(__enest_before_prompt)
preexec_functions+=(__enest_before_command)`
}

export function bashStartup(token: string): string {
  const marker = promptToken(token)
  return `${cwdMarker}; printf '\\033]133;A;${marker}\\007'; case "$PS1" in *'133;B;${marker}'*) ;; *) PS1+='\\[\\e]133;B;${marker}\\a\\]';; esac; case "$PS0" in *'133;C;${marker}'*) ;; *) PS0='\\e]133;C;${marker}\\a'"$PS0";; esac`
}

export async function remoteShellStartup(run: (command: string) => Promise<string>, token: string): Promise<{ target: TerminalTarget; command: string } | null> {
  const marker = promptToken(token)
  const facts = await run(`printf 'enest:%s:%s:%s:%s\\n' "$(uname -s)" "$0" "$SHELL" "$(sed -n 's/^ID=//p' /etc/os-release 2>/dev/null)"`).catch(() => '')
  const unix = facts.trim().match(/^enest:(Darwin|Linux):(-?(?:[\w/.-]+\/)?(bash|zsh)):(\/[\w/.-]+):["']?([\w.-]*)["']?$/m)
  if (unix && unix[4].endsWith('/' + unix[3])) {
    const shell = unix[3] as 'bash' | 'zsh', target: TerminalTarget = { os: unix[1] === 'Darwin' ? 'macos' : 'linux', shell, distro: unix[5].toLowerCase() }
    const login = quote(unix[4])
    if (shell === 'bash') return { target, command: `exec env PROMPT_COMMAND="\${PROMPT_COMMAND:+$PROMPT_COMMAND; }"${quote(bashStartup(marker))} ${login} -il` }
    const rc = zshStartup(marker)
    return { target, command: `d=$(mktemp -d /tmp/enest-ssh.XXXXXXXX) || exec ${login} -il; if printf '%s\\n' ${quote(rc)} > "$d/.zshenv"; then exec env ENEST_ZDOT_SET="\${ZDOTDIR+x}" ENEST_ZDOT="$ZDOTDIR" ZDOTDIR="$d" ${login} -il; fi; rmdir "$d"; exec ${login} -il` }
  }
  if (facts.includes('enest:')) return null
  const cmd = (await run('echo enest:%COMSPEC%').catch(() => '')).trim()
  if (/^enest:[A-Z]:\\[^\r\n]*\\cmd\.exe$/i.test(cmd)) return { target: { os: 'windows', shell: 'cmd' }, command: `cmd.exe /K "prompt $E]133;A;${marker}$E\\$P$G$E]133;B;${marker}$E\\"` }
  const ps = (await run('Write-Output ("enest:" + [Environment]::OSVersion.Platform + ":" + $PSVersionTable.PSEdition)').catch(() => '')).trim()
  if (!/^enest:Win32NT:(Core|Desktop)$/.test(ps)) return null
  const shell = ps.endsWith('Core') ? 'pwsh' : 'powershell'
  const script = `$global:__enestOriginalPrompt = $function:prompt; function global:prompt { $body = & $global:__enestOriginalPrompt; "$([char]27)]133;A;${marker}$([char]7)$body$([char]27)]133;B;${marker}$([char]7)" }`
  return { target: { os: 'windows', shell }, command: `${shell}.exe -NoLogo -NoExit -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}` }
}
