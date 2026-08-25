// 真機冒煙驗證:無需 API key,確定性可跑。
// 用法: cd app && npm run smoke
// 覆蓋:① Electron 服務層(加密/專案/複雜度) ② 渲染層載入(捕 console error) ③ 新 IPC 橋接端到端
const { app, BrowserWindow, safeStorage, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// 受限環境(CI/沙箱)下停用 GPU 與 Chromium sandbox,避免渲染層崩潰
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();

// 阻止「最後一窗關閉即退出」,由腳本結尾顯式 app.exit 控管
app.on('window-all-closed', () => {});

// 隔離 userData,避免污染用戶真實設定
const userDataTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-smoke-ud-'));
app.setPath('userData', userDataTmp);

const results = [];
function check(name, ok, extra) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
}

/* ---------- ① Electron 服務層 ---------- */
function testSettings() {
  const settings = require('./infrastructure/settings');
  const canEnc = safeStorage.isEncryptionAvailable();
  settings.writeSettings({ provider: 'deepseek', apiKey: 'sk-smoke-12345' });
  const s = settings.readSettings();
  check('settings apiKey 讀寫往返', s.apiKey === 'sk-smoke-12345');
  if (canEnc) {
    const raw = fs.readFileSync(path.join(userDataTmp, 'settings.json'), 'utf8');
    check('apiKey 未明文落盤(safeStorage)', !raw.includes('sk-smoke-12345'));
  } else {
    check('safeStorage 不可用(降級明文)', true, '環境無 keyring');
  }
}

function testProject() {
  const project = require('./modules/workspace/project');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-smoke-proj-'));
  project.openProject(dir);
  check('openProject 初始化 .taskflow', fs.existsSync(path.join(dir, '.taskflow', 'state.json')));
  const spec = { features: [{ id: 'F-01', name: '備忘錄' }], dataModels: [{ table: 'notes', fields: [{ name: 'id', fk: '' }] }], apiContracts: [{ method: 'GET', path: '/api/notes', auth: 'none' }], techStack: { selected: 'fullstack-js', extraRequirement: '' }, deployment: { target: 'local' } };
  project.writeSpec(dir, spec);
  const back = project.readSpec(dir);
  check('writeSpec/readSpec 往返', back && back.dataModels[0].table === 'notes');
  let threw = false;
  try { project.readFile(dir, '../etc/passwd'); } catch { threw = true; }
  check('readFile 路徑穿越被拒', threw);
}

function testComplexity() {
  const { assessComplexity } = require('./modules/planning/complexity');
  const memo = { features: [{ id: 'F-01' }], dataModels: [{ table: 'notes', fields: [{ name: 'id', fk: '' }] }], apiContracts: [{ method: 'GET', path: '/api/notes', auth: 'none' }], techStack: { selected: 'fullstack-js', extraRequirement: '' }, deployment: { target: 'local' } };
  check('複雜度 單表備忘錄→S', assessComplexity(memo).tier === 'S');
  const auth = JSON.parse(JSON.stringify(memo));
  auth.apiContracts.push({ method: 'GET', path: '/api/x', auth: 'member+' });
  check('複雜度 含認證→非S(硬規則)', assessComplexity(auth).tier !== 'S');
}

function testPiRuntime() {
  try {
    const { spawnSync } = require('child_process');
    const { resolvePiRuntime } = require('./modules/ai/pi-runtime');
    const runtime = resolvePiRuntime({ resourcesPath: process.resourcesPath });
    const result = spawnSync(runtime.bin, [...runtime.prefixArgs, '--version'], { encoding: 'utf8', timeout: 10000 });
    check('pi 內置運行時可啟動', result.status === 0 && /0\.84\.2/.test(result.stdout), `${runtime.source} · ${String(result.stdout || '').trim()}`);
  } catch (e) { check('pi 內置運行時可啟動', false, e.message); }
}

async function testHttpContract() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-http-contract-'));
  fs.writeFileSync(path.join(dir, 'server.js'), `const http=require('http');const json=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))};http.createServer((req,res)=>{if(req.url==='/api/auth/register')return json(res,201,{id:'user-1'});if(req.url==='/api/auth/login')return json(res,200,{token:'smoke-token'});const ok=req.headers.authorization==='Bearer smoke-token';if(req.url==='/api/projects'&&req.method==='POST')return ok?json(res,201,{id:'project-42'}):json(res,401,{error:'unauthorized'});if(req.url==='/api/projects/project-42')return ok?json(res,200,{id:'project-42'}):json(res,401,{error:'unauthorized'});res.writeHead(200);res.end('ok')}).listen(process.env.PORT,'127.0.0.1');`);
  const spec = { apiContracts: [
    { method: 'GET', path: '/api/projects/:projectId', auth: 'member', response: { 200: { id: 'string' }, 401: { error: 'string' } } },
    { method: 'POST', path: '/api/auth/login', auth: 'none', request: { email: 'string', password: 'string' }, response: { 200: { token: 'string' } } },
    { method: 'POST', path: '/api/auth/register', auth: 'none', request: { email: 'string', password: 'string' }, response: { 201: { id: 'string' } } },
    { method: 'POST', path: '/api/projects', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' }, 401: { error: 'string' } } },
  ] };
  try {
    const { runHttpContract } = require('./modules/testing/http-contract');
    const { contractJUnit, contractSarif } = require('./modules/testing/report-format');
    const report = await runHttpContract(dir, spec, { lang: 'node' });
    check('真 HTTP 認證與依賴契約探測', report.pass === 6 && report.fail === 0 && report.auth.tokenCaptured && report.resources.projectId === 'project-42', `${report.pass}/${report.pass + report.fail}`);
    const junit = contractJUnit(report);
    const sarif = contractSarif(report);
    check('HTTP 契約標準報告可生成', junit.includes('<testsuite') && sarif.version === '2.1.0' && sarif.runs.length === 1);
  } catch (e) { check('真 HTTP 認證與依賴契約探測', false, e.message); }
}

async function testTenantIsolation() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-tenant-contract-'));
  fs.writeFileSync(path.join(dir, 'server.js'), `const http=require('http');const json=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))};http.createServer((req,res)=>{const auth=req.headers.authorization;if(!auth)return json(res,401,{error:'unauthorized'});if(req.url==='/api/projects'&&req.method==='POST')return json(res,201,{id:'tenant-a-project'});if(req.url==='/api/projects'&&req.method==='GET')return json(res,200,{items:auth==='Bearer tenant-a-token'?[{id:'tenant-a-project'}]:[]});if(req.url==='/api/projects/tenant-a-project'&&auth==='Bearer tenant-b-token')return json(res,404,{error:'not found'});if(req.url==='/api/projects/tenant-a-project')return json(res,200,{id:'tenant-a-project'});return json(res,404,{error:'not found'})}).listen(process.env.PORT,'127.0.0.1');`);
  const spec = { features: [{ name: 'multi-tenant projects' }], apiContracts: [
    { method: 'POST', path: '/api/projects', auth: 'member', request: { name: 'string' }, response: { 201: { id: 'string' }, 401: { error: 'string' } } },
    { method: 'GET', path: '/api/projects', auth: 'member', response: { 200: { items: 'array' }, 401: { error: 'string' } } },
    { method: 'GET', path: '/api/projects/:projectId', auth: 'member', response: { 200: { id: 'string' }, 401: { error: 'string' }, 404: { error: 'string' } } },
    { method: 'PATCH', path: '/api/projects/:projectId', auth: 'member', request: { name: 'string' }, response: { 200: { id: 'string' }, 401: { error: 'string' }, 404: { error: 'string' } } },
  ] };
  try {
    const { runHttpContract } = require('./modules/testing/http-contract');
    const report = await runHttpContract(dir, spec, { lang: 'node' }, { actors: [
      { role: 'member', tenantId: 'tenant-a', token: 'tenant-a-token', register: false },
      { role: 'member', tenantId: 'tenant-b', token: 'tenant-b-token', register: false },
    ] });
    const read = report.results.find((result) => result.scenario === 'cross_tenant_read');
    const list = report.results.find((result) => result.scenario.startsWith('cross_tenant_list'));
    const write = report.results.find((result) => result.scenario === 'cross_tenant_write');
    check('真 HTTP 跨租戶讀/列表/寫入隔離', report.fail === 0 && read?.status === 404 && list?.ok && write?.status === 404, `${read?.status}/${list?.status}/${write?.status}`);
  } catch (e) { check('真 HTTP 跨租戶隔離', false, e.message); }
}

/* ---------- ② 渲染層載入(mock 模式,無 preload) ---------- */
function loadRenderer(win, opts) {
  return new Promise((resolve, reject) => {
    const errors = [];
    win.webContents.on('console-message', (event, level, message) => {
      const lvl = typeof level === 'number' ? level : (event && event.level);
      const msg = (typeof message === 'string' && message) ? message : (event && event.message) || '';
      const lvlNum = typeof lvl === 'number' ? lvl : (lvl === 'error' ? 3 : lvl === 'warning' ? 2 : 0);
      if (lvlNum >= 3 && msg) errors.push(String(msg));
    });
    const t = setTimeout(() => reject(new Error('渲染層載入逾時')), 15000);
    win.webContents.once('did-finish-load', () => { clearTimeout(t); resolve(errors); });
    win.webContents.once('did-fail-load', (_e, _c, desc) => { clearTimeout(t); reject(new Error(desc)); });
    win.loadFile(path.join(__dirname, 'build', 'index.html'));
  });
}

/* ---------- React 建置載入 ---------- */
async function testReactBuild() {
  const entry = path.join(__dirname, 'build', 'index.html');
  if (!fs.existsSync(entry)) { check('React 建置載入', false, '缺少 build/index.html，請先執行 npm run build:web'); return; }
  // React UI 行為測試刻意不載 preload，確保走瀏覽器 mock 分支；真 IPC 另由 testIpcBridge 驗證。
  const win = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences: { contextIsolation: true, nodeIntegration: false, webviewTag: true } });
  const errors = [];
  win.webContents.on('console-message', (event, level, message) => {
    const lvl = typeof level === 'number' ? level : (event && event.level);
    const msg = (typeof message === 'string' && message) ? message : (event && event.message) || '';
    const lvlNum = typeof lvl === 'number' ? lvl : (lvl === 'error' ? 3 : lvl === 'warning' ? 2 : 0);
    if (lvlNum >= 3 && msg) errors.push(String(msg));
  });
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('React 載入逾時')), 15000);
      win.webContents.once('did-finish-load', () => { clearTimeout(t); resolve(); });
      win.webContents.once('did-fail-load', (_e, _c, d) => { clearTimeout(t); reject(new Error(d)); });
      win.loadFile(entry);
    });
    check('React 建置載入 did-finish-load', true);
    await new Promise((r) => setTimeout(r, 800));   // 等 React mount
    const probe = await win.webContents.executeJavaScript(`(() => ({
      rootChildren: document.getElementById('root') ? document.getElementById('root').children.length : 0,
      hasStart: !!document.querySelector('.start-card'),
    }))()`);
    check('React 掛載(root 有內容)', probe.rootChildren > 0);
    check('React StartScreen 渲染', probe.hasStart);
    check('React 無 console error', errors.length === 0, errors.slice(0, 3).join(' | '));
    // 開專案 → pipeline 與產物面板應渲染
    await win.webContents.executeJavaScript(`window.__pipeline.getState().openProject('/tmp/tf-react-demo'); true;`);
    await new Promise((r) => setTimeout(r, 300));
    const probe2 = await win.webContents.executeJavaScript(`(() => ({
      stages: document.querySelectorAll('.stage').length,
      hasPipeline: !!document.querySelector('.pipeline'),
      artifactHead: (document.querySelector('.artifact .head')||{}).textContent || '',
    }))()`);
    check('React pipeline 渲染 6 階段', probe2.stages === 6);
    check('React 產物面板渲染', probe2.artifactHead.includes('需求'), probe2.artifactHead);
    // 演示模式直接触发本地转换；真实桌面模式必须先通过需求资产门禁。
    await win.webContents.executeJavaScript(`window.__pipeline.getState().mockTransition(2); true;`);
    await new Promise((r) => setTimeout(r, 400));
    await win.webContents.executeJavaScript(`window.__pipeline.getState().selectStage(2); true;`);
    await new Promise((r) => setTimeout(r, 100));
    const probe3 = await win.webContents.executeJavaScript(`(() => ({
      artifactHead: (document.querySelector('.artifact .head')||{}).textContent || '',
      hasTabs: !!document.querySelector('.tabs'),
      actionsInHead: !!document.querySelector('.artifact .head > .actions'),
      actionLabels: Array.from(document.querySelectorAll('.artifact .head > .actions button')).map((node) => node.textContent),
      stage2Review: (window.__pipeline.getState().stages.find(s=>s.id===2)||{}).status,
    }))()`);
    check('React mock 流轉到規格確認', probe3.artifactHead.includes('規格') && probe3.hasTabs, probe3.artifactHead);
    check('React 階段 2 狀態 review', probe3.stage2Review === 'review', probe3.stage2Review);
    check('階段操作按鈕統一位於右上角', probe3.actionsInHead && probe3.actionLabels.includes('確認'), probe3.actionLabels.join(','));
    await win.webContents.executeJavaScript(`(() => { const button = [...document.querySelectorAll('.app-header button')].find((node) => node.textContent.includes('控制台')); if (button) button.click(); return !!button; })()`);
    await new Promise((r) => setTimeout(r, 100));
    const insightSize = await win.webContents.executeJavaScript(`(() => { const modal = document.querySelector('.insight-center'); const tabs = [...document.querySelectorAll('.insight-tabs button')]; if (!modal) return null; const rect = modal.getBoundingClientRect(); return { width: rect.width, tabMaxHeight: Math.max(0, ...tabs.map((tab) => tab.getBoundingClientRect().height)) }; })()`);
    check('大型控制台使用工作区宽度且标签不竖排', insightSize && insightSize.width >= 900 && insightSize.tabMaxHeight < 60, JSON.stringify(insightSize));
    await win.webContents.executeJavaScript(`(() => { const state=window.__pipeline.getState(); state.chatAI('长输出：' + 'x'.repeat(700)); state.setRepairActivity({running:true,startedAt:Date.now(),endedAt:null,current:3,total:10,completed:2,failed:0,file:'server.js',category:'auth'}); return true; })()`);
    await new Promise((r) => setTimeout(r, 50));
    const chatUi = await win.webContents.executeJavaScript(`(() => ({ hasRepairCard: !!document.querySelector('.chat-status-stack > .repair-activity'), statusOutsideLog: !document.querySelector('.msgs .repair-activity'), hasCollapsedOutput: !!document.querySelector('.msg-toggle') }))()`);
    check('Agent 对话使用独立进度卡并折叠长输出', chatUi.hasRepairCard && chatUi.statusOutsideLog && chatUi.hasCollapsedOutput, JSON.stringify(chatUi));
  } catch (e) {
    check('React 建置載入', false, e.message);
  }
  win.destroy();
}

/* ---------- ③ IPC 橋接端到端(preload → IPC → 服務) ---------- */
function registerSmokeHandlers() {
  const { assessComplexity } = require('./modules/planning/complexity');
  const { getUsage, resetUsage } = require('./modules/ai/llm');
  const openpencil = require('./modules/design/openpencil');
  ipcMain.handle('complexity:assess', (_e, { spec }) => assessComplexity(spec));
  ipcMain.handle('usage:get', () => getUsage());
  ipcMain.handle('usage:reset', () => resetUsage());
  ipcMain.handle('openpencil:status', () => openpencil.status({ resourcesPath: process.resourcesPath }));
  ipcMain.handle('openpencil:read-state', (_e, dir) => dir === '/tmp/tf-real-design' ? { path: '.taskflow/design/source.fig', manifest: { generator: 'native-pen' }, quality: { previewDataUrl: 'data:image/png;base64,AA==', previewValid: true, info: { pages: 1, totalNodes: 12 }, lint: { errorCount: 0, warningCount: 0 } } } : null);
  ipcMain.handle('settings:get', () => ({}));
  ipcMain.handle('settings:set', () => {});
  ipcMain.handle('webview-preload', () => path.join(__dirname, 'webview-preload.js'));
  ipcMain.handle('project:list', () => []);
  ipcMain.handle('stack:list', () => require('./modules/planning/stacks').listStacks());
  ipcMain.handle('spec:read', () => null);
  ipcMain.handle('requirement:read', () => null);
  ipcMain.handle('json:read', () => null);
  ipcMain.handle('state:read', () => null);
  ipcMain.handle('change:read', () => []);
  ipcMain.handle('workflow:get', (_e, { dir }) => dir === '/tmp/tf-real-design'
    ? ({ schemaVersion: 1, projectId: 'smoke-design', revision: 1, activeStage: 3, stages: { 1: 'done', 2: 'done', 3: 'review', 4: 'idle', 5: 'idle', 6: 'idle' }, attempts: {}, currentJob: null })
    : ({ schemaVersion: 1, projectId: 'smoke', revision: 0, activeStage: 1, stages: { 1: 'review', 2: 'idle', 3: 'idle', 4: 'idle', 5: 'idle', 6: 'idle' }, attempts: {}, currentJob: null }));
  ipcMain.handle('workflow:command', (_e, { command }) => ({ state: { schemaVersion: 1, projectId: 'smoke', revision: 1, activeStage: command.stageId || 1, stages: { 1: 'review', 2: 'idle', 3: 'idle', 4: 'idle', 5: 'idle', 6: 'idle' }, attempts: {}, currentJob: null }, event: {} }));
  ipcMain.handle('demo:open', () => {});
}

async function testIpcBridge() {
  const win = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true } });
  let errors;
  try { errors = await loadRenderer(win); } catch (e) { check('渲染層載入(preload)', false, e.message); win.destroy(); return; }
  check('渲染層載入(preload) did-finish-load', true);
  check('渲染層無 console error(preload)', errors.length === 0, errors.slice(0, 3).join(' | '));
  try {
    const memo = { features: [{ id: 'F-01' }], dataModels: [{ table: 'notes', fields: [{ name: 'id', fk: '' }] }], apiContracts: [{ method: 'GET', path: '/api/notes', auth: 'none' }], techStack: { selected: 'fullstack-js', extraRequirement: '' }, deployment: { target: 'local' } };
    const r = await win.webContents.executeJavaScript(`window.taskflow.assessComplexity(${JSON.stringify(memo)})`);
    check('IPC assessComplexity 端到端→S', r && r.tier === 'S', r && r.tier);
    const u = await win.webContents.executeJavaScript(`window.taskflow.getUsage()`);
    check('IPC getUsage 端到端', u && typeof u.promptTokens === 'number');
    const op = await win.webContents.executeJavaScript(`window.taskflow.getOpenPencilStatus()`);
    check('IPC OpenPencil CLI 端到端', op && op.available && op.version === '0.14.0', JSON.stringify(op));
    await win.webContents.executeJavaScript(`window.__pipeline.getState().openProject('/tmp/tf-real-empty'); true;`);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await win.webContents.executeJavaScript(`window.__pipeline.getState().selectStage(2); true;`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const emptySpec = await win.webContents.executeJavaScript(`(() => { const s=window.__pipeline.getState(); return {features:s.features.length,models:s.models.length,apis:s.apis.length,text:(document.querySelector('.empty')||{}).textContent||''}; })()`);
    check('桌面新專案不顯示 Mock 規格', emptySpec.features === 0 && emptySpec.models === 0 && emptySpec.apis === 0 && emptySpec.text.includes('尚无真实规格'), JSON.stringify(emptySpec));
    const realSpec = { features: [{ id: 'REAL-1', name: '真實功能', description: '來自 spec', priority: 'P0' }], dataModels: [], apiContracts: [], techStack: { selected: 'fullstack-js', options: [] }, deployment: { target: 'local', options: [] } };
    const hydrated = await win.webContents.executeJavaScript(`(() => { window.__pipeline.getState().hydrateSpec(${JSON.stringify(realSpec)}); const s=window.__pipeline.getState(); return {count:s.features.length,id:s.features[0]?.id,name:s.features[0]?.name}; })()`);
    check('真實規格覆蓋桌面空狀態', hydrated.count === 1 && hydrated.id === 'REAL-1' && hydrated.name === '真實功能');
    await win.webContents.executeJavaScript(`window.__pipeline.getState().openProject('/tmp/tf-real-design'); true;`);
    await new Promise((resolve) => setTimeout(resolve, 350));
    const restoredDesign = await win.webContents.executeJavaScript(`(() => { const q=window.__pipeline.getState().designQuality; return {valid:q?.previewValid,nodes:q?.info?.totalNodes}; })()`);
    check('重新載入自動恢復 OpenPencil 設計', restoredDesign.valid === true && restoredDesign.nodes === 12, JSON.stringify(restoredDesign));
  } catch (e) {
    check('IPC 橋接端到端', false, e.message);
  }
  win.destroy();
}

app.whenReady().then(async () => {
  console.log('=== TaskFlow 真機冒煙驗證 ===');
  testSettings();
  testProject();
  testComplexity();
  testPiRuntime();
  await testHttpContract();
  await testTenantIsolation();
  await testReactBuild();
  registerSmokeHandlers();
  await testIpcBridge();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n=== 冒煙結果:${results.length - failed}/${results.length} 通過 ===`);
  app.exit(failed ? 1 : 0);
});
