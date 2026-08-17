const path = require('path');
const fs = require('fs');
const { runCommand } = require('./runner');

// 執行 tests/ 下的測試並解析 pass/fail(依技術棧命令)
async function runTests(dir, timeoutMs = 90000, stack, context = {}) {
  const testsDir = path.join(dir, 'tests');
  if (!fs.existsSync(testsDir)) throw new Error('缺少 tests/ 目錄 — 請先生成測試');
  const isPy = !!(stack && stack.lang === 'python');
  const cmd = isPy ? 'pytest' : process.execPath;
  const args = isPy ? ['-q'] : ['--test'];
  const sandbox = context.sandbox ? { image: isPy ? 'python:3.12-alpine' : 'node:22-alpine', ...context.sandbox } : undefined;
  const result = await runCommand({ cmd, args, cwd: dir, timeoutMs, signal: context.signal, registerCleanup: context.registerCleanup, sandbox });
  const out = result.output;
  const code = result.code;
      let pass = 0, fail = 0;
      if (isPy) {
        const mPass = out.match(/(\d+)\s+passed/);
        const mFail = out.match(/(\d+)\s+failed/);
        pass = +(mPass && mPass[1]) || 0;
        fail = +(mFail && mFail[1]) || 0;
      } else {
        pass = +(out.match(/#\s*pass\s+(\d+)/) || [])[1] || 0;
        fail = +(out.match(/#\s*fail\s+(\d+)/) || [])[1] || 0;
      }
  return { pass, fail, code, output: out.slice(-4000) };
}

module.exports = { runTests };
