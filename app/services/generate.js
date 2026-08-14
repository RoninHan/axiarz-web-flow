const fs = require('fs');
const path = require('path');
const { callLLM, extractJSON, emitProgress } = require('./llm');
const project = require('./project');

// 全棧代碼拆成小批次;代碼類文件用 raw 輸出(避免 JSON 轉義問題),多文件小批次用 JSON
const BATCHES = [
  {
    name: '後端', raw: false, refHtml: false,
    system: `你是後端工程師。依 spec.json 與技術棧選型生成後端,只輸出 JSON { "files": { "路徑": "內容" } }:
- server.js: Express(依技術棧後端選型),載入 ./db.js,依 apiContracts 實現 RESTful 路由(正確狀態碼與權限);綁定 127.0.0.1,端口 process.env.PORT || 3000;啟動輸出 console.log('listening on http://127.0.0.1:'+port)
- db.js: better-sqlite3(依資料庫選型),依 dataModels 建表(含 constraints 與 fk)
文件完整可運行,不要省略。`,
  },
  {
    name: '前端 HTML', raw: true, refHtml: false, path: 'public/index.html',
    system: `你是前端工程師。依 spec.json 生成前端首頁 index.html:調用後端 API 實現主要功能,中文文案,引用 style.css 與 app.js,完整語義化 HTML。只輸出 HTML 代碼,不要 markdown 包裝與說明。`,
  },
  {
    name: '前端 CSS', raw: true, refHtml: true, path: 'public/style.css',
    system: `你是前端工程師。依 spec.json 與 HTML 結構生成 style.css:完整現代淺色樣式,呼應 HTML 的 class/id;額外要求含 RWD 則務必媒體查詢。只輸出 CSS 代碼,不要 markdown 包裝。`,
  },
  {
    name: '前端 JS', raw: true, refHtml: true, path: 'public/app.js',
    system: `你是前端工程師。依 spec.json 與 HTML 結構生成 app.js:fetch 調用後端 API,渲染列表/表單/交互,綁定 HTML 元素。只輸出 JS 代碼,不要 markdown 包裝。`,
  },
  {
    name: '工程化', raw: false, refHtml: false,
    system: `你是全棧工程師。生成工程化文件,只輸出 JSON { "files": { "路徑": "內容" } }:
- package.json: 依賴 express、better-sqlite3;scripts.start = "node server.js"
- .env.example: PORT、DATABASE_URL 等範例
- README.md: 含啟動方式(npm install && npm start)`,
  },
];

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

// 契約檢查:掃描生成代碼是否包含 spec 中全部表名與 API 路徑 + 必要文件
function contractCheck(dir, spec) {
  const files = walk(dir, '', []);
  let code = '';
  for (const f of files) {
    try { code += fs.readFileSync(path.join(dir, f), 'utf8'); } catch {}
  }
  const issues = [];
  for (const m of spec.dataModels || []) if (!code.includes(m.table)) issues.push(`缺數據表 ${m.table}`);
  for (const a of spec.apiContracts || []) {
    const p = a.path.replace(/:[^/]+/g, ':param'); // 路徑參數正規化
    if (!code.includes(p) && !code.includes(a.path)) issues.push(`缺 API ${a.method} ${a.path}`);
  }
  if (!fs.existsSync(path.join(dir, 'server.js'))) issues.push('缺 server.js');
  if (!fs.existsSync(path.join(dir, 'public', 'index.html'))) issues.push('缺前端 public/index.html');
  if (!fs.existsSync(path.join(dir, 'public', 'style.css'))) issues.push('缺前端 public/style.css');
  if (!fs.existsSync(path.join(dir, 'package.json'))) issues.push('缺 package.json');
  return issues;
}

function stripFences(text) {
  return String(text || '').replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```\s*$/, '').trim();
}

async function generateCode(dir, settings) {
  const spec = project.readSpec(dir);
  if (!spec) throw new Error('缺少 .taskflow/spec.json — 請先完成規格確認');
  let contract = [];
  let written = [];
  let rounds = 0;
  const MAX_ROUNDS = 3;
  let tweaks = [];
  try { tweaks = project.readTweaks(dir); } catch {}
  let changes = [];
  try { changes = project.readChangeRequests(dir); } catch {}
  const tweakNote = tweaks.length
    ? `\n\nUI 微調要求(務必套用):\n${tweaks.map(t=>`- 元素 ${t.sel} 的文字改為 "${t.new}"`).join('\n')}`
    : '';
  const changeNote = changes.length
    ? `\n\n修改要求(務必套用):\n${changes.map(c=>'- ' + c).join('\n')}`
    : '';
  const fixOut = project.readJson(dir, 'test-fix');
  const fixNote = fixOut && fixOut.output
    ? `\n\n上次測試失敗輸出(請修復後重新生成,確保測試通過):\n${String(fixOut.output).slice(0, 3000)}`
    : '';
  const rvFindings = project.readJson(dir, 'review-fix');
  const rvNote = rvFindings && Array.isArray(rvFindings.findings) && rvFindings.findings.length
    ? `\n\n審查待修問題(請一併修復):\n${rvFindings.findings.map(f=>`- [${f.severity}] ${f.file}${f.line?':'+f.line:''} ${f.desc}`).join('\n')}`
    : '';
  const ts = spec.techStack || {};
  const sel = (ts.options || []).find(o => o.id === ts.selected) || {};
  const stackNote = `\n\n技術棧(必須嚴格依此生成,不得替換):\n- 方案: ${sel.label || ts.selected || 'classic-mpa'}\n- 前端: ${sel.frontend || 'Vanilla JS'}\n- 後端: ${sel.backend || 'Express'}\n- 資料庫: ${sel.db || 'SQLite'}\n- 認證: ${sel.auth || '—'}\n${ts.extraRequirement ? '- 額外要求(務必滿足): ' + ts.extraRequirement : ''}`;
  const baseUser = `spec.json:\n${JSON.stringify(spec, null, 2)}${stackNote}${tweakNote}${changeNote}${fixNote}${rvNote}`;
  for (rounds = 1; rounds <= MAX_ROUNDS; rounds++) {
    const user = rounds === 1
      ? baseUser
      : `${baseUser}\n\n上次生成缺失以下項目,請補齊:\n${contract.map(i=>'- ' + i).join('\n')}`;
    const files = {};
    let frontendHtml = '';
    for (const b of BATCHES) {
      emitProgress('生成' + b.name);
      const user2 = (b.refHtml && frontendHtml) ? user + `\n\nHTML 結構(節選):\n${frontendHtml.slice(0, 5000)}` : user;
      const out = await callLLM({ system: b.system, user: user2, json: !b.raw }, settings);
      if (b.raw) {
        files[b.path] = stripFences(out);
        if (b.path === 'public/index.html') frontendHtml = files[b.path];
      } else {
        let parsed;
        try { parsed = extractJSON(out); } catch { parsed = { files: {} }; }
        Object.assign(files, parsed.files || parsed);
      }
    }
    if (!Object.keys(files).length) throw new Error('LLM 未返回 files 結構');

    written = [];
    for (const [p, c] of Object.entries(files)) {
      if (typeof c !== 'string') continue;
      let fp;
      try { fp = project.resolveIn(dir, p); } catch { continue; }   // 路徑穿越防護
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, c);
      written.push(p);
    }
    contract = contractCheck(dir, spec);
    if (!contract.length) break;
  }
  return { written, contract, rounds };
}

module.exports = { generateCode, contractCheck };
