function clean(value) {
  return String(value || '').trim();
}

const CONCEPTS = [
  ['auth-password-field', /password(?:_hash)?|bcrypt|密码|口令/i],
  ['auth-token', /\bjwt\b|token|secret|exp(?:iry|iration)?|令牌|密钥|过期/i],
  ['authorization', /role|permission|authorize|access control|权限|越权|角色/i],
  ['sql-injection', /sql|query|prepare|parameter|注入|参数化/i],
  ['xss-output', /xss|innerhtml|sanitize|escape|转义|净化/i],
  ['error-handling', /exception|error handling|try.?catch|异常处理|错误处理/i],
  ['dependency-risk', /dependency|package|lockfile|audit|依赖|锁文件/i],
];

function textSignature(value) {
  const text = clean(value).toLowerCase();
  const output = new Set();
  text.replace(/[a-z0-9_]{3,}/g, (word) => { output.add(word); return word; });
  const cjk = text.replace(/[^\u4e00-\u9fff]/g, '');
  for (let index = 0; index < cjk.length - 1; index += 1) output.add(cjk.slice(index, index + 2));
  return output;
}

function semanticConcept(finding) {
  const text = `${clean(finding?.ruleId)} ${clean(finding?.desc)} ${clean(finding?.evidence)}`;
  for (const [name, pattern] of CONCEPTS) if (pattern.test(text)) return name;
  const rule = clean(finding?.ruleId).toLowerCase();
  if (rule && !/^ai(?:-review)?$/.test(rule)) return rule;
  return [...textSignature(finding?.desc)].sort().slice(0, 5).join('-') || 'general';
}

function rootCauseKey(finding) {
  return [clean(finding?.file) || '(workspace)', clean(finding?.category) || 'general', semanticConcept(finding)].join('\u0000');
}

function planRepairBatches(findings, maxBatchSize = 4) {
  const size = Math.max(1, Number(maxBatchSize) || 4);
  const groups = new Map();
  for (const finding of Array.isArray(findings) ? findings : []) {
    const key = rootCauseKey(finding);
    const group = groups.get(key) || [];
    group.push(finding);
    groups.set(key, group);
  }
  const batches = [];
  for (const [key, group] of groups) {
    for (let index = 0; index < group.length; index += size) {
      const items = group.slice(index, index + size);
      const [file, category, rootCause] = key.split('\u0000');
      batches.push({ id: `repair-${batches.length + 1}`, category, file, rootCause, findings: items });
    }
  }
  return batches;
}

function similarDescription(left, right) {
  const a = textSignature(left);
  const b = textSignature(right);
  if (!a.size || !b.size) return false;
  let overlap = 0;
  for (const item of a) if (b.has(item)) overlap += 1;
  return overlap / Math.min(a.size, b.size) >= 0.5;
}

function sameRootCause(left, right) {
  return clean(left?.file) === clean(right?.file)
    && (rootCauseKey(left) === rootCauseKey(right) || similarDescription(left?.desc, right?.desc));
}

function remainingFindings(before, after) {
  const current = Array.isArray(after) ? after : [];
  return (Array.isArray(before) ? before : []).filter((original) => current.some((candidate) => sameRootCause(original, candidate)));
}

function severityWeight(value) {
  return value === 'high' ? 3 : value === 'mid' ? 2 : 1;
}

function assessBatchConvergence(before, after, validation = {}) {
  const previous = Array.isArray(before) ? before : [];
  const current = Array.isArray(after) ? after : [];
  const stillOpen = remainingFindings(previous, current);
  const baseline = Array.isArray(validation.baselineFindings) ? validation.baselineFindings : previous;
  const previousRoots = new Set(baseline.map(rootCauseKey));
  const newHigh = current.filter((item) => severityWeight(item?.severity) >= 3 && !previousRoots.has(rootCauseKey(item)));
  const validationIssues = [];
  if (validation.staticOk === false) validationIssues.push('静态检查失败');
  if (validation.testsOk === false) validationIssues.push('目标测试失败');
  const improved = stillOpen.length < previous.length;
  const worsened = newHigh.length > 0 || validationIssues.length > 0;
  return {
    ok: improved && !worsened,
    improved,
    worsened,
    stillOpen,
    newHigh,
    reason: validationIssues[0] || (newHigh.length ? `新增 ${newHigh.length} 个高危根因` : (!improved ? '目标根因未减少' : '已收敛')),
  };
}

function buildRepairAudit(input = {}) {
  const batches = Array.isArray(input.batches) ? input.batches : [];
  const count = (status) => batches.filter((batch) => batch.status === status).length;
  const startedAt = input.startedAt || new Date().toISOString();
  const completedAt = input.completedAt || new Date().toISOString();
  const total = Math.max(0, Number(input.total) || 0);
  const resolved = Math.max(0, Number(input.resolved) || 0);
  const summary = {
    requested: total,
    resolved,
    remaining: Math.max(0, total - resolved),
    resolvedBatches: count('resolved'),
    skippedBatches: count('skipped'),
    rolledBackBatches: count('rolled_back'),
    stoppedBatches: count('stopped'),
    changedFiles: [...new Set((input.written || []).filter(Boolean))],
    limited: input.limited === true,
    plannedBatches: Number(input.plannedBatches) || batches.length,
    maxBatches: Number(input.maxBatches) || batches.length,
  };
  return {
    schemaVersion: 1,
    startedAt,
    completedAt,
    durationMs: Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime()) || 0,
    outcome: summary.remaining === 0 && summary.rolledBackBatches === 0 && summary.stoppedBatches === 0 ? 'converged' : summary.resolved > 0 ? 'partial' : 'not_converged',
    summary,
    batches,
  };
}

module.exports = { planRepairBatches, similarDescription, sameRootCause, remainingFindings, rootCauseKey, assessBatchConvergence, buildRepairAudit };
