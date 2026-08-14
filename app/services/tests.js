const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

// 執行 tests/ 下的 node:test 測試,解析 pass/fail
function runTests(dir, timeoutMs = 90000) {
  const testsDir = path.join(dir, 'tests');
  if (!fs.existsSync(testsDir)) throw new Error('缺少 tests/ 目錄 — 請先生成測試');
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--test'], { cwd: dir });
    let out = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { proc.kill(); reject(new Error('測試逾時')); }, timeoutMs);
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      const pass = +(out.match(/#\s*pass\s+(\d+)/) || [])[1] || 0;
      const fail = +(out.match(/#\s*fail\s+(\d+)/) || [])[1] || 0;
      resolve({ pass, fail, code, output: out.slice(-4000) });
    });
  });
}

module.exports = { runTests };
