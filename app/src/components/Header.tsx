import { usePipeline } from '../store';

export default function Header({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { currentProject, previewing, togglePreview, usage } = usePipeline();
  const name = currentProject ? currentProject.split('/').pop() : '';
  return (
    <header className="app-header">
      <div className="logo">
        <span className="dot" />
        TaskFlow
      </div>
      {currentProject && (
        <div className="proj-info">
          <span className="proj-name">{name}</span>
          <span className="proj-path">{currentProject}</span>
          {usage && usage.calls > 0 && (
            <span className="usage" title="本專案 LLM token 用量">
              ⚡ {(((usage.promptTokens + usage.completionTokens) / 1000)).toFixed(1)}k tokens · {usage.calls} 次
            </span>
          )}
          <button className="btn small" onClick={togglePreview}>
            {previewing ? '停止預覽' : '預覽'}
          </button>
        </div>
      )}
      <button className="btn small" onClick={onOpenSettings}>
        設定
      </button>
    </header>
  );
}
