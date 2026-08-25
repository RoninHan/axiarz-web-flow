const fs = require('fs');
const path = require('path');
const { resolveStack } = require('../planning/stacks');

// 遞迴列出檔案(排除 node_modules/.taskflow/.git/docs)
// 注意:docs/ 必須排除——docs/*.md 會記載數據模型表名,納入掃描會讓契約檢查的「表名子字串」誤判為已實現
function walk(dir, base, out) {
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    const rel = path.join(base, name);
    if (name === 'node_modules' || name === '.taskflow' || name === '.git' || name === 'docs') continue;
    const st = fs.statSync(fp);
    if (st.isDirectory()) walk(fp, rel, out);
    else if (st.isFile()) out.push(rel);
  }
  return out;
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 檢查代碼是否含 method + path 的路由定義(依技術棧風格)
function hasRoute(code, method, aPath, routeStyle) {
  const m = String(method || 'get').toLowerCase();
  if (!/^(get|post|put|patch|delete)$/.test(m)) return code.includes(aPath); // 非標準方法降級
  const norm = aPath.replace(/:[^/]+/g, ':param');   // 路徑參數正規化
  const alt = [...new Set([aPath, norm])].map(escapeRegExp).join('|');
  const re = routeStyle === 'fastapi'
    ? new RegExp(`@(app|router)\\.${m}\\s*\\(\\s*['"\`](${alt})['"\`]`, 'i')          // @app.get('/path')
    : new RegExp(`(app|router)\\s*\\.\\s*${m}\\s*\\(\\s*['"\`](${alt})['"\`]`, 'i'); // app.get('/path')
  return re.test(code);
}

// 語意狀態碼(201/204/401/403/404)缺失偵測(依技術棧風格)
function missingStatusCodes(code, response, routeStyle) {
  const SEM = ['201', '204', '401', '403', '404'];
  const declared = Object.keys(response || {}).filter(c => SEM.includes(c));
  if (routeStyle === 'fastapi') {
    return declared.filter(c => !new RegExp(`status_code\\s*=\\s*${c}|HTTPException\\s*\\([^)]*status_code\\s*=\\s*${c}`).test(code));
  }
  return declared.filter(c => !new RegExp(`status\\s*\\(\\s*${c}\\s*\\)|sendStatus\\s*\\(\\s*${c}\\s*\\)`).test(code));
}

// 契約檢查:表名 + API(method+path+狀態碼)+ 必要文件(依技術棧)
function contractCheck(dir, spec) {
  const stack = resolveStack((spec && spec.techStack && spec.techStack.selected) || 'fullstack-js');
  const routeStyle = stack.routeStyle;
  const files = walk(dir, '', []);
  let code = '';
  for (const f of files) {
    try { code += fs.readFileSync(path.join(dir, f), 'utf8'); } catch {}
  }
  const issues = [];
  for (const m of spec.dataModels || []) if (!code.includes(m.table)) issues.push(`缺數據表 ${m.table}`);
  for (const a of spec.apiContracts || []) {
    if (!hasRoute(code, a.method, a.path, routeStyle)) {
      issues.push(`缺 API ${a.method} ${a.path}`);
      continue;
    }
    const miss = missingStatusCodes(code, a.response, routeStyle);
    if (miss.length) issues.push(`API ${a.method} ${a.path} 缺狀態碼 ${miss.join('/')}`);
  }
  if (!fs.existsSync(path.join(dir, stack.entry))) issues.push(`缺 ${stack.entry}`);
  if (!fs.existsSync(path.join(dir, 'public', 'index.html'))) issues.push('缺前端 public/index.html');
  if (!fs.existsSync(path.join(dir, 'public', 'style.css'))) issues.push('缺前端 public/style.css');
  if (!fs.existsSync(path.join(dir, 'public', 'app.js'))) issues.push('缺前端 public/app.js');
  if (!fs.existsSync(path.join(dir, stack.depFile))) issues.push(`缺 ${stack.depFile}`);
  if (!fs.existsSync(path.join(dir, '.gitignore'))) issues.push('缺 .gitignore');
  if (!fs.existsSync(path.join(dir, 'README.md'))) issues.push('缺 README.md');
  return issues;
}

module.exports = { contractCheck, walk, hasRoute, missingStatusCodes };
