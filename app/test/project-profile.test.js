const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectProject } = require('../modules/workspace/project-profile');

function workspace(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-profile-'));
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

test('识别 Next.js、包管理器、数据库与测试工具并进入通用 Agent 模式', () => {
  const dir = workspace({ 'package.json': JSON.stringify({ packageManager: 'pnpm@9', dependencies: { next: '15', react: '19', pg: '8' }, devDependencies: { vitest: '3', '@playwright/test': '1' } }) });
  const profile = detectProject(dir, { persist: false, commandExists: (id) => id === 'node' ? '/usr/bin/node' : '' });
  assert.equal(profile.primary, 'Next.js');
  assert.equal(profile.mode, 'generic-agent');
  assert.deepEqual(profile.packageManagers, ['pnpm']);
  assert.ok(profile.databases.includes('PostgreSQL'));
  assert.ok(profile.testFrameworks.includes('Playwright'));
});

test('识别完整 Express SQLite 工程并匹配原生适配器', () => {
  const dir = workspace({ 'package.json': JSON.stringify({ dependencies: { express: '5', 'better-sqlite3': '12' } }) });
  const profile = detectProject(dir, { persist: false, commandExists: () => '/runtime' });
  assert.equal(profile.mode, 'native-adapter');
  assert.equal(profile.adapterId, 'fullstack-js');
});

test('空工作区返回可解释的新项目画像', () => {
  const dir = workspace({});
  const profile = detectProject(dir, { persist: false, commandExists: () => '' });
  assert.equal(profile.workspaceKind, 'empty');
  assert.match(profile.issues[0], /尚无工程清单/);
});
