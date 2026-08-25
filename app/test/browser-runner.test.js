const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { freePort, waitForHttp } = require('../modules/testing/browser-runner');
const { allowedUrl, safeArtifactName, redactArgs, assertLoopbackUrl, isHighRiskAction } = require('../modules/testing/browser-agent');

test('浏览器 Runner 分配可用动态端口', async () => {
  const first = await freePort();
  const second = await freePort();
  assert.ok(first > 0);
  assert.ok(second > 0);
  assert.notEqual(first, second);
});

test('浏览器 Runner 等待真实 HTTP 服务就绪', async () => {
  const port = await freePort();
  const server = http.createServer((_req, response) => response.end('ok'));
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    assert.equal(await waitForHttp(`http://127.0.0.1:${port}`, { exitCode: null }, 1000), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('浏览器 Agent 只允许访问当前项目 Origin', () => {
  assert.equal(allowedUrl('http://127.0.0.1:3000', '/login'), 'http://127.0.0.1:3000/login');
  assert.throws(() => allowedUrl('http://127.0.0.1:3000', 'https://example.com'), (error) => error.code === 'BROWSER_ORIGIN_DENIED');
  assert.throws(() => allowedUrl('http://127.0.0.1:3000', 'file:///etc/passwd'), (error) => error.code === 'BROWSER_ORIGIN_DENIED');
});

test('浏览器证据文件名移除路径和协议字符', () => {
  assert.equal(safeArtifactName('../../login:success'), 'login-success');
});

test('浏览器 Agent 日志不会记录密码与 token', () => {
  assert.equal(redactArgs('fill', { selector: '#login-password', value: 'secret123' }).value, '[REDACTED]');
  assert.equal(redactArgs('open', { token: 'abc', nested: { apiKey: 'key' } }).token, '[REDACTED]');
  assert.equal(redactArgs('open', { nested: { apiKey: 'key' } }).nested.apiKey, '[REDACTED]');
});

test('用户 Chrome 连接只接受本机调试端点和项目地址', () => {
  assert.equal(assertLoopbackUrl('http://127.0.0.1:9222', 'endpoint').port, '9222');
  assert.throws(() => assertLoopbackUrl('https://remote.example.com', 'endpoint'), /仅允许本机/);
});

test('用户 Chrome 高风险操作必须进入确认流程', () => {
  assert.equal(isHighRiskAction('#delete-ticket', '删除工单'), true);
  assert.equal(isHighRiskAction('.primary', '保存草稿'), false);
});
