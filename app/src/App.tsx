import { getTaskflow } from './bridge';

// Phase 1 骨架:後續階段逐個遷入 Header/Pipeline/Artifact 等元件
export default function App() {
  const tf = getTaskflow();
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="logo">
          <span className="dot" />
          TaskFlow
        </div>
        <span className="mode-tag">{tf ? '桌面模式' : '演示模式'}</span>
      </header>
      <main className="app-main">
        <div className="wip">渲染器遷移 React 中 — Phase 1 骨架</div>
      </main>
    </div>
  );
}
