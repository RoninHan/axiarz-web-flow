const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectTestAdapter, parseTestOutput, startCommand, isTestArtifact } = require('../modules/testing/test-adapter');
const { assessTestQuality } = require('../modules/testing/quality-gate');

function workspace(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-test-adapter-'));
  for (const [name, content] of Object.entries(files)) { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }
  return dir;
}

test('动态识别 pnpm、pytest、Maven、Gradle、PHPUnit、Go 与 Cargo', () => {
  assert.equal(detectTestAdapter(workspace({ 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '' })).run.cmd, 'pnpm');
  assert.equal(detectTestAdapter(workspace({ 'pyproject.toml': '[tool.pytest.ini_options]' })).id, 'pytest');
  assert.equal(detectTestAdapter(workspace({ 'pom.xml': '<project />' })).id, 'maven');
  assert.equal(detectTestAdapter(workspace({ 'build.gradle.kts': 'plugins {}' })).id, 'gradle');
  assert.equal(detectTestAdapter(workspace({ 'composer.json': '{}' })).id, 'phpunit');
  assert.equal(detectTestAdapter(workspace({ 'go.mod': 'module sample' })).id, 'go');
  assert.equal(detectTestAdapter(workspace({ 'Cargo.toml': '[package]' })).id, 'cargo');
});

test('启动命令注入动态端口且不使用 shell 字符串', () => {
  const dir = workspace({ 'pyproject.toml': '[project]', 'manage.py': '' });
  const command = startCommand(detectTestAdapter(dir), 43123);
  assert.deepEqual(command, { cmd: 'python3', args: ['manage.py', 'runserver', '127.0.0.1:43123', '--noreload'] });
  const next = workspace({ 'package.json': JSON.stringify({ scripts: { dev: 'next dev' }, dependencies: { next: '15' } }) });
  assert.deepEqual(startCommand(detectTestAdapter(next), 43124), { cmd: 'npm', args: ['run', 'dev', '--', '-H', '127.0.0.1', '-p', '43124'] });
});

test('解析多生态测试计数', () => {
  assert.deepEqual(parseTestOutput({ id: 'pytest' }, '8 passed, 2 failed', 1), { pass: 8, fail: 2 });
  assert.deepEqual(parseTestOutput({ id: 'maven' }, 'Tests run: 12, Failures: 1, Errors: 2, Skipped: 0', 1), { pass: 9, fail: 3 });
  assert.deepEqual(parseTestOutput({ id: 'cargo' }, 'test result: ok. 5 passed; 0 failed; 0 ignored', 0), { pass: 5, fail: 0 });
});

test('Java 与 Go 测试进入通用质量门禁，业务文件不属于测试产物', () => {
  const java = workspace({ 'pom.xml': '<project />', 'src/test/java/AppTest.java': '@Test void works(){ assertEquals(2, 1 + 1); }' });
  const javaAdapter = detectTestAdapter(java);
  assert.equal(assessTestQuality(java, javaAdapter).ok, true);
  const go = workspace({ 'go.mod': 'module sample', 'api_test.go': 'package sample\nfunc TestAPI(t *testing.T){ if 1 != 2 { t.Errorf("bad") } }' });
  const goAdapter = detectTestAdapter(go);
  assert.equal(assessTestQuality(go, goAdapter).ok, true);
  assert.equal(isTestArtifact(goAdapter, 'api_test.go'), true);
  assert.equal(isTestArtifact(goAdapter, 'main.go'), false);
});
