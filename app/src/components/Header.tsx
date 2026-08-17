import { usePipeline } from '../store';

export default function Header({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { currentProject } = usePipeline();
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
        </div>
      )}
      <button className="btn small" onClick={onOpenSettings} title="設定">
        設定
      </button>
    </header>
  );
}
