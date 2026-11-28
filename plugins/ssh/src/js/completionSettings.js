export function renderCompletionSettings(container, { store, toast, openLibrary }) {
  const prefs = window.SshCommandCompletion.preferences(store.state.ui.completion), switches = { enabled:'启用命令提示', autoSuggest:'输入时显示候选', commands:'命令包', options:'子命令与选项', snippets:'常用片段', history:'当前终端的历史', remotePaths:'读取远端目录（SFTP）', remoteCommands:'检查远端 PATH' }
  container.innerHTML = `<h2>命令提示</h2><p>在已识别的命令行内，↑ ↓ 选择，Enter 填入。没有候选时，↑ ↓ 仍查找 shell 历史。密码输入和全屏程序保留原生操作。</p><button data-library>打开命令库</button><form class="wb-settings-form"><div class="wb-settings-checks">${Object.entries(switches).map(([key,label]) => `<label><input type="checkbox" name="${key}" ${prefs[key] ? 'checked' : ''}>${label}</label>`).join('')}</div><label>开始提示的字符数<input type="number" name="minChars" min="1" max="8" value="${prefs.minChars}"></label><label>候选行数<input type="number" name="maxItems" min="4" max="8" value="${Math.min(8,prefs.maxItems)}"></label><small>Enter 逐项填写参数，最后停在行尾；再次 Enter 才执行。Esc 收起提示。新终端自动识别系统，无需修改启动文件。</small><button class="btn primary">保存命令提示设置</button><span role="status"></span></form>`
  container.querySelector('[data-library]').onclick = openLibrary
  const form = container.querySelector('form'); form.onsubmit = async event => {
    event.preventDefault(); const next = { ...store.state.ui.completion,minChars:Number(form.elements.minChars.value),maxItems:Number(form.elements.maxItems.value) }
    for (const key of Object.keys(switches)) next[key] = form.elements[key].checked
    const saved = await store.setUi({completion:next},true); window.dispatchEvent(new Event('ssh-completion-settings-change')); form.querySelector('[role=status]').textContent = saved === false ? '保存失败，可重试' : '已保存'; if (saved !== false) toast('命令提示设置已保存')
  }
}
