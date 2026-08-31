const { app, BrowserWindow, dialog, ipcMain, Menu, shell, session, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const project = require('./modules/workspace/project');
const projectProfile = require('./modules/workspace/project-profile');
const { callLLM, generateSpec, clarifyRequirement, setProgressHandler, getUsage, resetUsage } = require('./modules/ai/llm');
const { resolveCapabilities } = require('./modules/ai/model-capabilities');
const engine = require('./modules/codegen/engine');
const agentSecurity = require('./modules/codegen/agent-security');
const { assessComplexity } = require('./modules/planning/complexity');
const stackRegistry = require('./modules/planning/stacks');
const { resolveStack } = stackRegistry;
const openpencil = require('./modules/design/openpencil');
const { staticCheck } = require('./modules/testing/static-check');
const { runTests, prepareTestEnvironment } = require('./modules/testing/tests');
const { detectTestAdapter } = require('./modules/testing/test-adapter');
const { runBrowserSmoke } = require('./modules/testing/browser-runner');
const { BrowserAgentManager } = require('./modules/testing/browser-agent');
const { generateE2EPlan, runE2E } = require('./modules/testing/e2e');
const { runHttpContract } = require('./modules/testing/http-contract');
const { contractJUnit, contractSarif, testJUnit, testSarif } = require('./modules/testing/report-format');
const { runWithRetries, saveHistory } = require('./modules/testing/contract-run');
const { containerCommand } = require('./infrastructure/sandbox');
const { isFatalPreviewLog } = require('./infrastructure/preview-util');
const reviewService = require('./modules/review/review');
const { planRepairBatches, remainingFindings, sameRootCause, assessBatchConvergence, buildRepairAudit } = require('./modules/review/review-repair');
const specQuality = require('./modules/planning/spec-quality');
const diagnostics = require('./infrastructure/diagnostics');
const insights = require('./modules/workspace/insights');
const gitCenter = require('./modules/workspace/git-center');
const delivery = require('./modules/delivery/delivery');
const workspaceBackup = require('./modules/workspace/workspace-backup');
const templateLibrary = require('./modules/workspace/template-library');
const auditBundle = require('./modules/delivery/audit-bundle');
const extensions = require('./modules/extensions/extensions');
const extensionMarketplace = require('./modules/extensions/marketplace');
const health = require('./infrastructure/health');
const retention = require('./modules/workspace/retention');
const { resolvePiRuntime } = require('./modules/ai/pi-runtime');
const { canEncrypt } = require('./infrastructure/settings');
const { validatePayload } = require('./infrastructure/ipc-security');
const { readSettings, readProviderApiKey, writeSettings, markModelValidated } = require('./infrastructure/settings');
const workflowStore = require('./packages/application/workflow-store');
const { JobManager } = require('./packages/application/job-manager');
const agentSdkPackage = require('./packages/agent-sdk/package.json');

let win;
let previewProc = null;
let previewWin = null;
let previewContainer = null;
let uiServer = null;
const jobs = new JobManager();
const browserAgents = new BrowserAgentManager();
const restorePreviews = new Map();

// 所有 invoke 只接受本应用 file:// 渲染器；限制单次 IPC 数据规模并拒绝 NUL 字符。
const rawIpcHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => rawIpcHandle(channel, async (event, ...args) => {
  const frameUrl = event.senderFrame && event.senderFrame.url || '';
  if (!frameUrl.startsWith('file://')) return { error: '拒绝非受信渲染器 IPC', code: 'IPC_UNTRUSTED_SENDER' };
  let serialized = '';
  try { serialized = JSON.stringify(args); } catch { return { error: 'IPC 参数不可序列化', code: 'IPC_INVALID_PAYLOAD' }; }
  if (serialized.length > 10 * 1024 * 1024 || serialized.includes('\\u0000')) return { error: 'IPC 参数超出安全限制', code: 'IPC_INVALID_PAYLOAD' };
  if (!validatePayload(channel, args)) return { error: `IPC 参数格式无效：${channel}`, code: 'IPC_SCHEMA_INVALID' };
  return listener(event, ...args);
});

async function jobContext(jobId, dir, stageId) {
  return jobId ? { ...await jobs.acquire(jobId, { dir, stageId }), dir, stageId } : { dir, stageId };
}

function createWindow(){
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 640,
    backgroundColor: '#1A1A1A',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 13, y: 8 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  // React 渲染器(構建產物在 build/,由 npm run build:web 產生)
  win.loadFile(path.join(__dirname, 'build', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('file://')) event.preventDefault(); });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  // 冒煙測試:TF_SMOKE=1 時載入成功即退出
  if (process.env.TF_SMOKE) {
    win.webContents.once('did-finish-load', () => { console.log('SMOKE_LOAD_OK'); app.exit(0); });
    win.webContents.on('did-fail-load', (_e, _c, desc) => { console.error('SMOKE_FAIL', desc); app.exit(1); });
  }
}

app.whenReady().then(() => {
  try { nativeTheme.themeSource = readSettings().theme === 'light' ? 'light' : 'dark'; } catch { nativeTheme.themeSource = 'dark'; }
  diagnostics.init(app.getPath('userData'));
  jobs.configure(path.join(app.getPath('userData'), 'job-queue.json'), 2);
  stackRegistry.configure(path.join(app.getPath('userData'), 'stack-adapters.json'));
  extensions.configure(path.join(app.getPath('userData'), 'extensions.json'));
  extensionMarketplace.configure(app.getPath('userData'));
  diagnostics.record('app.ready');
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.on('will-download', (event) => event.preventDefault());
  buildMenu();
  createWindow();
  win.webContents.on('render-process-gone', (_event, details) => diagnostics.record('renderer.gone', details));
  win.webContents.on('unresponsive', () => diagnostics.record('renderer.unresponsive'));
  engine.setEventHandler((ev) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', ev); });
  setProgressHandler((ev) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', ev); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
process.on('uncaughtException', (error) => {
  diagnostics.record('process.uncaughtException', { message: error.message, stack: error.stack });
  // 主进程发生未捕获异常后不可安全继续；记录诊断后退出，下一次启动会提示恢复中断任务。
  setTimeout(() => app.exit(1), 50);
});
process.on('unhandledRejection', (reason) => diagnostics.record('process.unhandledRejection', { message: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error ? reason.stack : null }));
app.on('child-process-gone', (_event, details) => diagnostics.record('child.gone', details));
jobs.on('changed', (job) => { if (win && !win.isDestroyed()) win.webContents.send('job:event', job); });

// 原生菜单承载低频全局工具，主窗口顶部只保留工作区与预览。
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const command = (id) => { if (win && !win.isDestroyed()) win.webContents.send('menu:command', id); };
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about', label: '关于 TaskFlow' },
            { type: 'separator' },
            { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => openSettingsModal() },
            { type: 'separator' },
            { role: 'services', label: '服务' },
            { type: 'separator' },
            { role: 'hide', label: '隐藏 TaskFlow' },
            { role: 'hideOthers', label: '隐藏其他' },
            { role: 'unhide', label: '全部显示' },
            { type: 'separator' },
            { role: 'quit', label: '退出 TaskFlow' },
          ],
        }]
      : []),
    {
      label: '文件',
      submenu: [
        { label: '打开工作区…', accelerator: 'CmdOrCtrl+O', click: () => command('open-workspace') },
        { label: '打开最近项目', click: () => command('home') },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => command('save') },
        { label: '全部保存', accelerator: 'CmdOrCtrl+Alt+S', click: () => command('save-all') },
        { type: 'separator' },
        { label: '关闭编辑器', accelerator: 'CmdOrCtrl+W', click: () => command('close-editor') },
        { role: 'close', label: '关闭窗口' },
        ...(!isMac ? [{ type: 'separator' }, { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => openSettingsModal() }, { role: 'quit', label: '退出 TaskFlow' }] : []),
      ],
    },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { type: 'separator' },
      { role: 'find', label: '查找' }, { role: 'selectAll', label: '全选' },
    ] },
    { label: '选择', submenu: [
      { label: '全选', accelerator: 'CmdOrCtrl+A', role: 'selectAll' },
      { label: '向上复制一行', accelerator: 'Shift+Alt+Up', enabled: false },
      { label: '向下复制一行', accelerator: 'Shift+Alt+Down', enabled: false },
    ] },
    { label: '查看', submenu: [
      { label: '命令面板…', accelerator: 'CmdOrCtrl+Shift+P', click: () => openTool('prompts') },
      { type: 'separator' },
      { label: '资源管理器', accelerator: 'CmdOrCtrl+Shift+E', click: () => command('explorer') },
      { label: '源代码管理', accelerator: 'Ctrl+Shift+G', click: () => command('source-control') },
      { label: '扩展', accelerator: 'CmdOrCtrl+Shift+X', click: () => command('extensions') },
      { label: 'Agent 对话', accelerator: 'CmdOrCtrl+J', click: () => command('toggle-chat') },
      { type: 'separator' },
      { role: 'reload', label: '重新加载窗口' },
      { role: 'toggleDevTools', label: '开发者工具' },
      { type: 'separator' },
      { role: 'resetZoom', label: '重置缩放' }, { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' }, { role: 'togglefullscreen', label: '切换全屏' },
    ] },
    { label: '转到', submenu: [
      { label: '主页', accelerator: 'CmdOrCtrl+1', click: () => command('home') },
      { label: '资源管理器', accelerator: 'CmdOrCtrl+2', click: () => command('explorer') },
      { label: '设置', accelerator: 'CmdOrCtrl+3', click: () => command('settings') },
    ] },
    { label: '运行', submenu: [
      { label: '运行当前阶段', accelerator: 'F5', enabled: false },
      { label: '重新运行当前阶段', accelerator: 'CmdOrCtrl+F5', enabled: false },
    ] },
    { label: '终端', submenu: [
      { label: '新建终端', accelerator: 'Ctrl+`', enabled: false },
      { label: 'TaskFlow 当前版本尚未接入集成终端', enabled: false },
    ] },
    { role: 'windowMenu', label: '窗口' },
    { label: '帮助', submenu: [
      { label: 'Prompt 资产…', click: () => openTool('prompts') },
      { label: '工作区模板…', click: () => openTool('templates') },
      { label: '技术栈适配器…', click: () => openTool('adapters') },
      { type: 'separator' },
      { label: '报告问题', click: () => shell.openExternal('https://github.com/taskflow/taskflow/issues') },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function openSettingsModal() {
  if (win && !win.isDestroyed()) win.webContents.send('open-settings');
}
function openTool(tool) {
  if (win && !win.isDestroyed()) win.webContents.send('open-tool', tool);
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => { stopPreview(); browserAgents.stopAll().catch(() => {}); });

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
  if (previewContainer) {
    try {
      const cleanup = spawn(previewContainer.runtime, ['rm', '-f', previewContainer.name], { stdio: 'ignore' });
      cleanup.unref();
    } catch {}
    previewContainer = null;
  }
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
  const testData = project.readJson(dir, 'test-data');
  const execution = testData && testData.execution;
  const sandbox = execution && execution.preview ? execution : null;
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
  const cmd = isPy ? 'uvicorn' : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
  const args = isPy ? ['main:app', '--host', sandbox ? '0.0.0.0' : '127.0.0.1', '--port', String(port)] : ['start'];
  const containerName = `taskflow-preview-${process.pid}-${port}`;
  const command = sandbox
    ? containerCommand(cmd, args, dir, { image: isPy ? 'python:3.12-alpine' : 'node:22-alpine', ...sandbox, network: 'bridge', publish: [`127.0.0.1:${port}:${port}`], env: { PORT: String(port) }, name: containerName })
    : { cmd, args, sandboxed: false };
  if (command.warning) logToUI(`[sandbox] ${command.warning}\n`);
  if (command.sandboxed) {
    previewContainer = { runtime: command.runtime, name: containerName };
    logToUI(`[sandbox] 預覽使用 ${command.runtime} / ${command.image}\n`);
  }
  const proc = spawn(command.cmd, command.args, { cwd: dir, env: { ...process.env, PORT: String(port) }, shell: process.platform === 'win32' && !command.sandboxed });
  previewProc = proc;
  const url = `http://127.0.0.1:${port}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const t = setTimeout(() => { clearInterval(poll); stopPreview(); reject(new Error('伺服器啟動逾時(20s)')); }, 20000);
    const poll = setInterval(async () => {
      if (settled) return;
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        settled = true;
        clearTimeout(t); clearInterval(poll);
        previewWin = new BrowserWindow({ width: 1200, height: 820, title: `TaskFlow 預覽 — ${url}` });
        previewWin.loadURL(url);
        previewWin.on('closed', () => { previewWin = null; });
        resolve({ url, sandbox: { enabled: !!command.sandboxed, runtime: command.runtime || null, image: command.image || null, warning: command.warning || null } });
      } catch {}
    }, 250);
    const onData = (d) => {
      const s = String(d);
      logToUI(s);
      if (isFatalPreviewLog(s)) {
        if (settled) return;
        settled = true;
        clearTimeout(t); clearInterval(poll);
        stopPreview();
        reject(new Error(s.trim().slice(0, 200)));
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (c) => {
      clearTimeout(t); clearInterval(poll); stopPreview();
      if (!settled) { settled = true; reject(new Error('伺服器已退出 code=' + c)); }
    });
  });
}

app.on('before-quit', stopPreview);

/* ---------- IPC ---------- */

// 階段 0:選擇或恢復工作區
ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: '開啟 TaskFlow 工作區', buttonLabel: '開啟工作區', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return project.openProject(r.filePaths[0]);
});
ipcMain.handle('project:open-path', (_e, dir) => {
  try {
    if (!dir || !require('fs').existsSync(dir)) return { error: '工作區路徑不存在', code: 'WORKSPACE_NOT_FOUND' };
    return project.openProject(dir);
  } catch (e) { return { error: e.message, code: e.code || 'WORKSPACE_OPEN_FAILED' }; }
});
ipcMain.handle('project:list', () => project.listProjects());
ipcMain.handle('project:recent-update', (_e, payload) => project.updateRecent(payload.dir, payload.action));
ipcMain.handle('project:tree', (_e, dir) => project.tree(dir));
ipcMain.handle('project:index-info', (_e, dir) => project.treeInfo(dir));
ipcMain.handle('project:profile', (_e, dir) => projectProfile.detectProject(dir));
ipcMain.handle('project:read', (_e, { dir, rel }) => project.readFile(dir, rel));
ipcMain.handle('project:write', (_e, { dir, rel, content }) => project.writeFile(dir, rel, content));
ipcMain.handle('editor:inline-complete', async (_e, { dir, rel, before, after, language }) => {
  const settings = readSettings();
  if (!settings.modelReady) return { text: '' };
  const output = await callLLM({
    system: '你是 IDE 行内代码补全引擎。只输出要插入光标位置的代码，不要解释、不要 Markdown 围栏、不要重复光标前已有内容。补全应简短、语法正确并遵循现有代码风格。',
    user: `工作区文件：${rel}\n语言：${language}\n\n光标前：\n${before}\n<CURSOR>\n光标后：\n${after}`,
  }, settings, { operation: '编辑器 AI 补全', maxTokens: 256, timeoutMs: 12000, silent: true });
  return { text: String(output || '').replace(/^```[\w-]*\n?|\n?```$/g, '').slice(0, 2000) };
});
ipcMain.handle('agent:chat', async (_e, { dir, mode, message, context, history }) => {
  const settings = readSettings();
  if (!settings.modelReady) throw new Error('必须先在模型配置中完成并通过连接测试');
  const plan = mode === 'plan';
  const historyText = (Array.isArray(history) ? history : []).slice(-12).map((item) => `${item.role === 'assistant' ? '助手' : '用户'}：${String(item.content || '').slice(0, 4000)}`).join('\n\n');
  const output = await callLLM({
    system: plan
      ? '你是 IDE 中的规划 Agent。只分析工作区上下文并给出具体、可验证、按依赖排序的实施计划。不要声称已经修改文件，不要执行工具。明确风险、受影响文件和验证方式。'
      : '你是 IDE 中的代码问答助手。基于提供的工作区上下文准确回答。只读，不执行工具、不修改文件；信息不足时明确说明。',
    user: `${context ? `当前上下文：\n${String(context).slice(0, 24000)}\n\n` : ''}${historyText ? `本会话历史：\n${historyText}\n\n` : ''}用户请求：\n${message}`,
  }, settings, { dir, operation: plan ? 'Agent Plan' : 'Agent Ask', maxTokens: 4096, timeoutMs: 90000 });
  return { text: String(output), model: settings.model || '' };
});
ipcMain.handle('state:save', (_e, { dir, state }) => project.saveState(dir, state));
ipcMain.handle('state:read', (_e, dir) => project.readState(dir));
ipcMain.handle('workflow:get', (_e, { dir, recover }) => {
  try {
    const state = workflowStore.loadWorkflow(dir);
    if (recover && Object.values(state.stages || {}).includes('running')) {
      return workflowStore.dispatchWorkflow(dir, { type: 'INTERRUPT_RUNNING' }).state;
    }
    return state;
  } catch (e) { return { error: e.message, code: e.code || 'WORKFLOW_READ_FAILED' }; }
});
ipcMain.handle('workflow:command', (_e, { dir, command }) => {
  try {
    const result = workflowStore.dispatchWorkflow(dir, command);
    const jobId = result.state.currentJob && result.state.currentJob.id;
    if (jobId && command.type === 'STAGE_READY') jobs.finish(jobId, 'passed');
    if (jobId && command.type === 'FAIL_STAGE') jobs.finish(jobId, 'failed');
    return result;
  }
  catch (e) { return { error: e.message, code: e.code || 'WORKFLOW_COMMAND_FAILED' }; }
});
ipcMain.handle('job:get', (_e, jobId) => jobs.get(jobId));
ipcMain.handle('job:list', () => jobs.list());
ipcMain.handle('job:cancel', (_e, { dir, jobId, stageId }) => {
  try {
    const cancelled = jobs.cancel(jobId);
    const state = workflowStore.dispatchWorkflow(dir, { type: 'CANCEL_STAGE', stageId }).state;
    return { cancelled, state };
  } catch (e) { return { error: e.message, code: e.code || 'JOB_CANCEL_FAILED' }; }
});
ipcMain.handle('spec:read', (_e, dir) => project.readSpec(dir));
ipcMain.handle('requirement:read', (_e, dir) => specQuality.migrateRequirement(project.readRequirement(dir), project.readState(dir)?.reqText || ''));
ipcMain.handle('requirement:save', (_e, { dir, requirement }) => {
  const previous = project.readRequirement(dir);
  const asset = specQuality.migrateRequirement(requirement);
  asset.revision = Number((project.readRequirement(dir)?.revision || 0) + 1);
  const analysis = specQuality.analyzeRequirement(asset);
  project.writeRequirement(dir, asset);
  project.saveJson(dir, 'requirement-quality', analysis);
  const impact = specQuality.diffRequirement(previous, asset);
  project.saveJson(dir, 'requirement-change-impact', { ...impact, at: new Date().toISOString(), fromRevision: previous?.revision || 0, toRevision: asset.revision });
  return { asset, analysis, impact };
});
ipcMain.handle('requirement:clarify', async (_e, { dir, requirement }) => {
  const asset = specQuality.migrateRequirement(requirement);
  const deterministic = specQuality.buildClarifications(asset);
  let ai = [];
  const startedAt = Date.now();
  let aiError = null;
  try { ai = await clarifyRequirement(asset, undefined, { dir, stageId: 1 }); } catch (error) { aiError = error.message || String(error); }
  const settings = readSettings();
  const seen = new Set(asset.clarifications.map((item) => item.question));
  const additions = [...deterministic, ...ai.map((item) => ({ id: `CL-AI-${require('crypto').createHash('sha1').update(String(item.question || '')).digest('hex').slice(0, 8)}`, topic: String(item.topic || '需求'), question: String(item.question || ''), answer: '', options: Array.isArray(item.options) ? [...new Set(item.options.map((option) => String(option || '').trim()).filter(Boolean))].slice(0, 4) : [], severity: ['blocker', 'warning', 'info'].includes(item.severity) ? item.severity : 'warning', status: 'open' }))].filter((item) => item.question && !seen.has(item.question) && seen.add(item.question));
  asset.clarifications = [...asset.clarifications, ...additions];
  asset.revision = Number((project.readRequirement(dir)?.revision || asset.revision || 0) + 1);
  project.writeRequirement(dir, asset);
  const diagnostics = { mode: aiError ? 'rules-fallback' : 'ai+rules', aiOk: !aiError, model: settings.model || null, provider: settings.provider || null, durationMs: Date.now() - startedAt, error: aiError, aiItems: ai.length, ruleItems: deterministic.length };
  project.saveJson(dir, 'requirement-clarification-run', { ...diagnostics, at: new Date().toISOString() });
  return { asset, analysis: specQuality.analyzeRequirement(asset), added: additions.length, diagnostics };
});
ipcMain.handle('spec:validate', (_e, { spec }) => specQuality.validateSpec(spec));
ipcMain.handle('migration:preview', (_e, dir) => specQuality.migrationPreview(project.readRequirement(dir), project.readSpec(dir), project.readState(dir)?.reqText || ''));
ipcMain.handle('migration:apply', (_e, { dir, preview }) => {
  if (!preview || preview.version !== 1 || !preview.requirement || !preview.spec) return { error: '迁移预览格式无效' };
  const requirement = specQuality.migrateRequirement(preview.requirement);
  requirement.revision = Number((project.readRequirement(dir)?.revision || 0) + 1);
  const quality = specQuality.validateSpec(preview.spec);
  preview.spec.meta = { ...(preview.spec.meta || {}), migratedAt: new Date().toISOString(), quality };
  project.writeRequirement(dir, requirement);
  project.writeSpec(dir, preview.spec);
  project.saveJson(dir, 'requirement-quality', specQuality.analyzeRequirement(requirement));
  project.saveJson(dir, 'spec-quality', quality);
  project.saveJson(dir, 'migration-report', { appliedAt: new Date().toISOString(), changes: preview.changes, warnings: preview.warnings });
  return { requirement, spec: preview.spec, requirementQuality: specQuality.analyzeRequirement(requirement), specQuality: quality };
});
// 規格編輯落盤:保留 meta,並依當前 spec 重算複雜度
ipcMain.handle('spec:save', (_e, { dir, spec }) => {
  try {
    const old = project.readSpec(dir);
    spec.meta = Object.assign({}, old && old.meta, spec.meta);
    spec.meta.complexity = assessComplexity(spec);
    const quality = specQuality.validateSpec(spec);
    spec.meta.quality = quality;
    spec.meta.changeImpact = specQuality.diffArtifacts(old, spec);
    project.saveJson(dir, 'spec-quality', quality);
    return project.writeSpec(dir, spec);
  } catch (e) { return { error: e.message }; }
});

// LLM:需求 → spec.json(寫入 .taskflow/spec.json);失敗返回 { error },避免 IPC 前綴洩漏
ipcMain.handle('llm:spec', async (_e, { dir, requirement, jobId }) => {
  try {
    const spec = await generateSpec(requirement, undefined, await jobContext(jobId, dir, 2));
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
ipcMain.handle('llm:code', async (_e, { dir, jobId }) => {
  try { return await engine.generateCode(dir, await jobContext(jobId, dir, 4)); } catch (e) { return { error: e.message, code: e.code }; }
});

// docs/ 文檔落盤
ipcMain.handle('docs:write', (_e, { dir, name, md }) => project.writeDocs(dir, name, md));

// 本機預覽:安裝依賴 → 啟動伺服器 → 開預覽視窗;失敗返回 { error }
ipcMain.handle('preview:start', async (_e, dir) => {
  try { return await startPreview(dir); } catch (e) { return { error: e.message }; }
});
ipcMain.handle('preview:stop', () => stopPreview());

// 在系統默認編輯器打開文件
ipcMain.handle('file:open-external', (_e, { dir, rel }) => {
  let fp;
  try { fp = project.resolveIn(dir, rel); } catch { return '非法路徑'; }
  return shell.openPath(fp);
});

// 階段 3:规格 → OpenPencil 原生设计；不生成 HTML/CSS/JS。
ipcMain.handle('openpencil:generate', async (_e, { dir, jobId }) => {
  try {
    return await openpencil.generateDesign(dir, undefined, await jobContext(jobId, dir, 3), { resourcesPath: process.resourcesPath });
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('openpencil:read-state', (_e, dir) => openpencil.readDesignState(dir));
ipcMain.handle('ui:serve', async (_e, dir) => {
  try { return { url: await serveUI(dir) }; } catch (e) { return { error: e.message }; }
});
ipcMain.handle('ui:save-tweaks', (_e, { dir, tweaks }) => { project.saveTweaks(dir, tweaks); });
ipcMain.handle('openpencil:status', async () => openpencil.status({ resourcesPath: process.resourcesPath }));
ipcMain.handle('openpencil:import-preview', async (_e, dir) => {
  try {
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'tool_execution_start', toolName: 'OpenPencil：导入可编辑设计' });
    return await openpencil.importPreview(dir, {
      onOutput: (text) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'llm_output', operation: 'OpenPencil CLI', text: String(text).slice(0, 4000), truncated: String(text).length > 4000 }); },
    }, { resourcesPath: process.resourcesPath });
  } catch (error) { return { error: error.message }; }
});
ipcMain.handle('openpencil:analyze', async (_e, dir) => {
  try {
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'tool_execution_start', toolName: 'OpenPencil：设计质量检查' });
    return await openpencil.analyzeDesign(dir, {
      onOutput: (text) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'llm_output', operation: 'OpenPencil Quality', text: String(text).slice(0, 4000), truncated: String(text).length > 4000 }); },
    }, { resourcesPath: process.resourcesPath });
  } catch (error) { return { error: error.message }; }
});
ipcMain.handle('openpencil:modify', async (_e, { dir, instruction }) => {
  try {
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'tool_execution_start', toolName: 'OpenPencil Design Agent' });
    return await openpencil.modifyDesign(dir, instruction, undefined, {
      dir, stageId: 3,
      onOutput: (text) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'llm_output', operation: 'OpenPencil Agent', text: String(text).slice(0, 4000), truncated: String(text).length > 4000 }); },
    }, { resourcesPath: process.resourcesPath });
  } catch (error) { return { error: error.message }; }
});
ipcMain.handle('change:save', (_e, { dir, list }) => { project.saveChangeRequests(dir, list); });
ipcMain.handle('change:read', (_e, dir) => project.readChangeRequests(dir));
ipcMain.handle('json:save', (_e, { dir, name, data }) => { project.saveJson(dir, name, data); });
ipcMain.handle('json:read', (_e, { dir, name }) => project.readJson(dir, name));
ipcMain.handle('webview-preload', () => path.join(__dirname, 'webview-preload.js'));

// 階段 5:生成測試 → 執行;階段 6:代碼審查
ipcMain.handle('llm:tests', async (_e, { dir, jobId }) => {
  try {
    const spec = project.readSpec(dir);
    if (!spec) throw new Error('缺少規格 — 請先完成規格確認');
    const out = await engine.generateTests(dir, spec, await jobContext(jobId, dir, 5));
    if (out && out.direct === true) return { written: out.written, adapter: out.adapter };
    const files = (out && out.files) || out;
    if (!files || typeof files !== 'object' || !Object.keys(files).length) throw new Error('测试生成返回零文件，未创建 tests/');
    project.writeTests(dir, files);
    const written = Object.keys(files).filter((name) => {
      const rel = String(name).replace(/^tests[\\/]/, '');
      try { return fs.existsSync(project.resolveIn(path.join(dir, 'tests'), rel)); } catch { return false; }
    });
    if (!written.length) throw new Error('测试文件写入失败：请检查生成文件名与项目目录权限');
    return { written };
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('test:run', async (_e, payload) => {
  try {
    const { dir, jobId } = typeof payload === 'string' ? { dir: payload, jobId: null } : payload;
    const ctx = await jobContext(jobId, dir, 5);
    const spec = project.readSpec(dir);
    const testData = project.readJson(dir, 'test-data');
    ctx.sandbox = testData && testData.execution ? testData.execution : { mode: 'prefer' };
    const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
    const prepared = await prepareTestEnvironment(dir, stack, { ...ctx, onOutput: logToUI });
    const report = await runTests(dir, 90000, stack, { ...ctx, adapter: prepared.adapter });
    project.saveJson(dir, 'test-report', report);
    const reportDir = path.join(dir, '.taskflow');
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, 'test.junit.xml'), testJUnit(report));
    fs.writeFileSync(path.join(reportDir, 'test.sarif'), JSON.stringify(testSarif(report), null, 2));
    return report;
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('browser:smoke', async (_e, { dir, jobId, headless = true }) => {
  try {
    const spec = project.readSpec(dir);
    const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
    const ctx = await jobContext(jobId, dir, 5);
    ctx.runtimeAdapter = detectTestAdapter(dir, stack);
    ctx.headless = headless;
    ctx.onEvent = (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); };
    return await runBrowserSmoke(dir, stack, ctx);
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('browser:agent-start', async (_e, { dir, jobId, headless = true }) => {
  try {
    const spec = project.readSpec(dir);
    const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
    const ctx = await jobContext(jobId, dir, 5);
    ctx.runtimeAdapter = detectTestAdapter(dir, stack);
    ctx.headless = headless;
    ctx.onEvent = (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); };
    return await browserAgents.start(dir, stack, ctx);
  } catch (e) { return { error: e.message, code: e.code || 'BROWSER_AGENT_START_FAILED' }; }
});
ipcMain.handle('browser:chrome-connect', async (_e, { dir, endpoint, baseUrl }) => {
  try {
    const ctx = { onEvent: (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); } };
    return await browserAgents.connectChrome(dir, endpoint, baseUrl, ctx);
  } catch (e) { return { error: e.message, code: e.code || 'CHROME_CONNECT_FAILED' }; }
});
ipcMain.handle('browser:agent-tool', async (_e, { sessionId, tool, args }) => {
  try { return await browserAgents.tool(sessionId, tool, args || {}); }
  catch (e) { return { error: e.message, code: e.code || 'BROWSER_AGENT_TOOL_FAILED' }; }
});
ipcMain.handle('browser:agent-stop', async (_e, sessionId) => {
  try { return await browserAgents.stop(sessionId); }
  catch (e) { return { error: e.message, code: e.code || 'BROWSER_AGENT_STOP_FAILED' }; }
});
ipcMain.handle('browser:agent-control', async (_e, { sessionId, action }) => {
  try { return browserAgents.control(sessionId, action); }
  catch (e) { return { error: e.message, code: e.code || 'BROWSER_AGENT_CONTROL_FAILED' }; }
});
ipcMain.handle('e2e:generate', async (_e, dir) => {
  try {
    const spec = project.readSpec(dir);
    if (!spec) throw new Error('缺少规格，无法生成 E2E 场景');
    return generateE2EPlan(dir, spec);
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('e2e:run', async (_e, { dir, jobId, plan, onlyScenarioIds, headless = true }) => {
  try {
    const spec = project.readSpec(dir);
    const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
    const ctx = await jobContext(jobId, dir, 5);
    ctx.runtimeAdapter = detectTestAdapter(dir, stack);
    ctx.headless = headless;
    ctx.onlyScenarioIds = onlyScenarioIds;
    ctx.onEvent = (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); };
    return await runE2E(dir, stack, spec, plan || generateE2EPlan(dir, spec), ctx);
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('contract:http', async (_e, { dir, jobId }) => {
  try {
    const spec = project.readSpec(dir);
    if (!spec) throw new Error('缺少規格 — 請先完成規格確認');
    const stack = resolveStack(spec.techStack && spec.techStack.selected);
    const testData = project.readJson(dir, 'test-data');
    const retryConfig = testData && testData.contract && testData.contract.retries;
    const execution = testData && testData.execution;
    const context = { ...await jobContext(jobId, dir, 5), actors: testData && testData.auth && testData.auth.actors, sandbox: execution && execution.http ? execution : undefined, runtimeAdapter: detectTestAdapter(dir, stack) };
    const report = await runWithRetries(() => runHttpContract(dir, spec, stack, context), retryConfig == null ? 1 : retryConfig);
    const at = new Date().toISOString();
    const history = saveHistory(dir, report);
    project.saveJson(dir, 'http-contract-report', { ...report, at });
    fs.writeFileSync(path.join(dir, '.taskflow', 'http-contract.junit.xml'), contractJUnit(report));
    fs.writeFileSync(path.join(dir, '.taskflow', 'http-contract.sarif'), JSON.stringify(contractSarif(report), null, 2));
    return { ...report, history };
  } catch (e) { return { error: e.message, code: e.code }; }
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
    .filter((f) => extRe.test(f) && !f.includes('ui-preview') && !f.includes('node_modules')
      && !agentSecurity.isSensitivePath(f) && !agentSecurity.isProtectedPath(f))
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
    .slice(0, 50)
    .map((f) => { try { return { path: f, content: project.readFile(dir, f).slice(0, 4000) }; } catch { return null; } })
    .filter(Boolean);
  return { spec, files };
}

function reviewBatches(files) {
  const groups = { auth: [], backend: [], frontend: [], tests: [], config: [] };
  for (const file of files) {
    const name = file.path.toLowerCase();
    const key = /auth|session|user|permission|middleware/.test(name) ? 'auth'
      : /test|spec/.test(name) ? 'tests'
        : /public|html|css|client|frontend/.test(name) ? 'frontend'
          : /package\.json|config|env|ya?ml/.test(name) ? 'config' : 'backend';
    groups[key].push(file);
  }
  return Object.entries(groups).filter(([, list]) => list.length).flatMap(([domain, list]) => {
    const chunks = [];
    for (let index = 0; index < list.length; index += 10) chunks.push({ domain, files: list.slice(index, index + 10) });
    return chunks;
  });
}

async function reviewRegression(dir, spec, stack, context, rerun) {
  if (!rerun) return { regression: reviewService.regressionFromReports(project.readJson(dir, 'test-report'), project.readJson(dir, 'http-contract-report'), project.readState(dir)?.browserTest), reports: null };
  let test;
  try { test = await runTests(dir, 90000, stack, context); }
  catch (error) { test = { ok: false, pass: 0, fail: 1, code: null, issues: [error.message], output: '' }; }
  project.saveJson(dir, 'test-report', test);
  let contract;
  try { contract = await runHttpContract(dir, spec, stack, context); }
  catch (error) { contract = { pass: 0, fail: 1, results: [], issues: [error.message] }; }
  project.saveJson(dir, 'http-contract-report', { ...contract, at: new Date().toISOString() });
  let browser;
  try {
    const plan = generateE2EPlan(dir, spec);
    browser = await runE2E(dir, stack, spec, plan, { ...context, headless: true });
  } catch (error) { browser = { ok: false, total: 0, pass: 0, fail: 1, quality: { ok: false, issues: [error.message] }, results: [] }; }
  const state = project.readState(dir) || {};
  project.saveState(dir, { ...state, testReal: test, contractTest: contract, browserTest: browser });
  return { regression: reviewService.regressionFromReports(test, contract, browser), reports: { test, contract, browser } };
}

async function executeReview(dir, jobId, options = {}) {
  const startedAt = new Date().toISOString();
  const { spec, files } = reviewInput(dir);
  const stack = resolveStack(spec && spec.techStack && spec.techStack.selected);
  const ctx = await jobContext(jobId, dir, 6);
  ctx.runtimeAdapter = detectTestAdapter(dir, stack);
  const aiFindings = [];
  for (const batch of reviewBatches(files)) {
    const result = await engine.reviewCode(dir, batch.files, { ...spec, reviewDomain: batch.domain }, ctx);
    aiFindings.push(...result.map((item) => ({ ...item, category: item.category || batch.domain })));
  }
  const staticResult = staticCheck(dir, stack);
  const securityFindings = reviewService.scanSecurity(dir);
  let dependencyFindings = reviewService.scanDependencies(dir);
  if (fs.existsSync(path.join(dir, 'package-lock.json'))) {
    try {
      const audit = await require('./infrastructure/runner').runCommand({ cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['audit', '--json', '--omit=dev'], cwd: dir, timeoutMs: 30000, signal: ctx.signal, registerCleanup: ctx.registerCleanup, maxOutputBytes: 1000000 });
      const parsed = JSON.parse(audit.output || '{}');
      dependencyFindings = reviewService.dedupe([...dependencyFindings, ...reviewService.dependencyAuditFindings(parsed)]);
    } catch (error) {
      dependencyFindings.push({ source: 'dependency', ruleId: 'npm-audit-unavailable', severity: 'low', category: 'dependencies', file: 'package-lock.json', line: '', desc: `依赖漏洞数据库检查不可用：${error.message}`, evidence: '' });
    }
  }
  const regressionRun = await reviewRegression(dir, spec, stack, ctx, options.rerunRegression === true);
  const report = reviewService.buildReport({ staticResult, aiFindings, securityFindings, dependencyFindings, regression: regressionRun.regression, startedAt, files });
  if (regressionRun.reports) report.verificationReports = regressionRun.reports;
  reviewService.saveReviewReport(dir, report);
  return report;
}

async function reviewRepairTargets(dir, relativePaths) {
  const selected = new Set((relativePaths || []).filter(Boolean));
  const { spec, files } = reviewInput(dir);
  const targetFiles = files.filter((file) => selected.has(file.path));
  const ctx = await jobContext(null, dir, 6);
  const aiFindings = [];
  for (const batch of reviewBatches(targetFiles)) {
    const result = await engine.reviewCode(dir, batch.files, { ...spec, reviewDomain: batch.domain, reviewMode: 'repair-verification' }, ctx);
    aiFindings.push(...result.map((item) => ({ ...item, category: item.category || batch.domain })));
  }
  const securityFindings = reviewService.scanSecurity(dir).filter((item) => selected.has(item.file));
  const dependencyFindings = selected.has('package.json') || selected.has('package-lock.json') ? reviewService.scanDependencies(dir) : [];
  return reviewService.dedupe([...reviewService.normalizeAIFindings(aiFindings, targetFiles), ...securityFindings, ...dependencyFindings]);
}

ipcMain.handle('fix:with-output', async (_e, { dir, output, jobId }) => {
  try {
    project.saveJson(dir, 'test-fix', { output });
    return await engine.fix(dir, 'test', output, await jobContext(jobId, dir, 5));
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('llm:review', async (_e, { dir, jobId }) => {
  try {
    return await executeReview(dir, jobId);
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('fix:with-findings', async (_e, { dir, findings }) => {
  const repairStartedAt = new Date().toISOString();
  try {
    const requested = Array.isArray(findings) ? findings.filter(Boolean) : [];
    if (!requested.length) return { written: [], resolved: 0, stillOpen: [], findings: [], batches: [], errors: [] };
    project.saveJson(dir, 'review-fix', { findings: requested });
    const planned = engine.repairStrategy().endsWith('batches')
      ? planRepairBatches(requested, 4)
      : [{ id: 'repair-1', category: 'project', file: '(workspace)', findings: requested }];
    const maxBatches = 12;
    const batches = planned.slice(0, maxBatches);
    const written = new Set();
    const batchResults = [];
    const latestByFile = new Map();
    for (const finding of requested) latestByFile.set(finding.file, [...(latestByFile.get(finding.file) || []), finding]);
    const stack = resolveStack(project.readSpec(dir)?.techStack?.selected);
    const validationContext = await jobContext(null, dir, 6);
    validationContext.runtimeAdapter = detectTestAdapter(dir, stack);
    let baselineStaticErrors = (staticCheck(dir, stack).errors || []).length;
    let baselineTestFail = Number(project.readJson(dir, 'test-report')?.fail);
    if (!Number.isFinite(baselineTestFail)) {
      try { baselineTestFail = Number((await runTests(dir, 90000, stack, validationContext)).fail) || 0; }
      catch { baselineTestFail = Number.MAX_SAFE_INTEGER; }
    }
    let noProgress = 0;
    for (let index = 0; index < batches.length; index += 1) {
      const batch = batches[index];
      const currentForFile = latestByFile.get(batch.file) || [];
      const activeFindings = batch.findings.filter((item) => currentForFile.some((candidate) => sameRootCause(item, candidate)));
      if (!activeFindings.length) {
        batchResults.push({ id: batch.id, file: batch.file, category: batch.category, issueCount: batch.findings.length, ok: true, status: 'skipped', reason: '前一批修复已消除该根因' });
        if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'review_repair_batch', status: 'skipped', index: index + 1, total: batches.length, file: batch.file, category: batch.category, issueCount: batch.findings.length, reason: '前一批修复已消除该根因' });
        continue;
      }
      const checkpoint = reviewService.createReviewCheckpoint(dir);
      const allowedFiles = [...new Set(activeFindings.map((finding) => finding.file).filter(Boolean))];
      if (activeFindings.some((finding) => finding.source === 'dependency' || finding.category === 'dependencies')) allowedFiles.push('package.json', 'package-lock.json', 'npm-shrinkwrap.json');
      if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'review_repair_batch', status: 'running', index: index + 1, total: batches.length, file: batch.file, category: batch.category, issueCount: batch.findings.length });
      try {
        const result = await engine.fix(dir, 'review', activeFindings);
        const changed = Array.isArray(result?.written) ? result.written : [];
        reviewService.enforceReviewScope(dir, checkpoint, allowedFiles);
        const budget = reviewService.reviewChangeBudget(dir, checkpoint, allowedFiles, { maxFiles: 3, maxChangedLines: 400 });
        if (!changed.length) throw new Error('Agent 未产生文件修改');
        if (!budget.ok) throw new Error(`修改超出预算：${budget.changedFiles.length}/${budget.maxFiles} 文件，${budget.changedLines}/${budget.maxChangedLines} 行`);
        const staticResult = staticCheck(dir, stack);
        const staticErrors = (staticResult.errors || []).length;
        let testResult;
        try { testResult = await runTests(dir, 90000, stack, validationContext); }
        catch (error) { testResult = { ok: false, fail: baselineTestFail + 1, issues: [error.message] }; }
        const testFail = Number(testResult.fail) || 0;
        const localAfter = await reviewRepairTargets(dir, allowedFiles);
        const assessment = assessBatchConvergence(activeFindings, localAfter, { baselineFindings: currentForFile, staticOk: staticErrors <= baselineStaticErrors, testsOk: testFail <= baselineTestFail });
        if (!assessment.ok) throw new Error(`收敛验证失败：${assessment.reason}`);
        for (const file of changed) written.add(file);
        latestByFile.set(batch.file, localAfter.filter((item) => item.file === batch.file));
        baselineStaticErrors = staticErrors;
        baselineTestFail = Math.min(baselineTestFail, testFail);
        noProgress = 0;
        batchResults.push({ id: batch.id, file: batch.file, category: batch.category, issueCount: activeFindings.length, ok: true, status: 'resolved', remaining: assessment.stillOpen.length, changedLines: budget.changedLines, changedFiles: budget.changedFiles });
        if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'review_repair_batch', status: 'completed', index: index + 1, total: batches.length, file: batch.file, category: batch.category, issueCount: batch.findings.length, changedLines: budget.changedLines, changedFiles: budget.changedFiles });
      } catch (error) {
        const restored = reviewService.restoreReviewCheckpoint(dir, checkpoint);
        noProgress += 1;
        batchResults.push({ id: batch.id, file: batch.file, category: batch.category, issueCount: activeFindings.length, ok: false, status: 'rolled_back', error: error.message, restored });
        if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'review_repair_batch', status: 'failed', index: index + 1, total: batches.length, file: batch.file, category: batch.category, issueCount: batch.findings.length, error: error.message });
        if (noProgress >= 2) {
          for (const [offset, pending] of batches.slice(index + 1).entries()) {
            batchResults.push({ id: pending.id, file: pending.file, category: pending.category, issueCount: pending.findings.length, ok: false, status: 'stopped', error: '连续 2 批未收敛，已停止自动修改' });
            if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'review_repair_batch', status: 'stopped', index: index + 2 + offset, total: batches.length, file: pending.file, category: pending.category, issueCount: pending.findings.length, error: '连续 2 批未收敛，已停止自动修改' });
          }
          break;
        }
      }
    }
    const report = await executeReview(dir, null, { rerunRegression: true });
    const after = report.findings;
    // 回驗:整包重生成後行號會漂移,故以「同檔 + 描述語意相似」判定(不採信行號)
    const stillOpen = remainingFindings(requested, after);
    const errors = batchResults.filter((batch) => !batch.ok);
    const result = { written: [...written], resolved: requested.length - stillOpen.length, stillOpen, findings: after, report, batches: batchResults, errors, limited: planned.length > maxBatches, plannedBatches: planned.length, maxBatches };
    const audit = buildRepairAudit({ ...result, total: requested.length, startedAt: repairStartedAt, completedAt: new Date().toISOString() });
    project.saveJson(dir, 'review-repair-report', audit);
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', { type: 'review_repair_complete', outcome: audit.outcome, ...audit.summary, durationMs: audit.durationMs });
    return { ...result, audit };
  } catch (e) { return { error: e.message }; }
});

// 設定(API key 等)
ipcMain.handle('settings:get', () => readSettings());
ipcMain.handle('settings:get-provider-key', (_e, provider) => ({ apiKey: readProviderApiKey(provider) }));
ipcMain.handle('settings:set', (_e, s) => {
  try {
    const result = writeSettings(s);
    if (s.theme === 'dark' || s.theme === 'light') {
      nativeTheme.themeSource = s.theme;
      if (win && !win.isDestroyed()) win.setBackgroundColor(s.theme === 'light' ? '#f3f3f3' : '#1a1a1a');
    }
    return result;
  } catch (error) { return { error: error.message, code: error.code || 'SETTINGS_WRITE_FAILED' }; }
});
ipcMain.handle('settings:test', async (_e, settings) => {
  const startedAt = Date.now();
  try {
    const supportsVision = resolveCapabilities(settings.provider, settings.model).supportsVision;
    const images = supportsVision ? ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='] : undefined;
    const output = await callLLM({ system: '只回答 OK。', user: supportsVision ? '视觉连接测试：确认你能接收这张图片。' : '连接测试' }, settings, { operation: '连接测试', maxTokens: 16, timeoutMs: 20000, images });
    markModelValidated(settings);
    return { ok: true, durationMs: Date.now() - startedAt, model: settings.model, output: String(output).slice(0, 80) };
  } catch (error) { return { ok: false, durationMs: Date.now() - startedAt, model: settings.model, error: error.message }; }
});

// token 用量(成本計量)
ipcMain.handle('usage:get', () => getUsage());
ipcMain.handle('usage:reset', () => resetUsage());
ipcMain.handle('diagnostics:get', (_e, dir) => ({ recent: diagnostics.tail(30), interrupted: Object.values(workflowStore.loadWorkflow(dir).stages || {}).includes('interrupted') }));
ipcMain.handle('diagnostics:export', async (_e, dir) => {
  try {
    const result = await dialog.showSaveDialog(win, { title: '导出 TaskFlow 诊断包', defaultPath: `taskflow-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.writeFileSync(result.filePath, JSON.stringify(diagnostics.createBundle(dir), null, 2));
    return { canceled: false, path: result.filePath };
  } catch (error) { return { error: error.message, code: 'DIAGNOSTICS_EXPORT_FAILED' }; }
});
ipcMain.handle('prompt:list', (_e, dir) => project.listPrompts(dir));
ipcMain.handle('prompt:read', (_e, { dir, id }) => project.readPrompt(dir, id));
ipcMain.handle('insights:versions', (_e, dir) => insights.versions(dir));
ipcMain.handle('insights:snapshot', (_e, { dir, id }) => insights.snapshot(dir, id));
ipcMain.handle('insights:rollback', (_e, { dir, id }) => {
  const result = insights.rollback(dir, id, project);
  if (result.type === 'requirement') project.saveJson(dir, 'requirement-quality', specQuality.analyzeRequirement(result.restored));
  else project.saveJson(dir, 'spec-quality', specQuality.validateSpec(result.restored));
  try { workflowStore.dispatchWorkflow(dir, { type: 'REVERT_TO_STAGE', stageId: result.type === 'requirement' ? 1 : 2 }); } catch {}
  return result;
});
ipcMain.handle('insights:trends', (_e, dir) => insights.trends(dir));
ipcMain.handle('git:summary', (_e, dir) => gitCenter.summary(dir));
ipcMain.handle('git:init', (_e, { dir, branch }) => gitCenter.initialize(dir, branch));
ipcMain.handle('git:diff', (_e, { dir, rel, staged }) => gitCenter.diff(dir, rel, staged));
ipcMain.handle('git:checkpoint', (_e, dir) => gitCenter.checkpoint(dir));
ipcMain.handle('git:mutate', (_e, payload) => gitCenter.mutate(payload.dir, payload.action, payload.rel, payload.message));
ipcMain.handle('delivery:get', (_e, dir) => ({ policy: delivery.getPolicy(dir), evaluation: delivery.evaluate(dir) }));
ipcMain.handle('delivery:set-policy', (_e, { dir, id }) => ({ policy: delivery.savePolicy(dir, id), evaluation: delivery.evaluate(dir) }));
ipcMain.handle('delivery:ci-preview', (_e, dir) => delivery.previewCI(dir));
ipcMain.handle('delivery:ci-apply', (_e, { dir, sha256 }) => delivery.applyCI(dir, sha256));
ipcMain.handle('backup:export', async (_e, dir) => {
  const result = await dialog.showSaveDialog(win, { title: '导出 TaskFlow 工作区备份', defaultPath: `${path.basename(dir)}-${new Date().toISOString().slice(0, 10)}.taskflow-backup`, filters: [{ name: 'TaskFlow Backup', extensions: ['taskflow-backup'] }] });
  if (result.canceled || !result.filePath) return { canceled: true };
  const backup = workspaceBackup.create(dir); fs.writeFileSync(result.filePath, backup.buffer); return { canceled: false, path: result.filePath, manifest: backup.manifest };
});
ipcMain.handle('backup:inspect', async () => {
  const result = await dialog.showOpenDialog(win, { title: '选择 TaskFlow 工作区备份', properties: ['openFile'], filters: [{ name: 'TaskFlow Backup', extensions: ['taskflow-backup'] }] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const inspected = workspaceBackup.inspectBuffer(fs.readFileSync(result.filePaths[0])); const id = require('crypto').randomUUID(); restorePreviews.set(id, { archive: inspected.archive, expiresAt: Date.now() + 10 * 60 * 1000 }); return { canceled: false, id, preview: inspected.preview };
});
ipcMain.handle('backup:restore', (_e, { dir, id }) => { const cached = restorePreviews.get(id); if (!cached || cached.expiresAt < Date.now()) throw new Error('恢复预览已过期，请重新选择备份'); restorePreviews.delete(id); return workspaceBackup.restore(dir, cached.archive); });
ipcMain.handle('template:list', () => templateLibrary.list(path.join(app.getPath('userData'), 'templates')));
ipcMain.handle('template:create', (_e, { dir, name, description }) => templateLibrary.create(path.join(app.getPath('userData'), 'templates'), dir, name, description));
ipcMain.handle('template:choose-target', async (_e, id) => { const selected = await dialog.showOpenDialog(win, { title: '选择空工作区以应用模板', properties: ['openDirectory', 'createDirectory'] }); if (selected.canceled || !selected.filePaths[0]) return { canceled: true }; const dir = selected.filePaths[0]; return { canceled: false, dir, preview: templateLibrary.preview(path.join(app.getPath('userData'), 'templates'), id, dir) }; });
ipcMain.handle('template:apply', (_e, { id, dir, token }) => { const result = templateLibrary.apply(path.join(app.getPath('userData'), 'templates'), id, dir, token); project.openProject(dir); return { ...result, dir }; });
ipcMain.handle('template:remove', (_e, id) => templateLibrary.remove(path.join(app.getPath('userData'), 'templates'), id));
ipcMain.handle('stack:list', () => stackRegistry.listStacks());
ipcMain.handle('stack:save', (_e, adapter) => stackRegistry.saveAdapter(adapter));
ipcMain.handle('stack:remove', (_e, id) => stackRegistry.removeAdapter(id));
ipcMain.handle('audit:preview', (_e, dir) => auditBundle.preview(dir));
ipcMain.handle('audit:create', (_e, { dir, token }) => auditBundle.create(dir, token));
ipcMain.handle('extension:list', () => extensions.list());
ipcMain.handle('extension:register', (_e, manifest) => extensions.register(manifest));
ipcMain.handle('extension:remove', (_e, id) => extensions.remove(id));
ipcMain.handle('extension:marketplace-list', () => extensionMarketplace.list());
ipcMain.handle('extension:marketplace-search', (_e, options) => extensionMarketplace.search(options));
ipcMain.handle('extension:marketplace-detail', (_e, options) => extensionMarketplace.detail(options.namespace, options.name, options.version));
ipcMain.handle('extension:marketplace-install', (_e, options) => extensionMarketplace.install(options.namespace, options.name, options.version));
ipcMain.handle('extension:marketplace-remove', (_e, options) => extensionMarketplace.remove(options.namespace, options.name));
ipcMain.handle('extension:marketplace-enable', (_e, options) => extensionMarketplace.setEnabled(options.namespace, options.name, options.enabled));
ipcMain.handle('extension:runtime-catalog', () => extensionMarketplace.runtimeCatalog());
ipcMain.handle('extension:install-local', async () => {
  const selected = await dialog.showOpenDialog(win, {
    title: '安装 TaskFlow 扩展清单',
    buttonLabel: '安装扩展',
    properties: ['openFile'],
    filters: [{ name: 'TaskFlow Extension Manifest', extensions: ['json', 'taskflow-extension'] }],
  });
  if (selected.canceled || !selected.filePaths[0]) return { canceled: true };
  const file = selected.filePaths[0];
  const stat = fs.statSync(file);
  if (stat.size > 64 * 1024) throw new Error('扩展清单不能超过 64KB');
  const manifest = extensions.register(JSON.parse(fs.readFileSync(file, 'utf8')));
  return { canceled: false, manifest };
});
ipcMain.handle('health:get', async (_e, dir) => {
  const pi = resolvePiRuntime({ resourcesPath: process.resourcesPath });
  const op = await openpencil.status({ resourcesPath: process.resourcesPath });
  let browserPath = ''; try { browserPath = require('playwright').chromium.executablePath(); } catch {}
  const settings = readSettings();
  return health.inspect({ dir, userData: app.getPath('userData'), agentHarnessAvailable: true, agentHarnessDetail: `${agentSdkPackage.name} ${agentSdkPackage.version}`, piAvailable: pi.source === 'path' || fs.existsSync(pi.bin), piDetail: pi.source, openPencilAvailable: op.available, openPencilDetail: op.available ? `CLI ${op.version}` : op.error, browserAvailable: !!browserPath && fs.existsSync(browserPath), browserDetail: browserPath ? path.basename(browserPath) : '未安装', encryptionAvailable: canEncrypt(), modelConfigured: settings.modelReady === true, modelDetail: settings.modelReady ? `${settings.model}（已验证）` : `${settings.model || '未配置'}（未通过测试）`, jobs: jobs.list(), runtime: { app: app.getVersion(), electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome, platform: `${process.platform} ${process.arch}` } });
});
ipcMain.handle('retention:preview', (_e, { dir, policy }) => retention.preview(dir, policy));
ipcMain.handle('retention:apply', (_e, { dir, policy, token }) => retention.apply(dir, policy, token));
ipcMain.handle('retention:trash', (_e, dir) => retention.listTrash(dir));
ipcMain.handle('retention:restore', (_e, { dir, runId }) => retention.restore(dir, runId));

// 演示模式:開無 preload 的子視窗(window.taskflow 為空 → 走 mock 流程,無需 API key)
ipcMain.handle('demo:open', () => {
  const d = new BrowserWindow({
    width: 1280, height: 820, title: 'TaskFlow 演示(無需 API key)',
    backgroundColor: '#F7F8FA',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false },
  });
  d.loadFile(path.join(__dirname, 'build', 'index.html'));   // 無 preload → mock 模式
  d.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  d.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('file://')) event.preventDefault(); });
  d.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
});
