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
  const settings = require('./services/settings');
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
  const project = require('./services/project');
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
  const { assessComplexity } = require('./services/complexity');
  const memo = { features: [{ id: 'F-01' }], dataModels: [{ table: 'notes', fields: [{ name: 'id', fk: '' }] }], apiContracts: [{ method: 'GET', path: '/api/notes', auth: 'none' }], techStack: { selected: 'fullstack-js', extraRequirement: '' }, deployment: { target: 'local' } };
  check('複雜度 單表備忘錄→S', assessComplexity(memo).tier === 'S');
  const auth = JSON.parse(JSON.stringify(memo));
  auth.apiContracts.push({ method: 'GET', path: '/api/x', auth: 'member+' });
  check('複雜度 含認證→非S(硬規則)', assessComplexity(auth).tier !== 'S');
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
    win.loadFile(path.join(__dirname, '..', 'index.html'));
  });
}

async function testRenderer() {
  const win = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences: { contextIsolation: true, nodeIntegration: false, webviewTag: true } });
  let errors;
  try { errors = await loadRenderer(win); } catch (e) { check('渲染層載入(mock)', false, e.message); win.destroy(); return; }
  check('渲染層載入(mock) did-finish-load', true);
  check('渲染層無 console error', errors.length === 0, errors.slice(0, 3).join(' | '));
  try {
    const probe = await win.webContents.executeJavaScript(`(() => ({
      stages: typeof STAGES !== 'undefined' ? STAGES.length : 0,
      stageMode: typeof stageMode,
      fillExample: typeof fillExample,
      complexityBanner: typeof complexityBanner,
      refreshUsage: typeof refreshUsage,
      examples: typeof EXAMPLES !== 'undefined' ? EXAMPLES.length : 0,
    }))()`);
    check('渲染層 6 階段(資料)', probe.stages === 6);
    check('新函式已掛載(stageMode/fillExample/complexityBanner/refreshUsage)',
      probe.stageMode === 'function' && probe.fillExample === 'function' && probe.complexityBanner === 'function' && probe.refreshUsage === 'function');
    check('示例需求 2 筆', probe.examples === 2);
    // 模擬開專案 → pipeline 應渲染 6 個階段卡片
    await win.webContents.executeJavaScript(`openProject('/tmp/tf-smoke-demo'); true;`);
    const els = await win.webContents.executeJavaScript(`document.querySelectorAll('.stage').length`);
    check('渲染層 pipeline 渲染 6 卡片', els === 6, 'got ' + els);
  } catch (e) {
    check('渲染層探測', false, e.message);
  }
  win.destroy();
}

/* ---------- React 建置載入(若存在 build/) ---------- */
async function testReactBuild() {
  const entry = path.join(__dirname, 'build', 'index.html');
  if (!fs.existsSync(entry)) { check('React 建置載入', true, '無 build/(未建置,跳過)'); return; }
  const win = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true } });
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
    // mock 流轉:重新分析 → 規格確認(mockTransition)
    await win.webContents.executeJavaScript(`window.__pipeline.getState().reanalyze(); true;`);
    await new Promise((r) => setTimeout(r, 500));
    const probe3 = await win.webContents.executeJavaScript(`(() => ({
      artifactHead: (document.querySelector('.artifact .head')||{}).textContent || '',
      hasTabs: !!document.querySelector('.tabs'),
      stage2Review: (window.__pipeline.getState().stages.find(s=>s.id===2)||{}).status,
    }))()`);
    check('React mock 流轉到規格確認', probe3.artifactHead.includes('規格') && probe3.hasTabs, probe3.artifactHead);
    check('React 階段 2 狀態 review', probe3.stage2Review === 'review', probe3.stage2Review);
  } catch (e) {
    check('React 建置載入', false, e.message);
  }
  win.destroy();
}

/* ---------- ③ IPC 橋接端到端(preload → IPC → 服務) ---------- */
function registerSmokeHandlers() {
  const { assessComplexity } = require('./services/complexity');
  const { getUsage, resetUsage } = require('./services/llm');
  ipcMain.handle('complexity:assess', (_e, { spec }) => assessComplexity(spec));
  ipcMain.handle('usage:get', () => getUsage());
  ipcMain.handle('usage:reset', () => resetUsage());
  ipcMain.handle('settings:get', () => ({}));
  ipcMain.handle('settings:set', () => {});
  ipcMain.handle('webview-preload', () => path.join(__dirname, 'webview-preload.js'));
  ipcMain.handle('project:list', () => []);
  ipcMain.handle('spec:read', () => null);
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
  await testRenderer();
  await testReactBuild();
  registerSmokeHandlers();
  await testIpcBridge();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n=== 冒煙結果:${results.length - failed}/${results.length} 通過 ===`);
  app.exit(failed ? 1 : 0);
});
