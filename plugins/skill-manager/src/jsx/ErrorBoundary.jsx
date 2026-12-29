/**
 * ErrorBoundary —— 错误边界。子树里任何一个组件抛错，只在这一块显示「出了问题，重新加载」，
 * 不让整页白屏。生产环境不把错误详情显示给用户，只写日志。
 */
import { Component } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { logError } from '@enest/plugin-kit/log'

export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error, info) { logError('skill-manager', `界面崩溃：${error?.message ?? error} ${info?.componentStack ? info.componentStack.split('\n')[1] ?? '' : ''}`) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="sm-empty pk-empty-state" role="alert">
        <span className="pk-empty-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('error') }} />
        <div>界面出了问题</div>
        <button type="button" className="sm-btn" onClick={() => this.setState({ failed: false })}>重新加载</button>
      </div>
    )
  }
}
