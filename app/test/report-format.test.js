const test = require('node:test');
const assert = require('node:assert/strict');
const { contractJUnit, contractSarif, testJUnit, testSarif } = require('../modules/testing/report-format');

const report = { pass: 1, fail: 1, results: [
  { scenario: 'default', method: 'GET', path: '/ok', endpoint: '/ok', durationMs: 12, ok: true, issues: [] },
  { scenario: 'cross_tenant_list_page_2', method: 'GET', path: '/items', endpoint: '/items?page=2', durationMs: 8, ok: false, issues: ['列表洩漏 <secret>'] },
] };

test('JUnit 输出测试数、失败数并转义 XML', () => {
  const xml = contractJUnit(report);
  assert.match(xml, /tests="2" failures="1"/);
  assert.match(xml, /&lt;secret&gt;/);
});

test('SARIF 仅输出失败结果与场景 ruleId', () => {
  const sarif = contractSarif(report);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].ruleId, 'http-contract.cross_tenant_list_page_2');
});

test('测试报告在 JUnit 与 SARIF 中暴露门禁失败', () => {
  const failed = { ok: false, pass: 0, fail: 1, code: 2, issues: ['没有执行任何用例'], output: 'crashed' };
  assert.match(testJUnit(failed), /没有执行任何用例/);
  assert.equal(testSarif(failed).runs[0].results[0].level, 'error');
});
