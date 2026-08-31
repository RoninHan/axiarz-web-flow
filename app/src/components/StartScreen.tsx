import { useEffect, useState } from 'react';
import { Box, LoaderCircle, Star, X } from 'lucide-react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline, pickProjectFolder } from '../store';

export default function StartScreen() {
  const { openProject, projects, loadWorkspaces, showToast } = usePipeline();
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => { loadWorkspaces(); }, [loadWorkspaces]);

  const choose = async () => {
    const p = await pickProjectFolder();
    if (p) openProject(p);
  };

  const reopen = async (dir: string) => {
    const tf = getTaskflow();
    if (!tf) { openProject(dir); return; }
    setOpening(dir);
    try {
      const workspace = await tfCall(() => tf.openWorkspace(dir));
      openProject(workspace.dir);
    } catch (error) {
      showToast(`無法開啟工作區：${(error as Error).message}`);
      await loadWorkspaces();
    } finally { setOpening(null); }
  };
  const updateRecent = async (dir: string, action: 'pin' | 'unpin' | 'remove') => {
    const tf = getTaskflow(); if (!tf) return;
    await tfCall(() => tf.updateRecentProject(dir, action));
    await loadWorkspaces();
  };

  return (
    <div id="start" className="start-screen">
      <div className="start-card">
        <Box className="start-cube" aria-hidden="true" />
        <h1>尚未打开工作区</h1>
        <p className="start-sub">选择一个项目目录，开始需求、设计、代码与测试流程。</p>
        <button className="btn primary big" onClick={choose}>
          打开工作区
        </button>
        {projects.length > 0 && (
          <div className="start-recent">
            <div className="recent-title">最近工作區</div>
            {projects.map((p) => (
              <div key={p.dir} className={`recent-item ${!p.available ? 'disabled' : ''}`} role="button" tabIndex={p.available ? 0 : -1} onClick={() => { if (p.available && opening !== p.dir) void reopen(p.dir); }} onKeyDown={(e) => { if (e.key === 'Enter' && p.available) void reopen(p.dir); }}>
                <span className="recent-workspace-main">
                  <b>{p.name}</b>
                  <small>{p.available ? p.dir : `${p.dir}（路徑不存在）`}</small>
                </span>
                <span className="recent-actions">{opening === p.dir && <span className="recent-opening"><LoaderCircle className="icon-spin" aria-hidden="true" />開啟中…</span>}<button className="recent-icon" title={p.pinned ? '取消收藏' : '收藏'} onClick={(e) => { e.stopPropagation(); void updateRecent(p.dir, p.pinned ? 'unpin' : 'pin'); }}><Star fill={p.pinned ? 'currentColor' : 'none'} aria-hidden="true" /></button><button className="recent-icon danger" title="从历史列表移除" onClick={(e) => { e.stopPropagation(); void updateRecent(p.dir, 'remove'); }}><X aria-hidden="true" /></button></span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
