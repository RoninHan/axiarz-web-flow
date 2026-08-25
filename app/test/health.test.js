const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const health = require('../infrastructure/health');

test('health report distinguishes healthy required checks from optional degradation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-health-'));
  const report = health.inspect({ dir, userData: dir, agentHarnessAvailable: true, agentHarnessDetail: '@taskflow/agent-sdk 0.1.0', piAvailable: false, piDetail: 'missing', openPencilAvailable: false, openPencilDetail: 'missing', browserAvailable: true, browserDetail: 'chromium', encryptionAvailable: true, modelConfigured: true, modelDetail: 'model', jobs: [{ status: 'queued' }], runtime: { node: '22' } });
  assert.equal(report.status, 'degraded');
  assert.match(report.checks.find((item) => item.id === 'queue').detail, /排队 1/);
  assert.equal(report.checks.find((item) => item.id === 'pi').required, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('health report fails when required workspace/runtime checks fail', () => {
  const report = health.inspect({ dir: '/definitely/missing/taskflow', userData: '/missing', agentHarnessAvailable: false, piAvailable: false, browserAvailable: false, openPencilAvailable: false, encryptionAvailable: false, modelConfigured: false, jobs: [] });
  assert.equal(report.status, 'unhealthy');
  assert.ok(report.checks.filter((item) => item.required && !item.ok).length >= 3);
  assert.equal(report.checks.find((item) => item.id === 'agentHarness').ok, false);
});
