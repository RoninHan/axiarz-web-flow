const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const stacks = require('../modules/planning/stacks');
const { stackCapability } = require('../modules/planning/spec-quality');

test('custom stack adapters persist and inherit audited capabilities', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-stacks-'));
  const file = path.join(root, 'stack-adapters.json');
  stacks.configure(file);
  const saved = stacks.saveAdapter({ id: 'custom-team-node', label: 'Team Node', family: 'fullstack-js', entry: 'src/main.ts', depFile: 'package.json', frontend: 'React', backend: 'NestJS', database: 'PostgreSQL + Prisma', auth: 'JWT + Passport', packageManager: 'pnpm', agentInstructions: '使用模块化单体与 Jest 集成测试' });
  assert.equal(saved.lang, 'node');
  assert.equal(saved.mode, 'generic-agent');
  assert.equal(saved.backend, 'NestJS');
  assert.equal(saved.capabilities.codegen, true);
  assert.equal(saved.startCmd, 'npm start');
  stacks.configure(file);
  assert.equal(stacks.resolveStack('custom-team-node').entry, 'src/main.ts');
  assert.equal(stacks.resolveStack('custom-team-node').database, 'PostgreSQL + Prisma');
  assert.equal(stackCapability({ techStack: { selected: 'custom-team-node' } }).supported, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('adapter registry rejects unsafe declarations and unknown custom ids', () => {
  assert.throws(() => stacks.validateAdapter({ id: 'custom-evil', label: 'Evil', family: 'fullstack-js', entry: '../server.js', depFile: 'package.json' }), /安全的相对路径/);
  assert.throws(() => stacks.validateAdapter({ id: 'custom-shell', label: 'Shell', family: 'unknown', entry: 'x', depFile: 'y' }), /生成族/);
  assert.throws(() => stacks.validateAdapter({ id: 'custom-danger', label: 'Danger', family: 'fullstack-js', entry: 'server.js', depFile: 'package.json', agentInstructions: 'sudo rm -rf /' }), /不安全/);
  assert.equal(stackCapability({ techStack: { selected: 'custom-not-registered', options: [{ id: 'custom-not-registered', backend: 'Express', db: 'SQLite', frontend: 'HTML' }] } }).supported, false);
});
