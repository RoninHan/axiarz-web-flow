const test = require('node:test');
const assert = require('node:assert/strict');
const { planRepairBatches, similarDescription, remainingFindings, rootCauseKey, assessBatchConvergence, buildRepairAudit } = require('../modules/review/review-repair');

test('review repair groups related findings and bounds every batch', () => {
  const findings = [
    { category: 'auth', file: 'server.js', desc: 'a' },
    { category: 'auth', file: 'server.js', desc: 'b' },
    { category: 'auth', file: 'server.js', desc: 'c' },
    { category: 'xss', file: 'public/app.js', desc: 'd' },
  ];
  const batches = planRepairBatches(findings, 2);
  assert.deepEqual(batches.map((batch) => batch.findings.length), [2, 1, 1]);
  assert.equal(batches[0].file, 'server.js');
  assert.equal(batches[2].category, 'xss');
});

test('review repair clusters duplicate password findings into one root cause', () => {
  const findings = [
    { category: 'auth', file: 'src/routes/auth.js', desc: '查询未包含 password_hash，bcrypt 无法校验' },
    { category: 'auth', file: 'src/routes/auth.js', desc: 'user.password 未定义，密码登录失败' },
    { category: 'auth', file: 'src/routes/auth.js', desc: '应在 SELECT 中读取 password_hash 字段' },
  ];
  assert.equal(new Set(findings.map(rootCauseKey)).size, 1);
  assert.equal(planRepairBatches(findings, 4).length, 1);
});

test('review repair rolls back when a batch adds a new high-risk root cause', () => {
  const before = [{ severity: 'high', category: 'auth', file: 'auth.js', desc: 'password_hash 未读取' }];
  const after = [{ severity: 'high', category: 'injection', file: 'auth.js', desc: 'SQL 字符串拼接可能注入' }];
  const result = assessBatchConvergence(before, after, { staticOk: true, testsOk: true });
  assert.equal(result.ok, false);
  assert.equal(result.worsened, true);
});

test('review repair does not treat an existing sibling root cause as newly introduced', () => {
  const target = { severity: 'high', category: 'auth', file: 'auth.js', desc: 'password_hash 未读取' };
  const sibling = { severity: 'high', category: 'auth', file: 'auth.js', desc: 'JWT 没有过期时间' };
  const result = assessBatchConvergence([target], [sibling], { baselineFindings: [target, sibling], staticOk: true, testsOk: true });
  assert.equal(result.ok, true);
  assert.equal(result.newHigh.length, 0);
});

test('review repair matches findings after line numbers drift', () => {
  assert.equal(similarDescription('SQL 使用字符串插值，必须改为参数化查询。', '发现 SQL 字符串插值，应改用参数化查询'), true);
  const before = [{ file: 'db.js', line: '10', desc: 'SQL 使用字符串插值，必须改为参数化查询。' }];
  const after = [{ file: 'db.js', line: '88', desc: '发现 SQL 字符串插值，应改用参数化查询' }];
  assert.equal(remainingFindings(before, after).length, 1);
  assert.equal(remainingFindings(before, []).length, 0);
});

test('review repair audit explains convergence, rollback and safety limit', () => {
  const audit = buildRepairAudit({
    total: 6,
    resolved: 3,
    written: ['auth.js', 'auth.js'],
    limited: true,
    plannedBatches: 14,
    maxBatches: 12,
    startedAt: '2026-08-24T00:00:00.000Z',
    completedAt: '2026-08-24T00:00:02.500Z',
    batches: [
      { status: 'resolved', ok: true },
      { status: 'skipped', ok: true },
      { status: 'rolled_back', ok: false, error: '目标根因未减少' },
      { status: 'stopped', ok: false, error: '连续未收敛' },
    ],
  });
  assert.equal(audit.schemaVersion, 1);
  assert.equal(audit.outcome, 'partial');
  assert.equal(audit.durationMs, 2500);
  assert.equal(audit.summary.rolledBackBatches, 1);
  assert.equal(audit.summary.stoppedBatches, 1);
  assert.deepEqual(audit.summary.changedFiles, ['auth.js']);
  assert.equal(audit.summary.limited, true);
});

test('review repair audit reports a clean converged run', () => {
  const audit = buildRepairAudit({ total: 2, resolved: 2, batches: [{ status: 'resolved', ok: true }] });
  assert.equal(audit.outcome, 'converged');
  assert.equal(audit.summary.remaining, 0);
});
