import { usePipeline } from '../../store';
import { Fragment, useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Check, CircleAlert, CircleX, Plus, X } from 'lucide-react';

const TABS: [string, string][] = [
  ['features', '功能列表'],
  ['models', '數據模型'],
  ['apis', 'API 契約'],
  ['stack', '技術棧'],
  ['deploy', '部署方案'],
  ['quality', '质量与追踪'],
];

function issueDestination(path: string, code: string): { tab: string; label: string } {
  const value = `${path} ${code}`.toLowerCase();
  if (value.includes('/datamodels') || value.includes('model') || value.includes('foreign')) return { tab: 'models', label: '数据模型' };
  if (value.includes('/apicontracts') || value.includes('api')) return { tab: 'apis', label: 'API 契约' };
  if (value.includes('techstack') || value.includes('stack')) return { tab: 'stack', label: '技术栈' };
  if (value.includes('deployment') || value.includes('deploy')) return { tab: 'deploy', label: '部署方案' };
  if (value.includes('/features') || value.includes('feature') || value.includes('trace')) return { tab: 'features', label: '功能列表' };
  return { tab: 'quality', label: '质量与追踪' };
}

const CONS: Record<string, string> = { pk: '主鍵', nn: '非空', uq: '唯一', def: '默認 now()' };
function FeatureTable() {
  const { features, specQuality, setSpecTab, updateFeature, addFeature, removeFeature, moveFeature } = usePipeline();
  const repairMissing = (missing: string, index: number) => {
    if (missing.includes('数据模型')) return setSpecTab('models');
    if (missing.includes('API')) return setSpecTab('apis');
    document.getElementById(`feature-acceptance-${index}`)?.focus();
  };
  return (
    <>
    <div className="editor-toolbar"><b>功能规格</b><button className="btn small" onClick={addFeature}><Plus aria-hidden="true" />新增功能</button></div>
    <table>
      <thead><tr><th>ID</th><th>功能</th><th>說明</th><th>優先级</th><th>依赖</th><th>验收标准</th><th /></tr></thead>
      <tbody>
        {features.map((f, i) => { const coverage = specQuality?.traceability.rows.find((row) => row.featureId === f.id); const missing = coverage?.missing || []; return (
          <Fragment key={`${f.id}-${i}`}>
          <tr className={missing.length ? 'spec-row-error' : ''}>
            <td><input className="mono compact" value={f.id} onChange={(e) => updateFeature(i, 'id', e.target.value)} /></td>
            <td><input value={f.name} onChange={(e) => updateFeature(i, 'name', e.target.value)} /></td>
            <td><input value={f.desc} onChange={(e) => updateFeature(i, 'desc', e.target.value)} /></td>
            <td><select value={f.priority} onChange={(e) => updateFeature(i, 'priority', e.target.value)}><option>P0</option><option>P1</option></select></td>
            <td><input value={(f.dependsOn || []).join(',')} onChange={(e) => updateFeature(i, 'dependsOn', e.target.value)} placeholder="F-01" /></td>
            <td><input id={`feature-acceptance-${i}`} value={(f.acceptanceCriteria || []).join(',')} onChange={(e) => updateFeature(i, 'acceptanceCriteria', e.target.value)} placeholder="可验证标准" /></td>
            <td className="row-actions"><button className="icon-btn" aria-label="上移" onClick={() => moveFeature(i, -1)}><ArrowUp aria-hidden="true" /></button><button className="icon-btn" aria-label="下移" onClick={() => moveFeature(i, 1)}><ArrowDown aria-hidden="true" /></button><button className="icon-btn danger" aria-label="删除" title="删除" onClick={() => removeFeature(i)}><X aria-hidden="true" /></button></td>
          </tr>
          {missing.length > 0 && <tr className="feature-coverage-error"><td /><td colSpan={6}><div><b>{f.id}「{f.name || '未命名功能'}」还缺少：</b>{missing.map((item) => <button key={item} type="button" onClick={() => repairMissing(item, i)}>{item} <ArrowRight aria-hidden="true" /></button>)}<span>补齐后点击“重新校验”。</span></div></td></tr>}
          </Fragment>
        ); })}
      </tbody>
    </table></>
  );
}

function ModelTree() {
  const { models, updateModel, addModel, removeModel, moveModel, addField, removeField } = usePipeline();
  return (
    <div className="models">
      <div className="editor-toolbar"><b>数据模型</b><button className="btn small" onClick={addModel}><Plus aria-hidden="true" />新增数据表</button></div>
      {models.map((m, ti) => (
        <div key={`${m.name}-${ti}`} className="model-card">
          <div className="model-head">
            <input className="model-name" value={m.name} onChange={(e) => updateModel(ti, 'name', undefined, e.target.value)} />
            <input className="model-trace" value={(m.featureIds || []).join(',')} onChange={(e) => updateModel(ti, 'featureIds', undefined, e.target.value)} placeholder="关联功能 F-01" />
            <span className="tag">{m.fields.length} 欄位</span>
            <button className="btn small" onClick={() => addField(ti)}><Plus aria-hidden="true" />字段</button>
            <button className="icon-btn" aria-label="上移数据表" onClick={() => moveModel(ti, -1)}><ArrowUp aria-hidden="true" /></button><button className="icon-btn" aria-label="下移数据表" onClick={() => moveModel(ti, 1)}><ArrowDown aria-hidden="true" /></button>
            <button className="icon-btn danger" aria-label="删除数据表" onClick={() => removeModel(ti)}><X aria-hidden="true" /></button>
          </div>
          <div className="model-fields">
            <div className="fhead"><span>欄位名</span><span>類型</span><span>約束</span><span>外鍵</span><span /></div>
            {m.fields.map((f, fi) => (
              <div key={fi} className="frow">
                <input value={f.name} onChange={(e) => updateModel(ti, 'name', fi, e.target.value)} />
                <select value={f.type} onChange={(e) => updateModel(ti, 'type', fi, e.target.value)}>
                  {['uuid', 'string', 'text', 'int', 'float', 'boolean', 'datetime', 'date', 'enum', 'jsonb', 'decimal'].map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <button className="icon-btn danger" aria-label="删除字段" onClick={() => removeField(ti, fi)}><X aria-hidden="true" /></button>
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
  const { apis, updateApi, addApi, removeApi, moveApi } = usePipeline();
  return (
    <>
    <div className="editor-toolbar"><b>API 契约</b><button className="btn small" onClick={addApi}><Plus aria-hidden="true" />新增 API</button></div>
    <table className="api-table">
      <colgroup>
        <col className="api-method-col" />
        <col className="api-path-col" />
        <col className="api-request-col" />
        <col className="api-response-col" />
        <col className="api-auth-col" />
      </colgroup>
      <thead><tr><th>方法</th><th>路徑</th><th>請求 JSON</th><th>響應 JSON</th><th>權限</th><th>功能 ID</th><th /></tr></thead>
      <tbody>
        {apis.map((a, i) => (
          <tr key={i}>
            <td><select value={a.method} onChange={(e) => updateApi(i, 'method', e.target.value)}>{['GET','POST','PUT','PATCH','DELETE'].map((m) => <option key={m}>{m}</option>)}</select></td>
            <td><input className="mono api-path" value={a.path} title={a.path} onChange={(e) => updateApi(i, 'path', e.target.value)} /></td>
            <td><input className="mono" value={a.req} onChange={(e) => updateApi(i, 'req', e.target.value)} /></td>
            <td><input className="mono" value={a.resp} onChange={(e) => updateApi(i, 'resp', e.target.value)} /></td>
            <td><input value={a.auth} onChange={(e) => updateApi(i, 'auth', e.target.value)} /></td>
            <td><input value={(a.featureIds || []).join(',')} onChange={(e) => updateApi(i, 'featureIds', e.target.value)} placeholder="F-01" /></td>
            <td className="row-actions"><button className="icon-btn" aria-label="上移 API" onClick={() => moveApi(i, -1)}><ArrowUp aria-hidden="true" /></button><button className="icon-btn" aria-label="下移 API" onClick={() => moveApi(i, 1)}><ArrowDown aria-hidden="true" /></button><button className="icon-btn danger" aria-label="删除 API" onClick={() => removeApi(i)}><X aria-hidden="true" /></button></td>
          </tr>
        ))}
      </tbody>
    </table></>
  );
}

function StackPicker() {
  const { stacks, stackSel, stackExtra, rawSpec, projectProfile, selectStack } = usePipeline();
  const selected = stacks.find((stack) => stack.id === stackSel) || stacks[0];
  const rawTech = rawSpec?.techStack && typeof rawSpec.techStack === 'object'
    ? rawSpec.techStack as Record<string, unknown>
    : null;
  const rationale = typeof rawTech?.rationale === 'string' ? rawTech.rationale : '';
  if (!selected) return <div className="empty">規格未提供技術棧方案，請重跑規格生成。</div>;
  const supportMode = (stack: typeof selected) => {
    const backend = stack.backend.toLowerCase(); const db = stack.db.toLowerCase(); const frontend = stack.frontend.toLowerCase();
    const native = stack.id === 'fullstack-js' || stack.id === 'python' || stack.id.startsWith('custom-') || ((backend.includes('express') || backend.includes('node')) && db.includes('sqlite') && (!frontend || frontend.includes('html') || frontend.includes('vanilla') || frontend.includes('javascript')));
    return native ? 'native' : 'agent';
  };
  return (
    <div className="stack-grid">
      {projectProfile && <section className="project-profile-card">
        <div className="profile-main"><span className="profile-pulse" /><div><small>当前工作区探测</small><b>{projectProfile.workspaceKind === 'empty' ? '新项目 · 等待创建工程' : projectProfile.primary}</b><span>置信度 {projectProfile.confidence}% · {projectProfile.mode === 'native-adapter' ? '已匹配原生适配器' : '通用 Agent 模式'}</span></div></div>
        <div className="profile-signals">
          {[...projectProfile.frameworks, ...projectProfile.languages, ...projectProfile.packageManagers, ...projectProfile.databases, ...projectProfile.testFrameworks].slice(0, 10).map((item) => <span key={item}>{item}</span>)}
          {!projectProfile.frameworks.length && !projectProfile.languages.length && <span>将在生成后自动重新识别</span>}
        </div>
        <div className="profile-runtimes">{projectProfile.runtimes.filter((runtime) => runtime.available).map((runtime) => <span key={runtime.id}><Check aria-hidden="true" />{runtime.label}</span>)}</div>
        {projectProfile.issues.length > 0 && <div className="profile-issues">{projectProfile.issues.join('；')}</div>}
      </section>}
      <div className="stack-options">
        {stacks.map((stack) => {
          const mode = supportMode(stack);
          const active = stack.id === selected.id;
          return (
            <button
              type="button"
              key={stack.id}
              className={`stack-opt ${active ? 'sel' : ''} ${mode === 'agent' ? 'agent-supported' : ''}`}
              onClick={() => selectStack(stack.id)}
              title={mode === 'native' ? `使用原生适配器：${stack.label}` : `使用通用工程 Agent：${stack.label}`}
            >
              <div className="nm">
                <span>{stack.label}</span>
                {active && <span className="rec">AI 推薦</span>}
                <span className={`support-tag ${mode === 'native' ? 'ready' : 'agent'}`}>{mode === 'native' ? '完整适配' : 'Agent 支持'}</span>
              </div>
              <div className="crow"><b>前端</b>{stack.frontend || '—'}</div>
              <div className="crow"><b>後端</b>{stack.backend || '—'}</div>
              <div className="crow"><b>資料庫</b>{stack.db || '—'}</div>
              <div className="crow"><b>認證</b>{stack.auth || '—'}</div>
            </button>
          );
        })}
        <button type="button" className="stack-opt custom-stack-launch" onClick={() => window.dispatchEvent(new Event('taskflow:open-stack-adapters'))}>
          <div className="custom-stack-icon"><Plus aria-hidden="true" /></div><div><b>自定义技术栈</b><span>组合前端、后端、数据库、认证与工程约束</span></div><span className="support-tag custom">配置器</span>
        </button>
      </div>
      {rationale && <div className="stack-note"><b>選擇理由</b><span>{rationale}</span></div>}
      {stackExtra && <div className="stack-note"><b>額外要求</b><span>{stackExtra}</span></div>}
      <div className="muted">“完整适配”使用确定性生成与测试适配器；“Agent 支持”已可选择并纳入规划，Phase 2 接入通用工具循环后执行 AI Coding。</div>
      <div className={`capability-matrix ${supportMode(selected) === 'agent' ? 'agent' : ''}`}><b>{supportMode(selected) === 'native' ? '原生适配器能力' : '通用 Agent 能力画像'}</b><span><Check aria-hidden="true" />仓库识别</span><span><Check aria-hidden="true" />技术栈规划</span><span>{supportMode(selected) === 'native' && <Check aria-hidden="true" />}{supportMode(selected) === 'native' ? '代码生成' : '工具循环：Phase 2'}</span><span>{supportMode(selected) === 'native' && <Check aria-hidden="true" />}{supportMode(selected) === 'native' ? '自动测试' : '动态测试：Phase 3'}</span><span><Check aria-hidden="true" />安全门禁：Phase 4</span></div>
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

function QualityPanel() {
  const { specQuality, collectSpec, validateSpec, replaceSpecFromJson } = usePipeline();
  const [json, setJson] = useState('');
  return <div className="spec-quality">
    <div className={`quality-banner ${specQuality?.gate.ok ? 'pass' : 'warn'}`}><div><b>规格质量分 {specQuality?.score ?? '—'}</b><span>P0 覆盖率 {specQuality?.traceability.p0Coverage ?? 0}%</span></div><small>{specQuality?.gate.ok ? '结构、语义、覆盖率和技术栈能力全部通过。' : '修复所有错误后才能确认规格。'}</small></div>
    <button className="btn" onClick={() => void validateSpec()}>重新校验</button>
    <div className="quality-columns"><section><h3>错误与警告</h3>{[...(specQuality?.errors || []), ...(specQuality?.warnings || [])].map((item) => <div className={`quality-issue ${item.severity}`} key={item.id}><b>{item.code}</b><code>{item.path}</code><span>{item.message}</span></div>)}</section>
    <section><h3>追踪矩阵</h3><table><thead><tr><th>功能</th><th>优先级</th><th>模型</th><th>API</th><th>权限</th><th>验收</th><th>覆盖</th></tr></thead><tbody>{specQuality?.traceability.rows.map((row) => <tr key={row.featureId}><td>{row.featureId} {row.name}</td><td>{row.priority}</td><td>{row.modelCount}</td><td>{row.apiCount}</td><td>{row.permissionCovered ? <Check className="status-icon good" aria-label="已覆盖" /> : <X className="status-icon bad" aria-label="未覆盖" />}</td><td>{row.acceptanceCount}</td><td>{row.covered ? <Check className="status-icon good" aria-label="已覆盖" /> : <X className="status-icon bad" aria-label="未覆盖" />}</td></tr>)}</tbody></table></section></div>
    <details className="json-editor" onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open && !json) setJson(JSON.stringify(collectSpec(), null, 2)); }}><summary>高级：安全编辑规格 JSON</summary><textarea value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} /><div><button className="btn" onClick={() => setJson(JSON.stringify(collectSpec(), null, 2))}>重置</button><button className="btn primary" onClick={() => void replaceSpecFromJson(json)}>校验并载入</button></div></details>
  </div>;
}

export default function SpecStage() {
  const { specTab, setSpecTab, rawSpec, features, models, apis, stages, specQuality, validateSpec } = usePipeline();
  const status = stages.find((stage) => stage.id === 2)?.status;
  const hasSpec = rawSpec !== null || features.length > 0 || models.length > 0 || apis.length > 0;
  useEffect(() => { if (hasSpec && specQuality && specQuality.version !== 2) void validateSpec(); }, [hasSpec, specQuality?.version, validateSpec]);
  const visibleErrors = specQuality?.errors.slice(0, 3) || [];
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
      {specQuality && <section className={`spec-gate-summary ${specQuality.gate.ok ? 'pass' : 'fail'}`}>
        <div className="spec-gate-strip"><b>{specQuality.gate.ok ? <><Check aria-hidden="true" />规格门禁通过</> : <><CircleX aria-hidden="true" />{specQuality.errors.length} 个错误待修复</>}</b><span>质量 {specQuality.score} · P0 覆盖 {specQuality.traceability.p0Coverage}%</span></div>
        {!specQuality.gate.ok && <div className="spec-gate-errors" role="alert">
          {visibleErrors.map((error) => { const destination = issueDestination(error.path, error.code); return <button key={error.id} onClick={() => setSpecTab(destination.tab)}><span className="error-mark"><CircleAlert aria-hidden="true" /></span><span><b>{error.message}</b><small>{error.code} · {error.path || '未提供路径'}</small></span><em>前往{destination.label} <ArrowRight aria-hidden="true" /></em></button>; })}
          {specQuality.errors.length > visibleErrors.length && <button className="all-errors" onClick={() => setSpecTab('quality')}><span>另有 {specQuality.errors.length - visibleErrors.length} 个错误</span><em>查看全部 <ArrowRight aria-hidden="true" /></em></button>}
        </div>}
      </section>}
      {specTab === 'features' && <FeatureTable />}
      {specTab === 'models' && <ModelTree />}
      {specTab === 'apis' && <ApiTable />}
      {specTab === 'stack' && <StackPicker />}
      {specTab === 'deploy' && <DeployPicker />}
      {specTab === 'quality' && <QualityPanel />}
    </div>
  );
}
