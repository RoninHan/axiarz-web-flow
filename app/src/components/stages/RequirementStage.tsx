import { useState } from 'react';
import { Ellipsis } from 'lucide-react';
import { usePipeline, type RequirementAsset } from '../../store';
import { EXAMPLES } from '../../mock-data';

const LIST_FIELDS: Array<[keyof RequirementAsset, string, string]> = [
  ['goals', '业务目标', '每行一个可衡量目标'], ['roles', '用户角色', '例如：员工、主管、管理员'],
  ['workflows', '核心流程', '每行一个端到端业务流程'], ['permissions', '权限规则', '角色可以执行或禁止执行什么'],
  ['nonFunctional', '非功能要求', '性能、安全、可用性、兼容性'], ['constraints', '约束', '技术栈、部署、交付周期'],
  ['outOfScope', '排除范围', '明确本期不实现的内容'],
];

export default function RequirementStage() {
  const [customAnswers, setCustomAnswers] = useState<Record<string, boolean>>({});
  const [resetConfirm, setResetConfirm] = useState(false);
  const [resetAcknowledged, setResetAcknowledged] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const { requirement, requirementAnalysis, clarificationRun, migrationPreview, reqText, setReqText, updateRequirement, saveRequirement, clarifyRequirement, clearClarifications, resetRequirement, answerClarification, adoptClarification, adoptAllClarifications, previewMigration, applyMigration, fillExample, reanalyze } = usePipeline();
  const updateList = (field: keyof RequirementAsset, value: string) => updateRequirement(field, value.split('\n').map((item) => item.trim()).filter(Boolean));
  const updateCriteria = (value: string) => updateRequirement('acceptanceCriteria', value.split('\n').map((text, index) => ({ id: `AC-${String(index + 1).padStart(2, '0')}`, text: text.trim(), priority: 'P0' })).filter((item) => item.text));
  const advancedCount = LIST_FIELDS.reduce((count, [field]) => count + ((requirement[field] as string[]).length ? 1 : 0), 0) + (requirement.acceptanceCriteria.length ? 1 : 0);
  const pendingAnswers = requirement.clarifications.filter((item) => item.status === 'open' && item.answer.trim()).length;
  return (
    <div className="body requirement-stage">
      <div className={`quality-banner ${requirementAnalysis?.gate.ok ? 'pass' : 'warn'}`}>
        <div><b>需求完整度 {requirementAnalysis?.completeness ?? 0}%</b><span>版本 {requirement.revision || 0}</span></div>
        <small>{requirementAnalysis?.gate.ok ? '已通过需求门禁，可以生成规格。' : '保存后会检查目标、角色、流程、验收标准和未回答的阻断问题。'}</small>
      </div>
      {clarificationRun && <div className={`clarification-run ${clarificationRun.aiOk ? 'ok' : 'fallback'}`}><b>{clarificationRun.aiOk ? 'AI + 规则澄清' : '规则降级模式'}</b><span>{clarificationRun.provider || 'provider'} / {clarificationRun.model || 'model'} · {Math.round(clarificationRun.durationMs / 1000)}s · AI {clarificationRun.aiItems} / 规则 {clarificationRun.ruleItems}</span>{clarificationRun.error && <small>{clarificationRun.error}</small>}</div>}
      {(requirement.revision === 0 || (requirementAnalysis?.completeness ?? 0) < 80) && <section className="migration-card"><div><b>历史工作区升级</b><span>从旧需求和规格生成结构化资料、验收标准及功能关联；确认前不会覆盖文件。</span></div><button className="btn" onClick={() => void previewMigration()}>生成迁移预览</button></section>}
      {migrationPreview && <section className="migration-preview"><h3>迁移差异预览</h3><div className="migration-stats"><span>需求完整度 <b>{migrationPreview.requirementQuality.completeness}%</b></span><span>规格质量 <b>{migrationPreview.specQuality.score}</b></span><span>P0 覆盖 <b>{migrationPreview.specQuality.traceability.p0Coverage}%</b></span></div><p>需求变更：{migrationPreview.changes.requirement.sections.join('、') || '无'}</p><p>规格变更：{migrationPreview.changes.spec.sections.join('、') || '无'}</p>{migrationPreview.warnings.map((warning) => <small key={warning}>{warning}</small>)}<div><button className="btn primary" onClick={() => void applyMigration()}>确认并应用迁移</button></div></section>}
      <div className="req-grid">
        <label><span>项目名称</span><input value={requirement.title} onChange={(e) => updateRequirement('title', e.target.value)} placeholder="为工作区命名" /></label>
        <label className="wide idea-input"><span>你想做什么？</span><textarea className="req-input" value={reqText} onChange={(e) => setReqText(e.target.value)} placeholder="用自己的话描述即可，例如：我想做一个公司官网，介绍产品并让客户可以联系我们。其他细节由 AI 继续询问。" /><small>不需要先了解业务目标、权限或验收标准，AI 会通过选择题帮助你补齐。</small></label>
      </div>
      <div className="examples-row"><span className="muted">不知道怎么写？从示例开始:</span>{EXAMPLES.map((item, index) => <button key={item.label} className="btn small" onClick={() => fillExample(index)}>{item.label}</button>)}</div>
      {!requirement.clarifications.length && <section className="clarification-start">
        <div className="clarification-start-icon">✦</div>
        <div><b>接下来让 AI 帮你理清需求</b><span>AI 会针对页面、用户、功能和内容来源提出少量选择题，你只需选择最接近的答案。</span></div>
        <button className="btn primary" disabled={reqText.trim().length < 10} onClick={() => void clarifyRequirement()}>开始 AI 澄清</button>
      </section>}
      {requirement.clarifications.length > 0 && <section className="clarifications">
        <div className="clarifications-heading"><div><h3>AI 需求澄清</h3><span>选择最接近的答案；不确定时可以自定义，非阻断问题也可以暂时忽略。</span></div><div className="clarification-heading-actions"><button className="btn small" onClick={() => void clarifyRequirement()}>重新检查</button><button className="btn small primary" disabled={!pendingAnswers} onClick={() => void adoptAllClarifications()}>一键采纳{pendingAnswers ? `（${pendingAnswers}）` : ''}</button></div></div>
        {requirement.clarifications.map((item) => {
          const options = [...new Set((item.options || []).map((option) => option.trim()).filter(Boolean))];
          const disabled = item.status === 'ignored' || item.status === 'answered';
          const custom = customAnswers[item.id] || options.length === 0 || (!!item.answer && !options.includes(item.answer));
          return <div className={`clarification ${item.status}`} key={item.id}>
            <div className="clarification-question"><b>{item.severity === 'blocker' ? '阻断' : '建议'} · {item.topic}</b><span>{item.question}</span></div>
            <div className="clarification-answer">
              {options.length > 0 && <div className="clarification-options" role="radiogroup" aria-label={item.question}>
                {options.map((option) => <label key={option} className={item.answer === option && !custom ? 'selected' : ''}>
                  <input type="radio" name={`clarification-${item.id}`} checked={item.answer === option && !custom} disabled={disabled} onChange={() => { setCustomAnswers((state) => ({ ...state, [item.id]: false })); answerClarification(item.id, option, 'open'); }} />
                  <span>{option}</span>
                </label>)}
                <label className={custom ? 'selected' : ''}>
                  <input type="radio" name={`clarification-${item.id}`} checked={custom} disabled={disabled} onChange={() => { setCustomAnswers((state) => ({ ...state, [item.id]: true })); answerClarification(item.id, '', 'open'); }} />
                  <span>自定义</span>
                </label>
              </div>}
              {custom && <input className="clarification-custom" value={item.answer} disabled={disabled} onChange={(e) => answerClarification(item.id, e.target.value, 'open')} placeholder="输入自定义答案" />}
            </div>
            <button className={`btn small ${item.status === 'answered' ? '' : 'primary'}`} disabled={item.status === 'answered' || !item.answer.trim()} onClick={() => void adoptClarification(item.id)}>{item.status === 'answered' ? '已采纳' : '采纳答案'}</button>
            {item.severity !== 'blocker' && <button className="btn small" disabled={item.status === 'answered'} onClick={() => answerClarification(item.id, '', 'ignored')}>忽略</button>}
          </div>;
        })}
      </section>}
      <details className="advanced-requirements" open={advancedOpen} onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}>
        <summary><div><b>高级需求字段</b><span>熟悉产品需求时可直接编辑；AI 采纳的答案也会自动回填到这里。</span></div><em>{advancedCount ? `已补齐 ${advancedCount}/8` : '可选'}</em></summary>
        <div className="req-grid advanced-grid">
          {LIST_FIELDS.map(([field, label, placeholder]) => <label key={field}><span>{label}</span><textarea value={(requirement[field] as string[]).join('\n')} onChange={(e) => updateList(field, e.target.value)} placeholder={placeholder} /></label>)}
          <label className="wide"><span>P0 验收标准</span><textarea value={requirement.acceptanceCriteria.map((item) => item.text).join('\n')} onChange={(e) => updateCriteria(e.target.value)} placeholder="每行一个可自动验证的 Given / When / Then 标准" /></label>
        </div>
      </details>
      <div className="actions-row requirement-actions">
        <button className="btn" onClick={() => void saveRequirement()}>保存需求</button>
        <button className="btn" onClick={() => void clarifyRequirement()}>AI 检查与澄清</button>
        <button className="btn primary" disabled={!requirementAnalysis?.gate.ok} onClick={() => void reanalyze()}>确认并生成规格</button>
        <details className="requirement-more">
          <summary className="btn icon-only" aria-label="更多需求操作"><Ellipsis aria-hidden="true" /></summary>
          <div className="requirement-menu">
            <button onClick={() => void clarifyRequirement()}><b>重新检查</b><span>保留内容并重新运行 AI 澄清</span></button>
            <button disabled={!requirement.clarifications.length} onClick={(event) => { void clearClarifications(); (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); }}><b>清空澄清</b><span>保留需求，仅清除问题与回答状态</span></button>
            <button className="danger" onClick={(event) => { setResetConfirm(true); setResetAcknowledged(false); (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); }}><b>重置需求…</b><span>清空第一阶段并使后续阶段失效</span></button>
          </div>
        </details>
      </div>
      {resetConfirm && <div className="modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setResetConfirm(false); }}>
        <section className="requirement-reset-dialog" role="dialog" aria-modal="true" aria-labelledby="requirement-reset-title">
          <div className="reset-symbol">↺</div>
          <div><h3 id="requirement-reset-title">重置第一阶段？</h3><p>项目名称、需求内容及澄清记录将被清空，第 2–6 阶段会标记为失效。</p></div>
          <div className="reset-safety"><b>不会删除项目代码或测试文件</b><span>重置前需求会保存到版本时间线；Git 工作区还会建立安全检查点。</span></div>
          <label className="reset-ack"><input type="checkbox" checked={resetAcknowledged} onChange={(event) => setResetAcknowledged(event.target.checked)} /><span>我理解后续阶段需要重新生成</span></label>
          <div className="dialog-actions"><button className="btn" onClick={() => setResetConfirm(false)}>取消</button><button className="btn danger" disabled={!resetAcknowledged} onClick={async () => { await resetRequirement(); setResetConfirm(false); }}>确认重置</button></div>
        </section>
      </div>}
    </div>
  );
}
