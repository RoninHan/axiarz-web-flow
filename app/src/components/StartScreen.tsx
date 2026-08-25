import { useEffect, useState } from 'react';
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
        <h1>開啟工作區</h1>
        <p className="start-sub">工作區包含需求、設計、代碼、測試結果與流程狀態，之後可從最近工作區繼續。</p>
        <button className="btn primary big" onClick={choose}>
          選擇工作區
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
                <span className="recent-actions">{opening === p.dir && <span className="recent-opening">開啟中…</span>}<button className="recent-icon" title={p.pinned ? '取消收藏' : '收藏'} onClick={(e) => { e.stopPropagation(); void updateRecent(p.dir, p.pinned ? 'unpin' : 'pin'); }}>{p.pinned ? '★' : '☆'}</button><button className="recent-icon danger" title="从历史列表移除" onClick={(e) => { e.stopPropagation(); void updateRecent(p.dir, 'remove'); }}>×</button></span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
