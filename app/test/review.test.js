const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scanSecurity, scanDependencies, dependencyAuditFindings, normalizeAIFindings, regressionFromReports, buildReport, saveReviewReport, loadReviewReport, createReviewCheckpoint, enforceReviewScope, restoreReviewCheckpoint, reviewChangeBudget } = require('../modules/review/review');

function workspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-review-'));
  fs.mkdirSync(path.join(dir, '.taskflow'));
  return dir;
}

test('Review 确定性扫描识别密钥、SQL 插值与不安全 HTML', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'server.js'), "const apiKey = 'production-secret-123';\nconst q = `SELECT * FROM users WHERE id=${userId}`;");
  fs.writeFileSync(path.join(dir, 'index.html'), '<script>target.innerHTML = userInput</script>');
  const rules = scanSecurity(dir).map((item) => item.ruleId);
  assert.ok(rules.includes('secret-hardcoded'));
  assert.ok(rules.includes('sql-interpolation'));
  assert.ok(rules.includes('unsafe-html'));
});

test('Review 门禁阻止高危问题和回归失败', () => {
  const report = buildReport({ staticResult: { ok: true, checked: 1, errors: [] }, aiFindings: [{ severity: 'high', file: 'server.js', desc: '认证接口存在明确越权风险' }], securityFindings: [], dependencyFindings: [], regression: { ok: false, checks: { unit: false } }, startedAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(report.gate.ok, false);
  assert.equal(report.counts.high, 1);
  assert.ok(report.gate.issues.some((issue) => issue.includes('高危')));
  assert.ok(report.gate.issues.some((issue) => issue.includes('回归')));
});

test('Review 回归要求单元、HTTP 与浏览器全部真实执行通过', () => {
  assert.equal(regressionFromReports({ ok: true, fail: 0 }, { fail: 0, results: [{}] }, { ok: true, total: 1 }).ok, true);
  assert.equal(regressionFromReports({ ok: true, fail: 0 }, { fail: 0, results: [] }, { ok: true, total: 1 }).ok, false);
});

test('Review 保存 JSON、Markdown、SARIF 与最近历史', () => {
  const dir = workspace();
  const report = buildReport({ staticResult: { ok: true, checked: 1, errors: [] }, aiFindings: [], securityFindings: [], dependencyFindings: [], regression: { ok: true, checks: { unit: true, httpContract: true, browserE2E: true } }, startedAt: new Date().toISOString() });
  saveReviewReport(dir, report);
  for (const name of ['review.json', 'review-report.md', 'review.sarif', 'review-history.json']) assert.ok(fs.existsSync(path.join(dir, '.taskflow', name)));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.taskflow', 'review.json'))).gate.ok, true);
  assert.equal(loadReviewReport(dir).gate.ok, true);
});

test('历史工作区只恢复完整且版本有效的 Review 报告', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, '.taskflow', 'review.json'), JSON.stringify({ findings: [] }));
  assert.equal(loadReviewReport(dir), null);
});

test('AI Review 丢弃不存在文件、低置信度和无法由源码验证的发现', () => {
  const files = [{ path: 'src/auth.js', content: "const user = db.get('SELECT id FROM users');\ncheck(user);" }];
  const findings = normalizeAIFindings([
    { ruleId: 'missing-password', severity: 'high', category: 'auth', file: 'src/auth.js', line: 1, desc: '查询没有选择密码字段导致登录失败', evidence: "SELECT id FROM users", confidence: 0.94 },
    { ruleId: 'hallucinated', severity: 'high', file: 'src/missing.js', desc: '不存在文件中的推测问题', evidence: 'unsafe()', confidence: 0.99 },
    { ruleId: 'low-confidence', severity: 'mid', file: 'src/auth.js', desc: '置信度过低的问题不应进入报告', evidence: 'check(user)', confidence: 0.4 },
    { ruleId: 'ungrounded', severity: 'high', file: 'src/auth.js', desc: '证据不在真实源码中的问题', evidence: 'eval(request.body)', confidence: 0.99 },
  ], files);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'missing-password');
  assert.equal(findings[0].confidence, 0.94);
});

test('AI Review 同一根因跨行重复项合并并保持稳定 ID', () => {
  const files = [{ path: 'src/auth.js', content: "const password_hash = row.password_hash;\nverify(password_hash);" }];
  const first = normalizeAIFindings([
    { ruleId: 'auth-password-field', severity: 'high', category: 'auth', file: 'src/auth.js', line: 1, desc: '密码字段选择错误导致认证失败', evidence: 'password_hash', confidence: 0.9 },
    { ruleId: 'auth-password-field', severity: 'mid', category: 'auth', file: 'src/auth.js', line: 2, desc: '认证读取了错误的密码字段', evidence: 'password_hash', confidence: 0.8 },
  ], files);
  const shifted = normalizeAIFindings([
    { ruleId: 'auth-password-field', severity: 'high', category: 'auth', file: 'src/auth.js', line: 2, desc: '密码字段选择错误导致认证失败', evidence: 'password_hash', confidence: 0.9 },
  ], files);
  assert.equal(first.length, 1);
  assert.equal(first[0].occurrences, 2);
  assert.equal(first[0].id, shifted[0].id);
});

test('Review 回修检查点恢复非目标文件修改', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'allowed.js'), 'old allowed');
  fs.writeFileSync(path.join(dir, 'unrelated.js'), 'keep me');
  const checkpoint = createReviewCheckpoint(dir);
  fs.writeFileSync(path.join(dir, 'allowed.js'), 'new allowed');
  fs.writeFileSync(path.join(dir, 'unrelated.js'), 'bad rewrite');
  fs.writeFileSync(path.join(dir, 'surprise.js'), 'unrequested new source');
  const reverted = enforceReviewScope(dir, checkpoint, ['allowed.js']);
  assert.deepEqual(reverted, ['unrelated.js', 'surprise.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'allowed.js'), 'utf8'), 'new allowed');
  assert.equal(fs.readFileSync(path.join(dir, 'unrelated.js'), 'utf8'), 'keep me');
  assert.equal(fs.existsSync(path.join(dir, 'surprise.js')), false);
});

test('Review 回修失败会恢复整批修改和删除新增文件', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'target.js'), 'const stable = true;\n');
  const checkpoint = createReviewCheckpoint(dir);
  fs.writeFileSync(path.join(dir, 'target.js'), 'const broken = ;\n');
  fs.writeFileSync(path.join(dir, 'extra.js'), 'unexpected\n');
  const restored = restoreReviewCheckpoint(dir, checkpoint);
  assert.ok(restored.includes('target.js'));
  assert.ok(restored.includes('extra.js'));
  assert.equal(fs.readFileSync(path.join(dir, 'target.js'), 'utf8'), 'const stable = true;\n');
  assert.equal(fs.existsSync(path.join(dir, 'extra.js')), false);
});

test('Review 回修限制每批修改文件数和代码行数', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'target.js'), 'a\nb\nc\n');
  const checkpoint = createReviewCheckpoint(dir);
  fs.writeFileSync(path.join(dir, 'target.js'), 'x\ny\nz\n');
  const budget = reviewChangeBudget(dir, checkpoint, ['target.js'], { maxFiles: 1, maxChangedLines: 2 });
  assert.equal(budget.ok, false);
  assert.equal(budget.changedFiles.length, 1);
  assert.ok(budget.changedLines > 2);
});

test('Review 依赖策略与 npm audit 结果归一化', () => {
  const dir = workspace();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { demo: '*' } }));
  assert.ok(scanDependencies(dir).some((item) => item.ruleId === 'dependency-unpinned'));
  const findings = dependencyAuditFindings({ vulnerabilities: { demo: { severity: 'high', fixAvailable: true, via: [{ title: 'Prototype Pollution' }] } } });
  assert.equal(findings[0].severity, 'high');
});
