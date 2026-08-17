const test = require('node:test');
const assert = require('node:assert/strict');
const { runCommand, isolatedEnv } = require('../services/runner');

test('Runner 預設不向專案子進程洩漏 LLM 金鑰', () => {
  const old = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'secret';
  try { assert.equal(isolatedEnv({}).OPENAI_API_KEY, undefined); }
  finally {
    if (old === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = old;
  }
});

test('Runner 在指定 cwd 執行並收集輸出', async () => {
  const result = await runCommand({
    cmd: process.execPath,
    args: ['-e', 'process.stdout.write(process.cwd())'],
    cwd: __dirname,
    timeoutMs: 3000,
  });
  assert.equal(result.code, 0);
  assert.equal(result.output, __dirname);
});

test('Runner 接收取消信號並終止子進程', async () => {
  const controller = new AbortController();
  const running = runCommand({
    cmd: process.execPath,
    args: ['-e', 'setInterval(() => {}, 1000)'],
    cwd: __dirname,
    timeoutMs: 5000,
    signal: controller.signal,
  });
  controller.abort(new Error('測試取消'));
  await assert.rejects(running, /測試取消/);
});
