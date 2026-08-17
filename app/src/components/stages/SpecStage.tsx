import { usePipeline } from '../../store';

const TABS: [string, string][] = [
  ['features', '功能列表'],
  ['models', '數據模型'],
  ['apis', 'API 契約'],
  ['stack', '技術棧'],
  ['deploy', '部署方案'],
];

const CONS: Record<string, string> = { pk: '主鍵', nn: '非空', uq: '唯一', def: '默認 now()' };
const TIER_NAME: Record<string, string> = { S: '輕量', M: '標準', L: '完整' };

function ComplexityBanner() {
  const { complexityInfo, overrideComplexity, resetComplexity } = usePipeline();
  if (!complexityInfo) return null;
  const reasons = (complexityInfo.reasons || []).join('、');
  const autoCount = Object.values(complexityInfo.gatePlan).filter((m) => m !== 'gate').length;
  return (
    <div className="cx-banner">
      <span className="tag cx">{TIER_NAME[complexityInfo.tier] || complexityInfo.tier}模式</span>
      <span className="muted" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {reasons || '—'}
        {autoCount ? ` — ${autoCount} 個階段自動完成` : ''}
      </span>
      {complexityInfo.override ? (
        <button className="btn small" onClick={resetComplexity}>恢復自動判定</button>
      ) : complexityInfo.tier === 'S' ? (
        <button className="btn small" onClick={() => overrideComplexity('M')}>改為標準流程</button>
      ) : null}
    </div>
  );
}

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
    <table>
      <thead><tr><th>方法</th><th>路徑</th><th>請求</th><th>響應</th><th>權限</th></tr></thead>
      <tbody>
        {apis.map((a, i) => (
          <tr key={i}>
            <td><span className="tag green">{a.method}</span></td>
            <td><input className="mono" value={a.path} onChange={(e) => updateApiPath(i, e.target.value)} /></td>
            <td className="mono muted-cell">{a.req}</td>
            <td className="muted-cell">{a.resp}</td>
            <td><span className="tag">{a.auth}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StackPicker() {
  const { stacks, stackSel, selectStack } = usePipeline();
  return (
    <div className="stack-grid">
      {stacks.map((s) => (
        <div
          key={s.id}
          className={`stack-opt ${s.id === stackSel ? 'sel' : ''}`}
          onClick={() => selectStack(s.id)}
        >
          <div className="nm"><span>{s.label}</span>{s.id !== 'custom' && <span className="rec">AI 推薦</span>}</div>
          <div className="crow"><b>前端</b>{s.frontend}</div>
          <div className="crow"><b>後端</b>{s.backend}</div>
          <div className="crow"><b>資料庫</b>{s.db}</div>
          <div className="crow"><b>認證</b>{s.auth}</div>
        </div>
      ))}
    </div>
  );
}

function DeployPicker() {
  const { deploys, deploySel, selectDeploy, deployEnv, setDeployEnv, deployCi, setDeployCi } = usePipeline();
  return (
    <div className="stack-grid">
      {deploys.map((d) => (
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
      <label className="ci-row">
        <input type="checkbox" checked={deployCi} onChange={(e) => setDeployCi(e.target.checked)} />
        CI/CD 自動部署
      </label>
    </div>
  );
}

export default function SpecStage() {
  const { specTab, setSpecTab } = usePipeline();
  return (
    <div className="body">
      <ComplexityBanner />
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
