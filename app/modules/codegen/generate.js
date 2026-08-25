const fs = require('fs');
const path = require('path');
const { callLLMWithRecovery, extractJSON, emitProgress, emitEvent, savePrompt, tweakNoteText } = require('../ai/llm');
const { stripFences } = require('../../infrastructure/jsonutil');
const { contractCheck } = require('./contract');
const { staticCheck } = require('../testing/static-check');
const { runtimeGate } = require('../testing/runtime-gate');
const { resolveStack } = require('../planning/stacks');
const project = require('../workspace/project');
const openpencil = require('../design/openpencil');
const codeAgent = require('./code-agent-state');
const { applyOperations } = require('./code-operations');

// ============ 前端批次(兩棧共用;方案 A 有 UI 預覽時改用) ============
const FRONTEND_BATCHES = [
  {
    name: '前端 HTML', raw: true, refHtml: false, path: 'public/index.html',
    system: `你是前端工程師。依 spec.json 生成前端首頁 index.html:調用後端 API 實現主要功能,中文文案,引用 style.css 與 app.js,完整語義化 HTML。只輸出 HTML 代碼,不要 markdown 包裝與說明。`,
  },
  {
    name: '前端 CSS · 基础与 Token', group: '前端 CSS', raw: true, append: true, refHtml: true, path: 'public/style.css', maxTokens: 3500,
    system: `你是前端工程師。只生成 style.css 的第一段：reset、:root 视觉变量、字体、body、基础排版与无障碍焦点。必须呼应 HTML 和设计 Token，但不要生成页面组件、布局或响应式规则。只輸出 CSS 代碼。`,
  },
  {
    name: '前端 CSS · 布局', group: '前端 CSS', raw: true, append: true, refHtml: true, path: 'public/style.css', maxTokens: 3500,
    system: `你是前端工程師。只生成 style.css 的布局段：应用外壳、侧栏、顶栏、主内容区、网格与页面容器。不要重复 reset、视觉变量、组件细节或响应式规则。只輸出 CSS 代碼。`,
  },
  {
    name: '前端 CSS · 组件', group: '前端 CSS', raw: true, append: true, refHtml: true, path: 'public/style.css', maxTokens: 4500,
    system: `你是前端工程師。只生成 style.css 的组件段：按钮、表单、表格、卡片、状态、提示、弹层和 HTML 中实际出现的业务组件。不要重复基础或布局规则。只輸出 CSS 代碼。`,
  },
  {
    name: '前端 CSS · 状态与响应式', group: '前端 CSS', raw: true, append: true, refHtml: true, path: 'public/style.css', maxTokens: 3500,
    system: `你是前端工程師。只生成 style.css 的最后一段：hover/focus/disabled/loading/empty/error 状态、打印与响应式媒体查询。不要重复前面基础、布局和组件规则。只輸出 CSS 代碼。`,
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

function modelServiceBatches(spec, stack) {
  return (Array.isArray(spec.dataModels) ? spec.dataModels : []).map((model) => {
    const table = String(model.table || '').replace(/[^a-zA-Z0-9_]/g, '');
    if (!table) return null;
    const python = stack.lang === 'python';
    const files = python
      ? [`models/${table}.py`, `services/${table}.py`]
      : [`models/${table}.model.js`, `services/${table}.service.js`];
    return {
      name: `Model+Service 層 · ${table}`, group: 'Model+Service 層', raw: false, refHtml: false, maxTokens: 7000,
      system: `你是後端工程師。${python ? FASTAPI_CONV : EXPRESS_CONV}
只為數據表 ${table} 生成 ${files.join(' 與 ')}。必須完整實現 CRUD、參數驗證、外鍵與該資源相關權限；不要生成其他表或入口文件。只輸出 JSON { "files": { "路徑": "完整內容" } }。`,
    };
  }).filter(Boolean);
}

// ============ 工程化(每棧不同) ============
function engineeringBatches(kind) {
  const node = kind === 'fullstack-js';
  const definitions = node ? [
    ['package.json', `依賴 express、better-sqlite3;"type":"commonjs";scripts 含 start="node server.js"、seed="node seed.js"、test="node --test"`],
    ['.env.example', 'PORT=3000、DATABASE_URL=sqlite://./data.db 等範例，不含真實密鑰'],
    ['.gitignore', '包含 node_modules/、.env、*.db、*.db-journal、.DS_Store'],
    ['schema.sql', '依 dataModels 生成完整 CREATE TABLE，包含主鍵、外鍵和約束'],
    ['seed.js', '依 dataModels 插入每表 2-3 筆示範數據，先檢查已有資料避免重複'],
    ['README.md', '包含專案簡介、目錄、npm install && npm start、API 清單與環境變數'],
  ] : [
    ['requirements.txt', '包含 fastapi、uvicorn[standard]、sqlalchemy、pydantic、pytest、httpx'],
    ['.env.example', 'DATABASE_URL=sqlite:///./data.db，不含真實密鑰'],
    ['.gitignore', '包含 __pycache__/、*.pyc、.venv/、.env、*.db、.DS_Store'],
    ['schema.sql', '依 dataModels 生成完整 CREATE TABLE，包含主鍵、外鍵和約束'],
    ['seed.py', '依 dataModels 插入每表 2-3 筆示範數據，先檢查已有資料避免重複'],
    ['README.md', '包含專案簡介、目錄、pip/uvicorn 啟動方式、API 清單與環境變數'],
  ];
  return definitions.map(([file, requirement]) => ({
    name: `工程化 · ${file}`, group: '工程化', raw: true, refHtml: false, path: file, maxTokens: file === 'README.md' ? 5000 : 3500,
    system: `你是全棧工程師。只生成 ${file} 的完整原始内容，要求：${requirement}。不要 JSON、不要 Markdown 代码围栏、不要解释、不得返回其他文件。`,
  }));
}

// 將 UI 預覽的 app.js(純 mock)改造成調用後端 API 的版本
const UI_API_SYSTEM = `你是前端工程師。依 spec.json 的 API 契約,把下面這份「UI 預覽」的 app.js 改成調用後端 API 的版本:
- 保留原有 DOM 結構、class、交互與渲染方式(不要改 HTML/CSS)
- 把 mock 數據 / 假資料改成 fetch 調用後端 API(依 apiContracts 的 method/path/狀態碼)
- 綁定現有 HTML 元素的 id/class,補上表單提交、列表渲染、狀態更新等真實行為
- 只輸出 JS 代碼,不要 markdown 包裝`;
const CODE_JSON_REPAIR_SYSTEM = `你是代码生成 JSON 修复器。把输入修复为严格 JSON { "files": { "相对路径": "完整文件内容" } }。保留所有完整文件，删除解释文字和不完整文件；只输出 JSON。`;

function batchesForIssues(issues, stack) {
  const names = new Set();
  for (const issue of issues || []) {
    const text = String(issue);
    if (/數據表|models\/|services\/|db\.js|database\.py/.test(text)) {
      names.add('後端骨架');
      names.add('Model+Service 層');
      names.add('工程化');
    }
    if (/API |routes\/|routers\/|controllers\//.test(text)) {
      names.add(stack.lang === 'python' ? 'Router 層' : 'Controller+Route 層');
      names.add('Model+Service 層');
    }
    if (text.includes(stack.entry)) names.add('後端骨架');
    if (/package\.json|requirements\.txt|\.gitignore|README\.md|schema\.sql|seed\./.test(text)) names.add('工程化');
    if (/public\/index\.html/.test(text)) names.add('前端 HTML');
    if (/public\/style\.css/.test(text)) names.add('前端 CSS');
    if (/public\/app\.js/.test(text)) names.add('前端 JS');
  }
  return names;
}

function selectedForRepair(batch, selected) {
  return selected.has(batch.name) || (batch.group && selected.has(batch.group));
}

function taskId(index, batch) {
  return `code-${String(index + 1).padStart(2, '0')}-${batch.name.replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}`;
}

function inspectExistingFiles(dir, batch, knownFiles = []) {
  const candidates = [...new Set([...(batch.path ? [batch.path] : []), ...knownFiles])];
  const excerpts = [];
  for (const relative of candidates.slice(0, 4)) {
    try {
      const content = fs.readFileSync(project.resolveIn(dir, relative), 'utf8');
      excerpts.push(`--- ${relative}（现有内容节选）---\n${content.slice(0, 5000)}`);
    } catch {}
  }
  return excerpts.length ? `\n\n现有工作区内容（在此基础上修复，避免无关重写）：\n${excerpts.join('\n\n')}` : '';
}

function failedAppendGroups(roundErrors, batches) {
  return new Set(roundErrors
    .map((error) => batches.find((batch) => batch.name === error.batch))
    .filter((batch) => batch?.append && batch.group)
    .map((batch) => batch.group));
}

async function generateCode(dir, settings, inject, context) {
  inject = inject || {};
  const spec = project.readSpec(dir);
  if (!spec) throw new Error('缺少 .taskflow/spec.json — 請先完成規格確認');
  let contract = [];
  let written = [];
  const writtenSet = new Set();
  let rounds = 0;
  const batchErrors = [];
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
  const validate = () => {
    const issues = contractCheck(dir, spec);
    const syntax = staticCheck(dir, stack);
    for (const error of syntax.errors) issues.push(`語法錯誤 ${error.file}: ${error.message}`);
    return { issues, syntax };
  };
  const stackNote = `\n\n技術棧(必須嚴格依此生成,不得替換):\n- 方案: ${ts.selected || 'fullstack-js'}\n- 前端: Vanilla JS\n- 後端: ${stack.label}\n- 資料庫: SQLite\n${ts.extraRequirement ? '- 額外要求(務必滿足): ' + ts.extraRequirement : ''}`;
  const designContext = await openpencil.prepareCodegenContext(dir, context).catch((error) => {
    emitProgress(`OpenPencil 设计同步失败：${error.message}`);
    throw error;
  });
  const designNote = openpencil.codegenPrompt(designContext);
  const compactDesignNote = designNote.length > 12000
    ? `${designNote.slice(0, 12000)}\n[OpenPencil 上下文已截取，完整设计以 designHash 为准]`
    : designNote;
  const coreUser = `spec.json:\n${JSON.stringify(spec, null, 2)}${stackNote}${tweakNote}${changeNote}${fixNote}${rvNote}`;
  const frontendBaseUser = `${coreUser}${compactDesignNote}`;
  // 依技術棧選批(後端 + 前端 + 工程化)
  const backendBase = (stack.lang === 'python') ? FASTAPI_BACKEND : EXPRESS_BACKEND;
  const backend = backendBase.flatMap((batch) => batch.name === 'Model+Service 層' ? modelServiceBatches(spec, stack) : [batch]);
  const engineering = engineeringBatches(stack.lang === 'python' ? 'python' : 'fullstack-js');
  const batches = [...backend, ...FRONTEND_BATCHES, ...engineering];
  const plannedTasks = batches.map((batch, index) => ({ id: taskId(index, batch), title: batch.name, files: batch.path ? [batch.path] : [] }));
  const agentRun = codeAgent.createRun(dir, { spec, designHash: designContext && designContext.designHash, stack: ts.selected || 'fullstack-js', planVersion: 2, tasks: plannedTasks });
  emitEvent({ type: 'code_agent_plan', runId: agentRun.state.runId, resumed: agentRun.resumed, total: plannedTasks.length });
  const taskByName = new Map(batches.map((batch, index) => [batch.name, plannedTasks[index]]));
  const batchByTaskId = new Map(batches.map((batch, index) => [plannedTasks[index].id, batch]));
  // 前端基準:若已有確認的 UI 預覽(.taskflow/ui-preview/*),採用之而非從 spec 重生成
  const uiDir = path.join(dir, '.taskflow', 'ui-preview');
  const hasUI = ['index.html', 'style.css', 'app.js'].every(f => fs.existsSync(path.join(uiDir, f)));
  const reusePreview = hasUI && (!designContext || designContext.layoutValid === false);
  let retryBatchNames = new Set();
  for (rounds = 1; rounds <= MAX_ROUNDS; rounds++) {
    emitEvent({ type: 'code_agent_round', runId: agentRun.state.runId, round: rounds, maxRounds: MAX_ROUNDS, issueCount: contract.length });
    const repairNote = rounds === 1 ? '' : `\n\n上次生成缺失以下項目,請補齊:\n${contract.map(i=>'- ' + i).join('\n')}`;
    const files = {};
    const producedByTask = new Map();
    const roundErrors = [];
    // 前端:採用已確認的 UI 預覽(index.html/style.css 直接複製,app.js 由 LLM 接真實 API)
    if (reusePreview) {
      files['public/index.html'] = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
      files['public/style.css'] = fs.readFileSync(path.join(uiDir, 'style.css'), 'utf8');
      emitProgress('生成前端 JS(接 API)');
      const previewJs = fs.readFileSync(path.join(uiDir, 'app.js'), 'utf8');
      const apiUser = `${frontendBaseUser}${repairNote}\n\nUI 預覽 app.js:\n${previewJs.slice(0, 10000)}`;
      savePrompt(context, `code-round-${rounds}-frontend-api`, UI_API_SYSTEM, apiUser);
      const apiJs = await callLLMWithRecovery({ system: UI_API_SYSTEM, user: apiUser }, settings, { ...context, operation: 'AI Coding · 前端 API 接入', codeGeneration: true, responseFormat: 'text', maxTokens: 10000, timeoutMs: 180000 });
      files['public/app.js'] = stripFences(apiJs);
    }
    let frontendHtml = '';
    try { frontendHtml = fs.readFileSync(path.join(dir, 'public', 'index.html'), 'utf8'); } catch {}
    const issueBatches = rounds === 1 ? null : batchesForIssues(contract, stack);
    for (const b of batches) {
      const task = taskByName.get(b.name);
      const savedTask = (codeAgent.readState(dir)?.tasks || []).find((item) => item.id === task.id);
      if (reusePreview && b.path && b.path.startsWith('public/')) continue;   // 没有 OpenPencil 设计时采用旧预览
      if (rounds === 1 && agentRun.resumed && savedTask?.status === 'completed' && savedTask.files.length && savedTask.files.every((relative) => fs.existsSync(project.resolveIn(dir, relative)))) {
        emitProgress(`跳过已完成任务 ${b.name}`);
        emitEvent({ type: 'code_agent_task', status: 'skipped', taskId: task.id, title: b.name, files: savedTask.files, round: rounds, attempt: savedTask.attempts });
        continue;
      }
      if (rounds > 1 && !retryBatchNames.has(b.name) && issueBatches.size > 0 && !selectedForRepair(b, issueBatches)) continue;
      emitProgress('生成' + b.name);
      codeAgent.updateTask(dir, task.id, { status: 'running', attempts: (savedTask?.attempts || 0) + 1, error: null });
      emitEvent({ type: 'code_agent_task', status: 'running', taskId: task.id, title: b.name, files: savedTask?.files || task.files, round: rounds, attempt: (savedTask?.attempts || 0) + 1 });
      const isFrontend = b.name.startsWith('前端');
      const batchBase = isFrontend ? frontendBaseUser : coreUser;
      const user = batchBase + repairNote;
      const inspected = rounds > 1 ? inspectExistingFiles(dir, b, savedTask?.files || []) : '';
      const user2 = ((b.refHtml && frontendHtml) ? user + `\n\nHTML 結構(節選):\n${frontendHtml.slice(0, 5000)}` : user) + inspected;
      savePrompt(context, `code-round-${rounds}-${b.name}`, b.system, user2);
      const budget = Number(b.maxTokens) || (b.raw ? 10000 : 16384);
      let out;
      try {
        out = await callLLMWithRecovery({ system: b.system, user: user2 }, settings, { ...context, operation: `AI Coding · ${b.name}`, codeGeneration: true, responseFormat: b.raw ? 'text' : 'json', maxTokens: budget, timeoutMs: 180000 });
      } catch (error) {
        roundErrors.push({ batch: b.name, code: error.code || 'LLM_FAILED', message: error.message });
        codeAgent.updateTask(dir, task.id, { status: 'failed', error: error.message });
        codeAgent.appendOperation(dir, { taskId: task.id, type: 'generation_failed', error: error.message, round: rounds });
        emitEvent({ type: 'code_agent_task', status: 'failed', taskId: task.id, title: b.name, round: rounds, attempt: (savedTask?.attempts || 0) + 1, code: error.code || 'LLM_FAILED', message: error.message });
        emitProgress(`${b.name}失敗：${error.message}`);
        continue;
      }
      if (b.raw) {
        const content = stripFences(out).trim();
        if (!content) {
          roundErrors.push({ batch: b.name, code: 'EMPTY_OUTPUT', message: '模型返回空內容' });
          codeAgent.updateTask(dir, task.id, { status: 'failed', error: '模型返回空內容' });
          emitEvent({ type: 'code_agent_task', status: 'failed', taskId: task.id, title: b.name, round: rounds, code: 'EMPTY_OUTPUT', message: '模型返回空內容' });
          emitProgress(`${b.name}失敗：模型返回空內容`);
          continue;
        }
        files[b.path] = b.append && files[b.path] ? `${files[b.path]}\n\n${content}` : content;
        producedByTask.set(task.id, [b.path]);
        if (b.path === 'public/index.html') frontendHtml = files[b.path];
      } else {
        let parsed;
        try {
          parsed = extractJSON(out);
        } catch (error) {
          emitEvent({ type: 'llm_recovery', operation: `AI Coding · ${b.name}`, code: 'INVALID_JSON', attempt: 2, maxAttempts: 2, inputChars: out.length });
          try {
            const repaired = await callLLMWithRecovery({ system: CODE_JSON_REPAIR_SYSTEM, user: out.slice(0, 30000) }, settings, { ...context, operation: `AI Coding · ${b.name} · JSON 修复`, codeGeneration: true, responseFormat: 'json', maxTokens: Math.min(budget, 8000), timeoutMs: 120000 });
            parsed = extractJSON(repaired);
          } catch (repairError) {
            roundErrors.push({ batch: b.name, code: 'INVALID_JSON', message: repairError.message });
            codeAgent.updateTask(dir, task.id, { status: 'failed', error: repairError.message });
            emitEvent({ type: 'code_agent_task', status: 'failed', taskId: task.id, title: b.name, round: rounds, code: 'INVALID_JSON', message: repairError.message });
            emitProgress(`${b.name}失敗：${repairError.message}`);
            continue;
          }
        }
        const generated = parsed && typeof parsed === 'object' ? (parsed.files || parsed) : null;
        const validFiles = generated && typeof generated === 'object'
          ? Object.entries(generated).filter(([, content]) => typeof content === 'string' && content.trim())
          : [];
        if (!validFiles.length) {
          roundErrors.push({ batch: b.name, code: 'EMPTY_FILES', message: '回應未包含有效 files' });
          codeAgent.updateTask(dir, task.id, { status: 'failed', error: '回應未包含有效 files' });
          emitEvent({ type: 'code_agent_task', status: 'failed', taskId: task.id, title: b.name, round: rounds, code: 'EMPTY_FILES', message: '回應未包含有效 files' });
          emitProgress(`${b.name}失敗：回應未包含有效 files`);
          continue;
        }
        Object.assign(files, Object.fromEntries(validFiles));
        producedByTask.set(task.id, validFiles.map(([relative]) => relative));
      }
    }
    batchErrors.push(...roundErrors.map((error) => ({ ...error, round: rounds })));
    retryBatchNames = new Set();
    for (const error of roundErrors) {
      retryBatchNames.add(error.batch);
      const failedBatch = batches.find((batch) => batch.name === error.batch);
      // 组合文件（例如分段 CSS）必须整组重建，避免只写失败片段后覆盖完整文件。
      if (failedBatch && failedBatch.append && failedBatch.group) {
        for (const sibling of batches.filter((batch) => batch.group === failedBatch.group)) retryBatchNames.add(sibling.name);
      }
    }
    const incompleteAppendGroups = failedAppendGroups(roundErrors, batches);
    for (const group of incompleteAppendGroups) {
      // 组合产物必须全有或全无；保留磁盘上的上一份完整文件，下一轮整组重建。
      for (const batch of batches.filter((item) => item.group === group && item.append)) {
        if (batch.path) delete files[batch.path];
        const groupedTask = taskByName.get(batch.name);
        producedByTask.delete(groupedTask.id);
        const current = (codeAgent.readState(dir)?.tasks || []).find((item) => item.id === groupedTask.id);
        codeAgent.updateTask(dir, groupedTask.id, { status: 'pending', error: current?.error || `组合任务 ${group} 未完整生成` });
      }
    }
    if (!Object.keys(files).length) {
      contract = validate().issues;
      emitProgress(`第 ${rounds} 輪沒有可寫入文件，準備重試`);
      continue;
    }

    try {
      const operations = Object.entries(files).map(([relative, content]) => ({
        op: fs.existsSync(project.resolveIn(dir, relative)) ? 'replace_file' : 'create_file',
        path: relative,
        content,
      }));
      const appliedFiles = [];
      for (let offset = 0; offset < operations.length; offset += 20) {
        const chunk = operations.slice(offset, offset + 20);
        const applied = applyOperations(dir, { summary: `AI Coding 第 ${rounds} 轮文件提交`, operations: chunk });
        appliedFiles.push(...applied.written);
        for (const relative of applied.written) writtenSet.add(relative);
        codeAgent.appendOperation(dir, { type: 'operation_batch_applied', round: rounds, operationCount: applied.operationCount, files: applied.written });
        emitEvent({ type: 'code_agent_write', runId: agentRun.state.runId, round: rounds, operationCount: applied.operationCount, files: applied.written });
      }
      for (const [id, taskFiles] of producedByTask) {
        const generatedBatch = batchByTaskId.get(id);
        if (generatedBatch?.append && incompleteAppendGroups.has(generatedBatch.group)) continue;
        codeAgent.updateTask(dir, id, { status: 'completed', files: taskFiles, error: null });
        codeAgent.appendOperation(dir, { taskId: id, type: 'files_written', files: taskFiles, round: rounds });
        emitEvent({ type: 'code_agent_task', status: 'completed', taskId: id, title: batchByTaskId.get(id)?.name || id, files: taskFiles, round: rounds });
      }
      const checkpoint = codeAgent.writeCheckpoint(dir, undefined, `round-${rounds}`);
      emitEvent({ type: 'code_agent_checkpoint', runId: agentRun.state.runId, round: rounds, path: checkpoint ? path.relative(dir, checkpoint) : null });
    } catch (error) {
      roundErrors.push({ batch: '文件寫入', code: 'ATOMIC_WRITE_FAILED', message: error.message });
      batchErrors.push({ batch: '文件寫入', code: 'ATOMIC_WRITE_FAILED', message: error.message, round: rounds });
      emitProgress(`原子寫入失敗：${error.message}`);
      contract = validate().issues;
      continue;
    }
    contract = validate().issues;
    emitEvent({ type: 'code_agent_diagnosis', runId: agentRun.state.runId, round: rounds, issueCount: contract.length, issues: contract.slice(0, 8) });
    if (!contract.length && !roundErrors.length) break;
  }
  const validation = validate();
  contract = validation.issues;
  written = [...writtenSet];
  let runtime = { ok: false, steps: [], issues: ['契約或語法未通過，跳過可運行性探測'], logs: '' };
  if (!contract.length) {
    runtime = await runtimeGate(dir, stack, { ...context, spec, onProgress: emitProgress, onEvent: emitEvent });
    for (const issue of runtime.issues) contract.push(`可運行性門禁: ${issue}`);
  }
  const success = contract.length === 0 && runtime.ok;
  const result = { success, written, contract, rounds: Math.min(rounds, MAX_ROUNDS), batchErrors, validation: { contractPassed: validation.issues.length === 0, syntax: validation.syntax, runtime }, designHash: designContext && designContext.designHash };
  project.saveJson(dir, 'code-validation', { at: new Date().toISOString(), success, written, contract, batchErrors, validation: result.validation });
  emitEvent({ type: 'quality_gate_summary', success, contractCount: contract.length, steps: runtime.steps });
  codeAgent.updateState(dir, { status: success ? 'completed' : 'failed', currentTaskId: null, lastError: success ? null : contract.join('\n').slice(0, 4000) });
  const finalCheckpoint = codeAgent.writeCheckpoint(dir, undefined, success ? 'completed' : 'failed');
  emitEvent({ type: 'code_agent_complete', runId: agentRun.state.runId, success, rounds: Math.min(rounds, MAX_ROUNDS), written: written.length, issueCount: contract.length, path: finalCheckpoint ? path.relative(dir, finalCheckpoint) : null });
  openpencil.writeCodegenLock(dir, designContext, result);
  return result;
}

module.exports = { generateCode, batchesForIssues, engineeringBatches, modelServiceBatches, selectedForRepair, inspectExistingFiles, failedAppendGroups, taskId, FRONTEND_BATCHES };
