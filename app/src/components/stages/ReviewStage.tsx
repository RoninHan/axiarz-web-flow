import { useMemo, useState } from 'react';
import { Check, CircleX, SkipForward, Square, Undo2 } from 'lucide-react';
import { usePipeline, type ReviewRepairRun } from '../../store';

const SEV: Record<string, string> = { high: '高', mid: '中', low: '低' };
const SOURCE: Record<string, string> = { ai: 'AI', static: '语法', security: '安全', dependency: '依赖' };

export default function ReviewStage() {
  const { realFindings, realStatic, reviewReport, reviewRepair, fixFinding, fixAllFindings } = usePipeline();
  const [severity, setSeverity] = useState('all');
  const [category, setCategory] = useState('all');
  const findings = realFindings || [];
  const categories = useMemo(() => [...new Set(findings.map((finding) => finding.category).filter(Boolean))] as string[], [findings]);
  const visible = findings.filter((finding) => (severity === 'all' || finding.severity === severity) && (category === 'all' || finding.category === category));

  if (!reviewReport && !realStatic && realFindings === null) return <div className="body"><div className="empty">尚无审查结果 — 请运行 AI Review</div></div>;

  return (
    <div className="body review-body">
      <div className={`review-gate ${reviewReport?.gate.ok ? 'pass' : 'fail'}`}>
        <div><b>{reviewReport?.gate.ok ? <><Check aria-hidden="true" />Review 门禁通过</> : <><CircleX aria-hidden="true" />Review 门禁未通过</>}</b><small>{reviewReport?.gate.issues.join('；') || '所有必需检查均已通过'}</small></div>
        <span>{reviewReport ? formatDuration(reviewReport.durationMs) : '—'}</span>
      </div>

      <div className="review-summary">
        <Summary label="高风险" value={reviewReport?.counts.high || 0} tone="high" />
        <Summary label="中风险" value={reviewReport?.counts.mid || 0} tone="mid" />
        <Summary label="低风险" value={reviewReport?.counts.low || 0} tone="low" />
        <Summary label="检查文件" value={realStatic?.checked || 0} />
      </div>

      <div className="review-regression">
        <b>回归验证</b>
        {Object.entries(reviewReport?.regression.checks || {}).map(([name, ok]) => <span key={name} className={ok ? 'ok' : 'bad'}>{ok ? <Check aria-hidden="true" /> : <CircleX aria-hidden="true" />} {checkName(name)}</span>)}
        {reviewReport?.policy && <span className="review-policy">规则集 v{reviewReport.policy.version} · AI 证据门槛 {Math.round(reviewReport.policy.aiConfidenceThreshold * 100)}%</span>}
      </div>

      <div className="review-toolbar">
        <select value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">全部严重度</option><option value="high">高风险</option><option value="mid">中风险</option><option value="low">低风险</option></select>
        <select value={category} onChange={(event) => setCategory(event.target.value)}><option value="all">全部分类</option>{categories.map((item) => <option key={item} value={item}>{item}</option>)}</select>
        <span className="muted">显示 {visible.length}/{findings.length}</span>
        <button className="btn small" disabled={!findings.length || reviewRepair?.running} onClick={fixAllFindings}>{reviewRepair?.running ? `正在回修 ${reviewRepair.total} 项…` : '批量回修并复测'}</button>
      </div>

      {reviewRepair && !reviewRepair.running && <RepairResult run={reviewRepair} />}

      {visible.length === 0 ? <div className="empty icon-message">当前筛选下未发现问题 <Check aria-hidden="true" /></div> : visible.map((finding) => {
        const originalIndex = findings.indexOf(finding);
        return (
          <div key={finding.id || `${finding.file}-${finding.line}-${originalIndex}`} className="finding">
            <span className={`sev ${finding.severity === 'high' ? 'crit' : finding.severity === 'mid' ? 'mid' : 'low'}`}>{SEV[finding.severity] || finding.severity}</span>
            <div className="finding-body">
              <div className="finding-meta"><span>{SOURCE[finding.source || ''] || finding.source || 'AI'}</span><span>{finding.category || 'logic'}</span>{finding.ruleId && <span>{finding.ruleId}</span>}{typeof finding.confidence === 'number' && <span>置信度 {Math.round(finding.confidence * 100)}%</span>}{(finding.occurrences || 1) > 1 && <span>合并 {finding.occurrences} 处</span>}<span className="loc mono">{finding.file}{finding.line ? ':' + finding.line : ''}</span></div>
              <div className="desc">{finding.desc}</div>
              {(finding.evidence || finding.rationale || finding.remediation) && <details><summary>判定依据与修复建议</summary>{finding.rationale && <p><b>判定原因：</b>{finding.rationale}</p>}{finding.evidence && <><b>代码证据：</b><pre>{finding.evidence}</pre></>}{finding.remediation && <p><b>最小修复：</b>{finding.remediation}</p>}</details>}
            </div>
            <button className="btn small" disabled={reviewRepair?.running} onClick={() => fixFinding(originalIndex)}>一键回修</button>
          </div>
        );
      })}
    </div>
  );
}

function Summary({ label, value, tone = '' }: { label: string; value: number; tone?: string }) { return <div className={`review-stat ${tone}`}><span>{label}</span><b>{value}</b></div>; }
function RepairResult({ run }: { run: ReviewRepairRun }) {
  const counts = run.batchResults.reduce<Record<string, number>>((all, batch) => ({ ...all, [batch.status]: (all[batch.status] || 0) + 1 }), {});
  const tone = run.outcome === 'converged' || (!run.errors.length && run.resolved === run.total) ? 'pass' : 'warn';
  return <div className={`repair-result ${tone}`}>
    <div className="repair-result-head">
      <div><b>最近回修：解决 {run.resolved}/{run.total}</b><span>{run.outcome === 'converged' ? '已收敛' : run.outcome === 'partial' ? '部分收敛' : '未收敛'}{typeof run.durationMs === 'number' ? ` · ${formatDuration(run.durationMs)}` : ''}</span></div>
      <div className="repair-counts"><span className="ok"><Check aria-hidden="true" />解决 {counts.resolved || 0}</span><span><SkipForward aria-hidden="true" />跳过 {counts.skipped || 0}</span><span className={counts.rolled_back ? 'bad' : ''}><Undo2 aria-hidden="true" />回滚 {counts.rolled_back || 0}</span><span className={counts.stopped ? 'bad' : ''}><Square aria-hidden="true" />停止 {counts.stopped || 0}</span></div>
    </div>
    {run.limited && <div className="repair-limit">本次计划 {run.plannedBatches} 批，安全上限 {run.maxBatches} 批；超出部分未自动修改，请复查后继续。</div>}
    {!!run.changedFiles?.length && <small>修改文件：{run.changedFiles.join('、')}</small>}
    {!!run.batchResults.length && <details><summary>查看 {run.batchResults.length} 个批次的执行记录</summary><div className="repair-batches">{run.batchResults.map((batch, index) => <div key={batch.id || index} className={`repair-batch ${batch.status}`}><span>{repairStatus(batch.status)}</span><b>{batch.file || '工作区'}</b><small>{batch.category || 'general'} · {batch.issueCount} 项{typeof batch.changedLines === 'number' ? ` · 修改 ${batch.changedLines} 行` : ''}</small>{(batch.reason || batch.error) && <p>{batch.reason || batch.error}</p>}</div>)}</div></details>}
  </div>;
}
function repairStatus(status: string) {
  if (status === 'resolved') return <><Check aria-hidden="true" />已解决</>;
  if (status === 'skipped') return <><SkipForward aria-hidden="true" />已跳过</>;
  if (status === 'rolled_back') return <><Undo2 aria-hidden="true" />已回滚</>;
  if (status === 'stopped') return <><Square aria-hidden="true" />已停止</>;
  return status;
}
function formatDuration(ms: number) { const seconds = Math.round((ms || 0) / 1000); return seconds < 60 ? `${seconds}秒` : `${Math.floor(seconds / 60)}分${String(seconds % 60).padStart(2, '0')}秒`; }
function checkName(name: string) { return ({ unit: '单元测试', httpContract: 'HTTP 契约', browserE2E: '浏览器 E2E' } as Record<string, string>)[name] || name; }
