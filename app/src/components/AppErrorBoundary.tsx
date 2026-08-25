import { Component, ErrorInfo, ReactNode } from 'react';

export default class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; copied: boolean }> {
  state = { error: null as Error | null, copied: false };
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('TaskFlow renderer error', error, info.componentStack); }
  static getDerivedStateFromError(error: Error) { return { error, copied: false }; }
  copy = async () => { const text = `${this.state.error?.name}: ${this.state.error?.message}\n${this.state.error?.stack || ''}`; try { await navigator.clipboard.writeText(text); this.setState({ copied: true }); } catch {} };
  render() {
    if (!this.state.error) return this.props.children;
    return <main className="fatal-boundary" role="alert"><div className="fatal-code">TF / RENDER</div><h1>界面发生异常</h1><p>后台工作区数据没有被删除。可以复制错误信息后重新载入界面。</p><pre>{this.state.error.message}</pre><div><button className="btn" onClick={() => void this.copy()}>{this.state.copied ? '已复制' : '复制错误信息'}</button><button className="btn primary" onClick={() => window.location.reload()}>重新载入</button></div></main>;
  }
}
