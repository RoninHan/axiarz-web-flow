const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const insights = require('../modules/workspace/insights');

test('版本中心列出当前与历史版本并计算差异', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-insights-')); const root = path.join(dir, '.taskflow'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'requirement.json'), JSON.stringify({ title: 'new', goals: ['a'] }));
  fs.writeFileSync(path.join(root, 'requirement-history.json'), JSON.stringify([{ savedAt: '2026-01-01T00:00:00Z', snapshot: { title: 'old', goals: [] } }]));
  const versions = insights.versions(dir); assert.equal(versions.length, 2);
  const selected = insights.snapshot(dir, 'requirement:0'); assert.equal(selected.value.title, 'old'); assert.ok(selected.diff.changedLines > 0);
});

test('LLM 趋势按工作区持久化并限制记录', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-insights-'));
  insights.recordLLM(dir, { operation: 'test', durationMs: 10, promptTokens: 2, completionTokens: 3, ok: true });
  const result = insights.trends(dir); assert.equal(result.llm.length, 1); assert.equal(result.llm[0].completionTokens, 3);
});
