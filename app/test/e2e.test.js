const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateE2EPlan, assessE2EQuality, classifyFailure, saveHistory } = require('../modules/testing/e2e');

function fixture(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-e2e-'));
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), html);
  return dir;
}

test('从真实 DOM 生成首页、登录与注册 E2E 场景', () => {
  const dir = fixture('<body><form id="login-form"><input id="login-email"><input id="login-password"></form><a id="show-register"></a><form id="register-form"></form></body>');
  const plan = generateE2EPlan(dir, { features: [{ id: 'F-01', priority: 'P0', name: '用户登录', description: '' }] });
  assert.deepEqual(plan.scenarios.map((scenario) => scenario.id), ['smoke-homepage', 'auth-login-form', 'auth-register-navigation']);
  assert.ok(fs.existsSync(path.join(dir, 'tests', 'e2e', 'plan.json')));
});

test('E2E 质量门禁检查执行、P0 覆盖和浏览器错误', () => {
  const spec = { features: [{ id: 'F-01', priority: 'P0' }, { id: 'F-02', priority: 'P0' }] };
  const plan = { scenarios: [{ featureIds: ['F-01'], steps: [{ tool: 'assert' }] }] };
  const quality = assessE2EQuality(plan, { total: 1, fail: 0, consoleErrors: 1, serverErrors: 0 }, spec);
  assert.equal(quality.ok, false);
  assert.deepEqual(quality.missingP0, ['F-02']);
  assert.ok(quality.issues.some((issue) => issue.includes('Console')));
});

test('E2E 失败分类支持选择器、认证、后端与前端运行时', () => {
  assert.equal(classifyFailure('locator #submit 元素不可见'), 'selector');
  assert.equal(classifyFailure('HTTP 403 权限不足'), 'auth');
  assert.equal(classifyFailure('server returned 500'), 'backend');
  assert.equal(classifyFailure('TypeError in console'), 'frontend-runtime');
});

test('E2E 历史只保留最近 20 次执行', () => {
  const dir = fixture('<body></body>');
  fs.mkdirSync(path.join(dir, '.taskflow'), { recursive: true });
  for (let index = 0; index < 22; index += 1) {
    saveHistory(dir, { runId: `run-${index}`, ok: true, total: 1, pass: 1, fail: 0, consoleErrors: 0, serverErrors: 0, artifacts: { root: `.taskflow/test-runs/run-${index}` } });
  }
  const history = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow', 'e2e-history.json'), 'utf8'));
  assert.equal(history.length, 20);
  assert.equal(history[0].runId, 'run-2');
  assert.equal(history[19].runId, 'run-21');
});
