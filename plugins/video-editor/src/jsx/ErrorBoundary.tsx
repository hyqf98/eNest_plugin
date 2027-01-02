/**
 * 顶层错误边界：渲染期出现未预料的异常时显示一条可读的错误，而不是整页白屏。
 * 文件操作与导出类的错误走提示条，不经过这里。
 */

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button } from '../ui/index'

interface Props {
  children: ReactNode
  onRetry?(): void
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[video-editor] 渲染出错', error, info.componentStack)
  }

  private reset = () => {
    this.setState({ error: null })
    this.props.onRetry?.()
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="pk-empty-state ve-empty" role="alert">
        <p className="ve-empty-title">界面出了点问题</p>
        <p className="ve-empty-hint">{pluginErrorMessage(this.state.error, '请点「重试」重新加载剪辑界面。')}</p>
        <Button variant="primary" onClick={this.reset}>重试</Button>
      </div>
    )
  }
}
