const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolvePiRuntime, runtimeLabel } = require('../services/pi-runtime');

test('pi 运行时优先使用显式环境变量', () => {
  const runtime = resolvePiRuntime({ env: { TASKFLOW_PI_BIN: '/custom/pi' }, roots: [] });
  assert.equal(runtime.bin, '/custom/pi');
  assert.equal(runtime.source, 'environment');
});

test('pi 运行时发现内置 Node 与 CLI', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-pi-runtime-'));
  const node = path.join(root, 'node_modules', 'node', 'bin', 'node');
  const cli = path.join(root, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js');
  fs.mkdirSync(path.dirname(node), { recursive: true });
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(node, ''); fs.writeFileSync(cli, '');
  const runtime = resolvePiRuntime({ env: {}, roots: [root], platform: 'darwin' });
  assert.equal(runtime.source, 'bundled');
  assert.deepEqual(runtime.prefixArgs, [cli]);
  assert.match(runtimeLabel(runtime), /內建 pi/);
});

test('未提供内置运行时时回退系统 PATH', () => {
  const runtime = resolvePiRuntime({ env: {}, roots: [] });
  assert.equal(runtime.bin, 'pi');
  assert.equal(runtime.source, 'path');
});
