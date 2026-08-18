const fs = require('fs');
const path = require('path');
const { callLLM, extractJSON, emitProgress, tweakNoteText } = require('./llm');
const { stripFences } = require('./jsonutil');
const { contractCheck } = require('./contract');
const { resolveStack } = require('./stacks');
const project = require('./project');
const openpencil = require('./openpencil');

// ============ 前端批次(兩棧共用;方案 A 有 UI 預覽時改用) ============
const FRONTEND_BATCHES = [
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
];

// ============ Express(fullstack-js)後端 ============
const EXPRESS_CONV = `後端分層命名約定(嚴格遵守,以 dataModels 的 table 名原樣使用,如 users/tasks):
- models/<table>.model.js: Model 層,匯出物件(如 { findAll, findById, create, update, remove }),require('../db.js') 做 CRUD
- services/<table>.service.js: Service 層,匯出物件,require('../models/<table>.model.js'),封裝業務邏輯與參數驗證
- controllers/<table>.controller.js: Controller 層,匯出物件,require('../services/<table>.service.js'),處理 req/res
- routes/index.js: 用 express.Router(),依 apiContracts 以「完整路徑」(與 path 一致)定義 router.METHOD 並調 controller,匯出 router`;
const EXPRESS_BACKEND = [
  {
    name: '後端骨架', raw: false, refHtml: false,
    system: `你是後端工程師。${EXPRESS_CONV}
生成後端骨架,只輸出 JSON { "files": { "路徑": "內容" } }:
- server.js: Express 入口;app.use(express.json())、app.use(express.static('public'))、app.use(require('./routes')) 掛載路由;綁定 127.0.0.1,端口 process.env.PORT || 3000;啟動輸出 console.log('listening on http://127.0.0.1:'+port)
- db.js: better-sqlite3 連接與建表(依 dataModels,含 constraints 與 fk),匯出 db 物件
文件完整可運行,不要省略。`,
  },
  {
    name: 'Model+Service 層', raw: false, refHtml: false,
    system: `你是後端工程師。${EXPRESS_CONV}
生成 Model 與 Service 兩層,只輸出 JSON { "files": { "路徑": "內容" } }:
- models/<table>.model.js: 每張 dataModels 表一個檔,匯出 { findAll, findById, create, update, remove },用 require('../db.js') 做 CRUD
- services/<table>.service.js: 每表一個檔,匯出物件,require('../models/<table>.model.js'),封裝業務邏輯、參數驗證、權限判斷(依 apiContracts 的 auth)
文件完整可運行,不要省略。`,
  },
  {
    name: 'Controller+Route 層', raw: false, refHtml: false,
    system: `你是後端工程師。${EXPRESS_CONV}
生成 Controller 與路由,只輸出 JSON { "files": { "路徑": "內容" } }:
- controllers/<table>.controller.js: 每表一個檔,匯出物件,require('../services/<table>.service.js'),處理 req/res,回傳正確狀態碼(200/201/204/401/403/404)
- routes/index.js: 用 express.Router(),依 apiContracts 逐端點以「完整路徑」定義 router.METHOD(如 router.get('/api/v1/projects', projectsController.list)),調對應 controller,匯出 router
文件完整可運行,不要省略。`,
  },
];

// ============ FastAPI(python)後端 ============
const FASTAPI_CONV = `Python/FastAPI 分層命名約定(嚴格遵守,以 dataModels 的 table 名原樣使用,如 users/tasks):
- database.py: SQLAlchemy create_engine + SessionLocal + Base,並建表(依 dataModels);提供 get_db 依賴
- models/<table>.py: SQLAlchemy 模型類(如 class User(Base)),from database import Base
- services/<table>.py: 業務邏輯函數,from models.<table> import <模型類>,用 get_db 做 CRUD
- routers/<table>.py: APIRouter,@router.get("/api/v1/...") 用「完整路徑」,from services.<table> import 函數
- main.py: 依序 include_router(各 router),最後 app.mount("/", StaticFiles(directory="public", html=True)) 服務前端`;
const FASTAPI_BACKEND = [
  {
    name: '後端骨架', raw: false, refHtml: false,
    system: `你是後端工程師。${FASTAPI_CONV}
生成 FastAPI 骨架,只輸出 JSON { "files": { "路徑": "內容" } }:
- main.py: FastAPI 入口;app=FastAPI();include_router(各 routers);最後 app.mount("/", StaticFiles(directory="public", html=True), name="static") 服務前端
- database.py: SQLAlchemy create_engine(sqlite)+ SessionLocal + Base,依 dataModels 建表,提供 get_db 依賴
文件完整可運行,不要省略。`,
  },
  {
    name: 'Model+Service 層', raw: false, refHtml: false,
    system: `你是後端工程師。${FASTAPI_CONV}
生成 Model 與 Service 兩層,只輸出 JSON { "files": { "路徑": "內容" } }:
- models/<table>.py: 每張 dataModels 表一個檔,SQLAlchemy 模型類(from database import Base)
- services/<table>.py: 每表一個檔,業務邏輯與參數驗證、權限判斷(依 apiContracts 的 auth),用 get_db 做 CRUD
文件完整可運行,不要省略。`,
  },
  {
    name: 'Router 層', raw: false, refHtml: false,
    system: `你是後端工程師。${FASTAPI_CONV}
生成 routers,只輸出 JSON { "files": { "路徑": "內容" } }:
- routers/<table>.py: 每表一個檔,APIRouter();依 apiContracts 用「完整路徑」定義 @router.get/post/put/patch/delete(如 @router.get("/api/v1/projects")),調 service,回正確狀態碼(200/201/204 用 status_code、404/401/403 用 HTTPException)
文件完整可運行,不要省略。`,
  },
];

// ============ 工程化(每棧不同) ============
const ENGINEERING = {
  'fullstack-js': {
    name: '工程化', raw: false, refHtml: false,
    system: `你是全棧工程師。生成工程化文件,只輸出 JSON { "files": { "路徑": "內容" } }:
- package.json: 依賴 express、better-sqlite3;"type":"commonjs";scripts 含 start="node server.js"、seed="node seed.js"、test="node --test"
- .env.example: PORT=3000、DATABASE_URL=sqlite://./data.db 等範例(不含真實密鑰)
- .gitignore: node_modules/、.env、*.db、*.db-journal、.DS_Store
- schema.sql: 依 dataModels 的完整建表 DDL(CREATE TABLE,含主鍵/外鍵/約束),供審查與重建參考
- seed.js: 依 dataModels 插入示範種子數據(每表 2-3 筆),先檢查是否已有資料避免重複
- README.md: 含專案簡介、目錄結構、啟動方式(npm install && npm start)、API 清單(依 apiContracts)、環境變數說明`,
  },
  'python': {
    name: '工程化', raw: false, refHtml: false,
    system: `你是全棧工程師。生成工程化文件,只輸出 JSON { "files": { "路徑": "內容" } }:
- requirements.txt: fastapi、uvicorn[standard]、sqlalchemy、pydantic、pytest、httpx
- .env.example: DATABASE_URL=sqlite:///./data.db(不含真實密鑰)
- .gitignore: __pycache__/、*.pyc、.venv/、.env、*.db、.DS_Store
- schema.sql: 依 dataModels 的完整建表 DDL(CREATE TABLE,含主鍵/外鍵/約束)
- seed.py: 依 dataModels 插入示範種子數據(每表 2-3 筆),先檢查是否已有資料避免重複
- README.md: 含專案簡介、目錄結構、啟動方式(pip install -r requirements.txt && uvicorn main:app --reload)、API 清單(依 apiContracts)、環境變數說明`,
  },
};

// 將 UI 預覽的 app.js(純 mock)改造成調用後端 API 的版本
const UI_API_SYSTEM = `你是前端工程師。依 spec.json 的 API 契約,把下面這份「UI 預覽」的 app.js 改成調用後端 API 的版本:
- 保留原有 DOM 結構、class、交互與渲染方式(不要改 HTML/CSS)
- 把 mock 數據 / 假資料改成 fetch 調用後端 API(依 apiContracts 的 method/path/狀態碼)
- 綁定現有 HTML 元素的 id/class,補上表單提交、列表渲染、狀態更新等真實行為
- 只輸出 JS 代碼,不要 markdown 包裝`;

async function generateCode(dir, settings, inject, context) {
  inject = inject || {};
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
  const tweakNote = tweakNoteText(tweaks);
  const changeNote = changes.length
    ? `\n\n修改要求(務必套用):\n${changes.map(c=>'- ' + c).join('\n')}`
    : '';
  // 修復上下文:優先取顯式 inject(解耦),否則回退讀已落盤的 JSON 記錄
  const fixOut = (inject.testOutput !== undefined) ? { output: inject.testOutput } : project.readJson(dir, 'test-fix');
  const fixNote = fixOut && fixOut.output
    ? `\n\n上次測試失敗輸出(請修復後重新生成,確保測試通過):\n${String(fixOut.output).slice(0, 3000)}`
    : '';
  const rvFindings = (inject.reviewFindings !== undefined) ? { findings: inject.reviewFindings } : project.readJson(dir, 'review-fix');
  const rvNote = rvFindings && Array.isArray(rvFindings.findings) && rvFindings.findings.length
    ? `\n\n審查待修問題(請一併修復):\n${rvFindings.findings.map(f=>`- [${f.severity}] ${f.file}${f.line?':'+f.line:''} ${f.desc}`).join('\n')}`
    : '';
  const ts = spec.techStack || {};
  const stack = resolveStack(ts.selected);
  const stackNote = `\n\n技術棧(必須嚴格依此生成,不得替換):\n- 方案: ${ts.selected || 'fullstack-js'}\n- 前端: Vanilla JS\n- 後端: ${stack.label}\n- 資料庫: SQLite\n${ts.extraRequirement ? '- 額外要求(務必滿足): ' + ts.extraRequirement : ''}`;
  const designContext = await openpencil.prepareCodegenContext(dir, context).catch((error) => {
    emitProgress(`OpenPencil 设计同步失败：${error.message}`);
    throw error;
  });
  const designNote = openpencil.codegenPrompt(designContext);
  const baseUser = `spec.json:\n${JSON.stringify(spec, null, 2)}${stackNote}${designNote}${tweakNote}${changeNote}${fixNote}${rvNote}`;
  // 依技術棧選批(後端 + 前端 + 工程化)
  const backend = (stack.lang === 'python') ? FASTAPI_BACKEND : EXPRESS_BACKEND;
  const engineering = ENGINEERING[stack.lang === 'python' ? 'python' : 'fullstack-js'];
  const batches = [...backend, ...FRONTEND_BATCHES, engineering];
  // 前端基準:若已有確認的 UI 預覽(.taskflow/ui-preview/*),採用之而非從 spec 重生成
  const uiDir = path.join(dir, '.taskflow', 'ui-preview');
  const hasUI = ['index.html', 'style.css', 'app.js'].every(f => fs.existsSync(path.join(uiDir, f)));
  const reusePreview = hasUI && (!designContext || designContext.layoutValid === false);
  for (rounds = 1; rounds <= MAX_ROUNDS; rounds++) {
    const user = rounds === 1
      ? baseUser
      : `${baseUser}\n\n上次生成缺失以下項目,請補齊:\n${contract.map(i=>'- ' + i).join('\n')}`;
    const files = {};
    // 前端:採用已確認的 UI 預覽(index.html/style.css 直接複製,app.js 由 LLM 接真實 API)
    if (reusePreview) {
      files['public/index.html'] = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
      files['public/style.css'] = fs.readFileSync(path.join(uiDir, 'style.css'), 'utf8');
      emitProgress('生成前端 JS(接 API)');
      const previewJs = fs.readFileSync(path.join(uiDir, 'app.js'), 'utf8');
      const apiJs = await callLLM({ system: UI_API_SYSTEM, user: `${user}\n\nUI 預覽 app.js:\n${previewJs.slice(0, 10000)}` }, settings, context);
      files['public/app.js'] = stripFences(apiJs);
    }
    let frontendHtml = '';
    for (const b of batches) {
      if (reusePreview && b.path && b.path.startsWith('public/')) continue;   // 没有 OpenPencil 设计时采用旧预览
      emitProgress('生成' + b.name);
      const user2 = (b.refHtml && frontendHtml) ? user + `\n\nHTML 結構(節選):\n${frontendHtml.slice(0, 5000)}` : user;
      const out = await callLLM({ system: b.system, user: user2 }, settings, context);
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
  const result = { written, contract, rounds, designHash: designContext && designContext.designHash };
  openpencil.writeCodegenLock(dir, designContext, result);
  return result;
}

module.exports = { generateCode };
