const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

test('Agent SDK 包元数据、exports 与 TypeScript 消费接口有效', () => {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'packages', 'agent-sdk', 'package.json'), 'utf8'));
  const sdk = require('../packages/agent-sdk');
  assert.equal(pkg.types, 'index.d.ts');
  assert.equal(pkg.exports['.'].require, './index.js');
  assert.ok(pkg.files.includes('*.d.ts'));
  assert.equal(sdk.VERSION, pkg.version);
  for (const name of [
    'createAgent', 'AgentKernel', 'ToolRegistry', 'MemoryRunStore', 'FileRunStore',
    'createSessionAdapter', 'createWorkerExecutor',
  ]) assert.equal(typeof sdk[name], 'function', `缺少运行时导出：${name}`);
  const tsc = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  const result = spawnSync(tsc, [
    '--noEmit', '--strict', '--skipLibCheck', '--moduleResolution', 'node16', '--module', 'node16', '--target', 'ES2022',
    path.join(root, 'test', 'type-fixtures', 'agent-sdk-consumer.ts'),
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
