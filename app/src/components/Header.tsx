import { useEffect, useRef, useState } from 'react';
import { getTaskflow, tfCall } from '../bridge';
import { pickProjectFolder, usePipeline } from '../store';

export default function Header() {
  const { currentProject, projects, stages, previewing, togglePreview, usage, openProject, loadWorkspaces, showToast } = usePipeline();
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const switcherRef = useRef<HTMLDivElement>(null);
  const name = currentProject ? currentProject.split('/').pop() : '';

  useEffect(() => {
    if (!workspaceOpen) return;
    void loadWorkspaces();
    const close = (event: MouseEvent) => { if (!switcherRef.current?.contains(event.target as Node)) setWorkspaceOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setWorkspaceOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [workspaceOpen, loadWorkspaces]);

  const canSwitch = () => {
    const running = stages.find((stage) => stage.status === 'running');
    if (!running) return true;
    showToast(`阶段“${running.name}”仍在运行，请先停止后再切换工作区`);
    return false;
  };
  const beforeSwitch = () => { if (previewing) togglePreview(); };
  const switchWorkspace = async (dir: string) => {
    if (dir === currentProject) { setWorkspaceOpen(false); return; }
    if (!canSwitch()) return;
    setSwitching(dir);
    try {
      beforeSwitch();
      const tf = getTaskflow();
      if (tf) {
        const workspace = await tfCall(() => tf.openWorkspace(dir));
        openProject(workspace.dir);
      } else openProject(dir);
      setWorkspaceOpen(false);
    } catch (error) {
      showToast(`无法切换工作区：${(error as Error).message}`);
      await loadWorkspaces();
    } finally { setSwitching(null); }
  };
  const chooseWorkspace = async () => {
    if (!canSwitch()) return;
    try {
      beforeSwitch();
      const dir = await pickProjectFolder();
      if (dir) { openProject(dir); setWorkspaceOpen(false); }
    } catch (error) { showToast(`无法打开工作区：${(error as Error).message}`); }
  };
  return (
    <header className="app-header">
      {currentProject && (
        <div className="proj-info">
          <div className="workspace-switcher" ref={switcherRef}>
            <button className="workspace-trigger" aria-haspopup="menu" aria-expanded={workspaceOpen} onClick={() => setWorkspaceOpen((open) => !open)}>
              <span><b>{name}</b><small>{currentProject}</small></span><span className="workspace-chevron">⌄</span>
            </button>
            {workspaceOpen && <div className="workspace-menu" role="menu">
              <div className="workspace-list">
                {projects.length === 0 && <div className="workspace-empty">暂无历史工作区</div>}
                {projects.map((project) => <button key={project.dir} role="menuitem" className={`workspace-option ${project.dir === currentProject ? 'current' : ''}`} disabled={!project.available || switching !== null} onClick={() => void switchWorkspace(project.dir)}>
                  <span className="workspace-status">{project.dir === currentProject ? '✓' : project.pinned ? '★' : ''}</span>
                  <span><b>{project.name}</b><small>{project.available ? project.dir : `${project.dir}（路径不存在）`}</small></span>
                  {switching === project.dir && <em>打开中…</em>}
                </button>)}
              </div>
              <button className="workspace-choose" role="menuitem" disabled={switching !== null} onClick={() => void chooseWorkspace()}>＋ 打开其他工作区…</button>
            </div>}
          </div>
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
    </header>
  );
}
