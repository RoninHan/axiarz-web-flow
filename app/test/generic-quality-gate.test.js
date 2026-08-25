const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { genericContractCheck, pathCandidates, planQualityCommands } = require('../modules/testing/generic-quality-gate');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-generic-gate-')); }

test('通用契约检查不再强制 Express 的 public/server.js 结构', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"next-app","scripts":{"build":"next build"}}');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Next');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.next/\n');
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app', 'api.ts'), 'router.get("/api/projects/[projectId]", handler);');
  const issues = genericContractCheck(dir, { apiContracts: [{ method: 'GET', path: '/api/projects/:projectId' }], dataModels: [] });
  assert.deepEqual(issues, []);
});

test('通用契约检查识别 Next 文件路由并拒绝方法不匹配', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"next-app"}');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Next');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.next/\n');
  const routeDir = path.join(dir, 'app', 'api', 'projects', '[projectId]');
  fs.mkdirSync(routeDir, { recursive: true });
  fs.writeFileSync(path.join(routeDir, 'route.ts'), 'export async function GET() { return Response.json({}); }');
  assert.deepEqual(genericContractCheck(dir, { apiContracts: [{ method: 'GET', path: '/api/projects/:projectId' }] }), []);
  assert.ok(genericContractCheck(dir, { apiContracts: [{ method: 'DELETE', path: '/api/projects/:projectId' }] }).includes('缺 API DELETE /api/projects/:projectId'));
});

test('通用契约检查报告缺少的工程清单、文档和 API', () => {
  const dir = tempDir();
  const issues = genericContractCheck(dir, { apiContracts: [{ method: 'POST', path: '/api/items' }], dataModels: [] });
  assert.ok(issues.some((item) => /工程清单/.test(item)));
  assert.ok(issues.includes('缺 README.md'));
  assert.ok(issues.includes('缺 .gitignore'));
  assert.ok(issues.includes('缺 API POST /api/items'));
});

test('质量检查计划按工程类型选择确定性命令', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc --noEmit', build: 'next build', test: 'vitest run' } }));
  fs.mkdirSync(path.join(dir, 'tests'));
  fs.writeFileSync(path.join(dir, 'tests', 'app.test.ts'), 'test("ok", () => {});');
  const planned = planQualityCommands(dir, { languages: ['JavaScript / TypeScript'] });
  assert.deepEqual(planned.commands.map((item) => item.id), ['node-typecheck', 'node-build', 'node-test']);
  assert.ok(pathCandidates('/api/items/:id').includes('/api/items/[id]'));
});
