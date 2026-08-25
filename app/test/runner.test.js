const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCommand, isolatedEnv } = require('../infrastructure/runner');

test('Runner 預設不向專案子進程洩漏 LLM 金鑰', () => {
  const old = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'secret';
  try { assert.equal(isolatedEnv({}).OPENAI_API_KEY, undefined); }
  finally {
    if (old === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = old;
  }
});

test('Runner 不向被测项目继承 Electron Node 模式', () => {
  const old = process.env.ELECTRON_RUN_AS_NODE;
  process.env.ELECTRON_RUN_AS_NODE = '1';
  try { assert.equal(isolatedEnv({}).ELECTRON_RUN_AS_NODE, undefined); }
  finally {
    if (old === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
    else process.env.ELECTRON_RUN_AS_NODE = old;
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

test('Runner 超时会终止命令产生的整棵进程树', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-runner-tree-'));
  const pidFile = path.join(dir, 'child.pid');
  const script = `const { spawn } = require('child_process'); const fs = require('fs'); const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid)); setInterval(() => {}, 1000);`;
  try {
    await assert.rejects(runCommand({ cmd: process.execPath, args: ['-e', script], cwd: dir, timeoutMs: 300 }), /命令逾時/);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.throws(() => process.kill(childPid, 0), /ESRCH/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
