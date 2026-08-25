const test = require('node:test');
const assert = require('node:assert/strict');
const { containerCommand, normalizePolicy } = require('../infrastructure/sandbox');

test('容器沙箱施加无网络、只读根目录与资源限制', () => {
  const command = containerCommand('/usr/local/bin/node', ['--test'], '/tmp/project', { mode: 'strict', runtime: 'docker', image: 'node:test' });
  assert.equal(command.cmd, 'docker');
  assert.equal(command.sandboxed, true);
  assert.ok(command.args.includes('none'));
  assert.ok(command.args.includes('--read-only'));
  assert.ok(command.args.includes('ALL'));
  assert.ok(command.args.includes('no-new-privileges'));
  assert.deepEqual(command.args.slice(-3), ['node:test', 'node', '--test']);
});

test('prefer 模式无运行时时安全降级并给出提示', () => {
  const command = containerCommand('node', ['--test'], '/tmp/project', { mode: 'prefer', runtime: null });
  assert.equal(command.sandboxed, false);
  assert.match(command.warning, /降级/);
});

test('strict 模式无运行时时阻止执行', () => {
  assert.throws(() => containerCommand('node', [], '/tmp/project', { mode: 'strict', runtime: null }), { code: 'SANDBOX_UNAVAILABLE' });
});

test('沙箱资源配置归一化', () => {
  const policy = normalizePolicy({ mode: 'strict', runtime: 'podman', memory: '1g', cpus: 2, pids: 64 });
  assert.equal(policy.memory, '1g');
  assert.equal(policy.cpus, '2');
  assert.equal(policy.pids, '64');
});

test('HTTP 沙箱生成端口映射与容器环境变量', () => {
  const command = containerCommand('node', ['server.js'], '/tmp/project', {
    mode: 'strict', runtime: 'docker', image: 'node:test', network: 'bridge',
    publish: ['127.0.0.1:3123:3123'], env: { PORT: '3123' }, name: 'taskflow-preview-test',
  });
  assert.ok(command.args.includes('bridge'));
  assert.ok(command.args.includes('127.0.0.1:3123:3123'));
  assert.ok(command.args.includes('PORT=3123'));
  assert.ok(command.args.includes('taskflow-preview-test'));
});
