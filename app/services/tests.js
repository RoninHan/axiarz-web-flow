const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

// 執行 tests/ 下的測試並解析 pass/fail(依技術棧命令)
function runTests(dir, timeoutMs = 90000, stack) {
  const testsDir = path.join(dir, 'tests');
  if (!fs.existsSync(testsDir)) throw new Error('缺少 tests/ 目錄 — 請先生成測試');
  const isPy = !!(stack && stack.lang === 'python');
  const cmd = isPy ? 'pytest' : process.execPath;
  const args = isPy ? ['-q'] : ['--test'];
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd: dir, shell: process.platform === 'win32' });
    let out = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { proc.kill(); reject(new Error('測試逾時')); }, timeoutMs);
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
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
      resolve({ pass, fail, code, output: out.slice(-4000) });
    });
  });
}

module.exports = { runTests };
