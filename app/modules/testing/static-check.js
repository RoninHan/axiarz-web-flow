const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 靜態檢查:語法檢查(依技術棧)
// Express:node --check 逐個 .js 檔;FastAPI:python -m py_compile 逐個 .py 檔
function staticCheck(dir, stack) {
  const isPy = !!(stack && stack.lang === 'python');
  const files = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const fp = path.join(d, name);
      if (['node_modules', '.taskflow', '.git', 'docs', '.venv', '__pycache__', 'dist'].includes(name)) continue;
      let st;
      try { st = fs.statSync(fp); } catch { continue; }
      if (st.isDirectory()) walk(fp);
      else if (isPy ? /\.py$/.test(name) : /\.js$/.test(name)) files.push(fp);
    }
  };
  walk(dir);
  const errors = [];
  for (const fp of files) {
    let r;
    if (isPy) {
      r = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'py_compile', fp], { timeout: 10000, encoding: 'utf8' });
    } else {
      // node --check 遵循 package.json 的 module 类型，既支持 CommonJS 也支持 ESM；
      // vm.Script 会把合法的 import/export 错判成语法错误。
      r = spawnSync(process.platform === 'win32' ? 'node.exe' : 'node', ['--check', fp], { timeout: 10000, encoding: 'utf8' });
    }
    if (r.status !== 0) {
      const msg = ((r.stderr || r.stdout || '').trim().split('\n')[0] || '語法錯誤').slice(0, 200);
      errors.push({ file: path.relative(dir, fp), message: msg });
    }
  }
  return { ok: errors.length === 0, checked: files.length, errors };
}

module.exports = { staticCheck };
