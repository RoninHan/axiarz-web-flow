const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const project = require('./services/project');
const { generateSpec, generateUI, setProgressHandler, getUsage, resetUsage } = require('./services/llm');
const engine = require('./services/engine');
const { assessComplexity } = require('./services/complexity');
const { resolveStack } = require('./services/stacks');
const { staticCheck } = require('./services/static-check');
const { runTests } = require('./services/tests');
const { readSettings, writeSettings } = require('./services/settings');

let win;
let previewProc = null;
let previewWin = null;
let uiServer = null;

function createWindow(){
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 640,
    backgroundColor: '#F7F8FA',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,   // 階段 3 UI 真渲染用
    },
  });
  // 雙軌載入:預設舊版 vanilla renderer;TASKFLOW_REACT=1 且存在 React 建置時載 React 版
  const reactEntry = path.join(__dirname, 'build', 'index.html');
  const useReact = process.env.TASKFLOW_REACT === '1' && fs.existsSync(reactEntry);
  win.loadFile(useReact ? reactEntry : path.join(__dirname, '..', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // 冒煙測試:TF_SMOKE=1 時載入成功即退出
  if (process.env.TF_SMOKE) {
    win.webContents.once('did-finish-load', () => { console.log('SMOKE_LOAD_OK'); app.exit(0); });
    win.webContents.on('did-fail-load', (_e, _c, desc) => { console.error('SMOKE_FAIL', desc); app.exit(1); });
  }
}

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  engine.setEventHandler((ev) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', ev); });
  setProgressHandler((ev) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', ev); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// 窗口菜單:Setting 開啟設定 modal
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { label: 'Setting…', accelerator: 'CmdOrCtrl+,', click: () => openSettingsModal() },
            { type: 'separator' },
            { role: 'quit', label: '退出 TaskFlow' },
          ],
        }]
      : [{
          label: 'File',
          submenu: [
            { label: 'Setting…', accelerator: 'CmdOrCtrl+,', click: () => openSettingsModal() },
            { type: 'separator' },
            { role: 'quit', label: '退出' },
          ],
        }]),
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function openSettingsModal() {
  if (win && !win.isDestroyed()) win.webContents.send('open-settings');
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', stopPreview);

/* ---------- 本機預覽 ---------- */

function logToUI(s) { if (win && !win.isDestroyed()) win.webContents.send('preview:log', String(s)); }

function run(cmd, args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { cwd, shell: process.platform === 'win32' });
    let out = '';
    p.stdout.on('data', (d) => { out += d; logToUI(d); });
    p.stderr.on('data', (d) => logToUI(d));
    p.on('exit', (c) => (c === 0 ? res(out) : rej(new Error((out || '執行失敗').slice(0, 200)))));
  });
}

function freePort(start) {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', () => { s.close(); res(freePort(start + 1)); });
    s.listen(start, '127.0.0.1', () => { const port = s.address().port; s.close(() => res(port)); });
  });
}

function stopPreview() {
  if (previewProc) { try { previewProc.kill(); } catch {} previewProc = null; }
  if (previewWin && !previewWin.isDestroyed()) { previewWin.close(); previewWin = null; }
  stopUI();
}

/* 階段 3:靜態 UI 預覽伺服器 */
function stopUI() {
  if (uiServer) { try { uiServer.close(); } catch {} uiServer = null; }
}
function serveUI(dir) {
  stopUI();
  const root = path.join(dir, '.taskflow', 'ui-preview');
  if (!fs.existsSync(path.join(root, 'index.html'))) throw new Error('缺少 UI 預覽文件 — 請先生成');
  const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  return new Promise((res, rej) => {
    const srv = http.createServer((req, res2) => {
      let p = decodeURIComponent((req.url || '/').split('?')[0]);
      if (p === '/') p = '/index.html';
      const rel = p.replace(/^\/+/, '');   // URL 路徑去前導斜線(否則 resolveIn 視為絕對路徑 → 403)
      let fp;
      try { fp = project.resolveIn(root, rel); } catch { res2.writeHead(403); res2.end(); return; }
      fs.readFile(fp, (e, d) => {
        if (e) { res2.writeHead(404); res2.end('not found'); return; }
        res2.writeHead(200, { 'Content-Type': (MIME[path.extname(fp)] || 'application/octet-stream') + '; charset=utf-8' });
        res2.end(d);
      });
    });
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', function () {
      uiServer = srv;
      res(`http://127.0.0.1:${this.address().port}`);
    });
  });
}

async function startPreview(dir) {
  stopPreview();
  const spec = project.readSpec(dir);
  const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
  const isPy = stack.lang === 'python';
  if (!fs.existsSync(path.join(dir, stack.depFile))) throw new Error(`專案內沒有 ${stack.depFile} — 請先完成代碼生成`);
  if (isPy) {
    logToUI('安裝依賴 pip install…');
    await run(process.platform === 'win32' ? 'pip' : 'pip3', ['install', '-r', 'requirements.txt'], dir);
  } else if (!fs.existsSync(path.join(dir, 'node_modules'))) {
    logToUI('安裝依賴 npm install…');
    await run('npm', ['install', '--no-audit', '--no-fund'], dir);
  }
  const port = await freePort(3000);
  logToUI('啟動伺服器…');
  let proc, readyMark;
  if (isPy) {
    proc = spawn('uvicorn', ['main:app', '--host', '127.0.0.1', '--port', String(port)], {
      cwd: dir, env: { ...process.env }, shell: process.platform === 'win32',
    });
    readyMark = 'Uvicorn running on';
  } else {
    proc = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['start'], {
      cwd: dir, env: { ...process.env, PORT: String(port) }, shell: process.platform === 'win32',
    });
    readyMark = 'listening on';
  }
  previewProc = proc;
  const url = `http://127.0.0.1:${port}`;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('伺服器啟動逾時(20s)')), 20000);
    const onData = (d) => {
      const s = String(d);
      logToUI(s);
      if (s.includes(readyMark)) {
        clearTimeout(t);
        previewWin = new BrowserWindow({ width: 1200, height: 820, title: `TaskFlow 預覽 — ${url}` });
        previewWin.loadURL(url);
        previewWin.on('closed', () => { previewWin = null; });
        resolve(url);
      }
      if (/error|EADDRINUSE/i.test(s) && !s.includes('ExperimentalWarning')) {
        clearTimeout(t);
        stopPreview();
        reject(new Error(s.trim().slice(0, 200)));
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (c) => { clearTimeout(t); stopPreview(); reject(new Error('伺服器已退出 code=' + c)); });
  });
}

/* ---------- IPC ---------- */

// 階段 0:原生資料夾選擇器
ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return project.openProject(r.filePaths[0]);
});
ipcMain.handle('project:list', () => project.listProjects());
ipcMain.handle('project:tree', (_e, dir) => project.tree(dir));
ipcMain.handle('project:read', (_e, { dir, rel }) => project.readFile(dir, rel));
ipcMain.handle('state:save', (_e, { dir, state }) => project.saveState(dir, state));
ipcMain.handle('state:read', (_e, dir) => project.readState(dir));
ipcMain.handle('spec:read', (_e, dir) => project.readSpec(dir));
// 規格編輯落盤:保留 meta,並依當前 spec 重算複雜度
ipcMain.handle('spec:save', (_e, { dir, spec }) => {
  try {
    const old = project.readSpec(dir);
    spec.meta = Object.assign({}, old && old.meta, spec.meta);
    spec.meta.complexity = assessComplexity(spec);
    return project.writeSpec(dir, spec);
  } catch (e) { return { error: e.message }; }
});

// LLM:需求 → spec.json(寫入 .taskflow/spec.json);失敗返回 { error },避免 IPC 前綴洩漏
ipcMain.handle('llm:spec', async (_e, { dir, requirement }) => {
  try {
    const spec = await generateSpec(requirement);
    spec.meta = spec.meta || {};
    spec.meta.complexity = assessComplexity(spec);
    return project.writeSpec(dir, spec);
  } catch (e) { return { error: e.message }; }
});

// 複雜度重新評估(規格編輯後由 renderer 傳入當前 spec 對象)
ipcMain.handle('complexity:assess', (_e, { spec }) => {
  try { return assessComplexity(spec); } catch (e) { return { error: e.message }; }
});

// LLM:spec.json → 全棧代碼(寫入專案資料夾根)
ipcMain.handle('llm:code', async (_e, { dir }) => {
  try { return await engine.generateCode(dir); } catch (e) { return { error: e.message }; }
});

// docs/ 文檔落盤
ipcMain.handle('docs:write', (_e, { dir, name, md }) => project.writeDocs(dir, name, md));

// 本機預覽:安裝依賴 → 啟動伺服器 → 開預覽視窗;失敗返回 { error }
ipcMain.handle('preview:start', async (_e, dir) => {
  try { const url = await startPreview(dir); return { url }; } catch (e) { return { error: e.message }; }
});
ipcMain.handle('preview:stop', () => stopPreview());

// 在系統默認編輯器打開文件
ipcMain.handle('file:open-external', (_e, { dir, rel }) => {
  let fp;
  try { fp = project.resolveIn(dir, rel); } catch { return '非法路徑'; }
  return shell.openPath(fp);
});

// 階段 3:LLM 生成 UI 預覽 → 寫入 .taskflow/ui-preview/
ipcMain.handle('llm:ui', async (_e, { dir }) => {
  try {
    const spec = project.readSpec(dir);
    if (!spec) throw new Error('缺少規格 — 請先完成規格確認');
    const tweaks = project.readTweaks(dir);
    const out = await generateUI(spec, tweaks);
    const files = (out && out.files) || out;   // 兼容 {files:{...}} 與直接映射
    project.writeUI(dir, files);
    if (!fs.existsSync(path.join(dir, '.taskflow', 'ui-preview', 'index.html'))) throw new Error('生成結果缺少 index.html');
    return { written: Object.keys(files) };
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('ui:serve', async (_e, dir) => {
  try { return { url: await serveUI(dir) }; } catch (e) { return { error: e.message }; }
});
ipcMain.handle('ui:save-tweaks', (_e, { dir, tweaks }) => { project.saveTweaks(dir, tweaks); });
ipcMain.handle('change:save', (_e, { dir, list }) => { project.saveChangeRequests(dir, list); });
ipcMain.handle('change:read', (_e, dir) => project.readChangeRequests(dir));
ipcMain.handle('json:save', (_e, { dir, name, data }) => { project.saveJson(dir, name, data); });
ipcMain.handle('json:read', (_e, { dir, name }) => project.readJson(dir, name));
ipcMain.handle('webview-preload', () => path.join(__dirname, 'webview-preload.js'));

// 階段 5:生成測試 → 執行;階段 6:代碼審查
ipcMain.handle('llm:tests', async (_e, { dir }) => {
  try {
    const spec = project.readSpec(dir);
    if (!spec) throw new Error('缺少規格 — 請先完成規格確認');
    const out = await engine.generateTests(dir, spec);
    const files = (out && out.files) || out;
    project.writeTests(dir, files);
    return { written: Object.keys(files) };
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('test:run', async (_e, dir) => {
  try {
    const spec = project.readSpec(dir);
    const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
    if (stack.lang !== 'python' && !fs.existsSync(path.join(dir, 'node_modules'))) {
      logToUI('安裝依賴 npm install…');
      await run('npm', ['install', '--no-audit', '--no-fund'], dir);
    }
    return await runTests(dir, 90000, stack);
  } catch (e) { return { error: e.message }; }
});
// 審查輸入:讀取 spec + 採集代碼文件(供審查與回驗共用)
// 依技術棧採集檔案(後端邏輯優先),避免字母序把入口/資料層擠出截斷範圍
function reviewInput(dir) {
  const spec = project.readSpec(dir);
  const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
  const isPy = stack.lang === 'python';
  const extRe = isPy ? /\.(py|html|css|json|txt)$/ : /\.(js|html|css|json)$/;
  const priority = (f) => {
    if (isPy) {
      if (f === 'main.py' || f === 'database.py') return 0;
      if (/\.py$/.test(f)) return 1;
      if (/\.js$/.test(f)) return 2;
      if (/\.(json|txt)$/.test(f)) return 3;
      if (/\.html$/.test(f)) return 4;
      return 5;
    }
    if (f === 'server.js' || f === 'db.js') return 0;
    if (/\.js$/.test(f) && !f.startsWith('public')) return 1;
    if (/\.js$/.test(f)) return 2;
    if (/\.json$/.test(f)) return 3;
    if (/\.html$/.test(f)) return 4;
    return 5;
  };
  const files = project.tree(dir)
    .filter((f) => extRe.test(f) && !f.includes('ui-preview') && !f.includes('node_modules'))
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
    .slice(0, 50)
    .map((f) => { try { return { path: f, content: project.readFile(dir, f).slice(0, 4000) }; } catch { return null; } })
    .filter(Boolean);
  return { spec, files };
}

ipcMain.handle('fix:with-output', async (_e, { dir, output }) => {
  try {
    project.saveJson(dir, 'test-fix', { output });
    return await engine.fix(dir, 'test', output);
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('llm:review', async (_e, { dir }) => {
  try {
    const { spec, files } = reviewInput(dir);
    const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
    const findings = await engine.reviewCode(dir, files, spec);
    const st = staticCheck(dir, stack);   // 靜態檢查(語法)
    const staticFindings = st.errors.map(e => ({ severity: 'high', file: e.file, line: '', desc: '靜態檢查(語法): ' + e.message }));
    const merged = [...staticFindings, ...findings];
    project.saveJson(dir, 'review', { findings: merged, static: st, at: new Date().toISOString() });
    return { findings: merged, static: st };
  } catch (e) { return { error: e.message }; }
});
// 描述語意相似度:CJK 二元組 + ASCII 詞做 token,重疊率 ≥0.5 視為同類問題
function sig(s) {
  const t = String(s || '').toLowerCase();
  const out = new Set();
  t.replace(/[a-z0-9]{3,}/g, (w) => out.add(w));
  const cjk = t.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i < cjk.length - 1; i++) out.add(cjk.slice(i, i + 2));
  return out;
}
function similarDesc(a, b) {
  const A = sig(a), B = sig(b);
  if (!A.size || !B.size) return false;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / Math.min(A.size, B.size) >= 0.5;
}

ipcMain.handle('fix:with-findings', async (_e, { dir, findings }) => {
  try {
    project.saveJson(dir, 'review-fix', { findings });
    const gen = await engine.fix(dir, 'review', findings);
    const { spec, files } = reviewInput(dir);
    const after = await engine.reviewCode(dir, files, spec);
    // 回驗:整包重生成後行號會漂移,故以「同檔 + 描述語意相似」判定(不採信行號)
    const stillOpen = (findings || []).filter((f) =>
      after.some((a) => a.file === f.file && similarDesc(a.desc, f.desc))
    );
    project.saveJson(dir, 'review', { findings: after, at: new Date().toISOString() });
    return { ...gen, resolved: (findings || []).length - stillOpen.length, stillOpen, findings: after };
  } catch (e) { return { error: e.message }; }
});

// 設定(API key 等)
ipcMain.handle('settings:get', () => readSettings());
ipcMain.handle('settings:set', (_e, s) => writeSettings(s));

// token 用量(成本計量)
ipcMain.handle('usage:get', () => getUsage());
ipcMain.handle('usage:reset', () => resetUsage());

// 演示模式:開無 preload 的子視窗(window.taskflow 為空 → 走 mock 流程,無需 API key)
ipcMain.handle('demo:open', () => {
  const d = new BrowserWindow({
    width: 1280, height: 820, title: 'TaskFlow 演示(無需 API key)',
    backgroundColor: '#F7F8FA',
    webPreferences: { contextIsolation: true, nodeIntegration: false, webviewTag: true },
  });
  d.loadFile(path.join(__dirname, '..', 'index.html'));
  d.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
});
