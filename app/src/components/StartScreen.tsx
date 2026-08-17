import { usePipeline, pickProjectFolder } from '../store';

export default function StartScreen() {
  const { openProject, projects } = usePipeline();

  const choose = async () => {
    const p = await pickProjectFolder();
    if (p) openProject(p);
  };

  return (
    <div id="start" className="start-screen">
      <div className="start-card">
        <div className="start-logo">
          <span className="dot" />
          TaskFlow
        </div>
        <h1>選擇專案資料夾</h1>
        <p className="start-sub">選定資料夾後才能開始開發流程 — 生成的代碼會寫入該資料夾</p>
        <button className="btn primary big" onClick={choose}>
          選擇資料夾
        </button>
        {projects.length > 0 && (
          <div className="start-recent">
            <div className="recent-title">最近專案</div>
            {projects.map((p) => (
              <div key={p} className="recent-item" onClick={() => openProject(p)}>
                <span>{p}</span>
                <span style={{ color: 'var(--muted)' }}>▸</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
