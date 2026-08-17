import { usePipeline } from '../../store';

const TABS: [string, string][] = [
  ['features', '功能列表'],
  ['models', '數據模型'],
  ['apis', 'API 契約'],
  ['stack', '技術棧'],
  ['deploy', '部署方案'],
];

const CONS: Record<string, string> = { pk: '主鍵', nn: '非空', uq: '唯一', def: '默認 now()' };
function FeatureTable() {
  const { features, updateFeature } = usePipeline();
  return (
    <table>
      <thead><tr><th>ID</th><th>功能</th><th>說明</th><th>優先級</th></tr></thead>
      <tbody>
        {features.map((f, i) => (
          <tr key={f.id}>
            <td className="mono">{f.id}</td>
            <td><input value={f.name} onChange={(e) => updateFeature(i, 'name', e.target.value)} /></td>
            <td><input value={f.desc} onChange={(e) => updateFeature(i, 'desc', e.target.value)} /></td>
            <td><span className={`tag ${f.priority === 'P0' ? 'p0' : 'p1'}`}>{f.priority}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ModelTree() {
  const { models, updateModel } = usePipeline();
  return (
    <div className="models">
      {models.map((m, ti) => (
        <div key={m.name} className="model-card">
          <div className="model-head">
            <input className="model-name" value={m.name} onChange={(e) => updateModel(ti, 'name', undefined, e.target.value)} />
            <span className="tag">{m.fields.length} 欄位</span>
          </div>
          <div className="model-fields">
            <div className="fhead"><span>欄位名</span><span>類型</span><span>約束</span><span>外鍵</span></div>
            {m.fields.map((f, fi) => (
              <div key={fi} className="frow">
                <input value={f.name} onChange={(e) => updateModel(ti, 'name', fi, e.target.value)} />
                <select value={f.type} onChange={(e) => updateModel(ti, 'type', fi, e.target.value)}>
                  {['uuid', 'string', 'text', 'int', 'float', 'boolean', 'datetime', 'date', 'enum', 'jsonb', 'decimal'].map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <span className="chips">
                  {['pk', 'nn', 'uq', 'def'].map((c) => (
                    <span
                      key={c}
                      className={`chip ${f.cons.includes(c) ? 'on' : ''}`}
                      title={CONS[c]}
                      onClick={() => {
                        const next = f.cons.includes(c) ? f.cons.filter((x) => x !== c) : [...f.cons, c];
                        updateModel(ti, 'cons', fi, next.join(','));
                      }}
                    >
                      {c.toUpperCase()}
                    </span>
                  ))}
                </span>
                <select value={f.fk || '—'} onChange={(e) => updateModel(ti, 'fk', fi, e.target.value === '—' ? '' : e.target.value)}>
                  <option value="—">—</option>
                  {models.flatMap((mm) => mm.fields.map((ff) => `${mm.name}.${ff.name}`)).filter((o) => o !== `${m.name}.${f.name}`).map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ApiTable() {
  const { apis, updateApiPath } = usePipeline();
  return (
    <table className="api-table">
      <colgroup>
        <col className="api-method-col" />
        <col className="api-path-col" />
        <col className="api-request-col" />
        <col className="api-response-col" />
        <col className="api-auth-col" />
      </colgroup>
      <thead><tr><th>方法</th><th>路徑</th><th>請求</th><th>響應</th><th>權限</th></tr></thead>
      <tbody>
        {apis.map((a, i) => (
          <tr key={i}>
            <td><span className="tag green">{a.method}</span></td>
            <td><input className="mono api-path" value={a.path} title={a.path} onChange={(e) => updateApiPath(i, e.target.value)} /></td>
            <td><code className="api-value" title={a.req}>{a.req || '—'}</code></td>
            <td><span className="api-value" title={a.resp}>{a.resp || '—'}</span></td>
            <td><span className="tag api-auth" title={a.auth}>{a.auth}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StackPicker() {
  const { stacks, stackSel, stackExtra, rawSpec, selectStack } = usePipeline();
  const selected = stacks.find((stack) => stack.id === stackSel) || stacks[0];
  const rawTech = rawSpec?.techStack && typeof rawSpec.techStack === 'object'
    ? rawSpec.techStack as Record<string, unknown>
    : null;
  const rationale = typeof rawTech?.rationale === 'string' ? rawTech.rationale : '';
  if (!selected) return <div className="empty">規格未提供技術棧方案，請重跑規格生成。</div>;
  const isSupported = (stack: typeof selected) => {
    const backend = stack.backend.toLowerCase();
    const db = stack.db.toLowerCase();
    return (stack.id === 'fullstack-js' || backend.includes('node') || backend.includes('express')) && db.includes('sqlite');
  };
  return (
    <div className="stack-grid">
      <div className="stack-options">
        {stacks.map((stack) => {
          const supported = isSupported(stack);
          const active = stack.id === selected.id;
          return (
            <button
              type="button"
              key={stack.id}
              className={`stack-opt ${active ? 'sel' : ''} ${supported ? '' : 'disabled'}`}
              disabled={!supported}
              onClick={() => selectStack(stack.id)}
              title={supported ? `選擇 ${stack.label}` : '目前尚未接入對應的代碼生成器與測試適配器'}
            >
              <div className="nm">
                <span>{stack.label}</span>
                {active && <span className="rec">AI 推薦</span>}
                <span className={`support-tag ${supported ? 'ready' : ''}`}>{supported ? '可生成' : '未接入'}</span>
              </div>
              <div className="crow"><b>前端</b>{stack.frontend || '—'}</div>
              <div className="crow"><b>後端</b>{stack.backend || '—'}</div>
              <div className="crow"><b>資料庫</b>{stack.db || '—'}</div>
              <div className="crow"><b>認證</b>{stack.auth || '—'}</div>
            </button>
          );
        })}
      </div>
      {rationale && <div className="stack-note"><b>選擇理由</b><span>{rationale}</span></div>}
      {stackExtra && <div className="stack-note"><b>額外要求</b><span>{stackExtra}</span></div>}
      <div className="muted">只有標記「可生成」的方案能進入 AI Coding；其他候選需先接入對應的代碼生成器與測試適配器。</div>
    </div>
  );
}

function DeployPicker() {
  const { deploys, deploySel, selectDeploy, deployEnv, setDeployEnv } = usePipeline();
  return (
    <div className="stack-grid">
      {deploys.filter((d) => d.id === 'local').map((d) => (
        <div
          key={d.id}
          className={`stack-opt ${d.id === deploySel ? 'sel' : ''}`}
          onClick={() => selectDeploy(d.id)}
        >
          <div className="nm"><span>{d.label}</span></div>
          <div className="crow">{d.desc}</div>
        </div>
      ))}
      <div className="env-row">
        <b>環境變數</b>
        <textarea value={deployEnv} onChange={(e) => setDeployEnv(e.target.value)} rows={3} />
      </div>
      <div className="muted">MVP 階段固定為本機運行；部署與 CI/CD 將在核心生成鏈路穩定後開放。</div>
    </div>
  );
}

export default function SpecStage() {
  const { specTab, setSpecTab, rawSpec, features, models, apis, stages } = usePipeline();
  const status = stages.find((stage) => stage.id === 2)?.status;
  const hasSpec = rawSpec !== null || features.length > 0 || models.length > 0 || apis.length > 0;
  if (!hasSpec && status === 'running') {
    return (
      <div className="body spec-loading" aria-live="polite">
        <div className="empty">正在分析需求并生成规格…</div>
        {[0, 1, 2, 3].map((row) => <div className="skeleton-row" key={row}><span /><span /><span /></div>)}
      </div>
    );
  }
  if (!hasSpec) {
    return <div className="body"><div className="empty">尚无真实规格，请先在“需求输入”阶段填写需求并开始分析。</div></div>;
  }
  return (
    <div className="body">
      <div className="tabs">
        {TABS.map(([id, name]) => (
          <div key={id} className={`tab ${specTab === id ? 'active' : ''}`} onClick={() => setSpecTab(id)}>
            {name}
          </div>
        ))}
      </div>
      {specTab === 'features' && <FeatureTable />}
      {specTab === 'models' && <ModelTree />}
      {specTab === 'apis' && <ApiTable />}
      {specTab === 'stack' && <StackPicker />}
      {specTab === 'deploy' && <DeployPicker />}
    </div>
  );
}
