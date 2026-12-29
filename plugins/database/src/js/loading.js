/** 工作台行内加载提示。动态文案始终作为文本插入，后续写入结果时一并替换图标。 */
export function showLoading(target, label) {
  const runner = document.createElement('span')
  runner.className = 'enest-runner'
  runner.setAttribute('aria-hidden', 'true')
  target.replaceChildren(runner, label)
}
