const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const { terminate, isolatedEnv } = require('../../infrastructure/runner');
const { startCommand } = require('./test-adapter');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, proc, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (proc.exitCode !== null) return false;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status > 0) return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

async function runBrowserSmoke(dir, stack, context = {}) {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(16).slice(2, 8)}`;
  const relativeRoot = path.join('.taskflow', 'test-runs', id);
  const runRoot = path.join(dir, relativeRoot);
  const screenshotDir = path.join(runRoot, 'screenshots');
  fs.mkdirSync(screenshotDir, { recursive: true });
  const temporaryData = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-browser-'));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const isPython = stack && stack.lang === 'python';
  const command = context.runtimeAdapter ? startCommand(context.runtimeAdapter, port)
    : isPython
    ? { cmd: process.platform === 'win32' ? 'python' : 'python3', args: ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(port)] }
    : { cmd: process.platform === 'win32' ? 'node.exe' : 'node', args: ['server.js'] };
  const proc = spawn(command.cmd, command.args, {
    cwd: dir,
    env: isolatedEnv({ PORT: String(port), NODE_ENV: 'test', DATABASE_PATH: path.join(temporaryData, 'browser.db') }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLogs = '';
  const collect = (chunk) => { serverLogs = (serverLogs + String(chunk)).slice(-12000); };
  proc.stdout.on('data', collect);
  proc.stderr.on('data', collect);
  const unregisterServer = context.registerCleanup ? context.registerCleanup(() => terminate(proc)) : () => {};
  let browser;
  const steps = [];
  const consoleEntries = [];
  const networkEntries = [];
  const emit = (event) => { if (context.onEvent) context.onEvent({ runId: id, ...event }); };
  const addStep = (name, ok, details = {}) => {
    const step = { at: new Date().toISOString(), name, ok, ...details };
    steps.push(step);
    emit({ type: 'browser_step', ...step });
    return step;
  };
  try {
    emit({ type: 'browser_run_start', baseUrl, headless: context.headless !== false });
    const started = await waitForHttp(baseUrl, proc);
    addStep('启动目标项目', started, { url: baseUrl, output: serverLogs.slice(-2000) });
    if (!started) throw new Error(proc.exitCode === null ? '目标项目启动超时' : `目标项目提前退出(code ${proc.exitCode})`);

    browser = await chromium.launch({ headless: context.headless !== false });
    const unregisterBrowser = context.registerCleanup ? context.registerCleanup(() => browser && browser.close().catch(() => {})) : () => {};
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      page.on('console', (message) => {
        const entry = { level: message.type(), text: message.text(), at: new Date().toISOString() };
        consoleEntries.push(entry);
        emit({ type: 'browser_console', ...entry });
      });
      page.on('response', (response) => {
        const entry = { method: response.request().method(), url: response.url(), status: response.status(), ok: response.status() < 500, at: new Date().toISOString() };
        networkEntries.push(entry);
        emit({ type: 'browser_network', ...entry });
      });
      const response = await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 20000 });
      const bodyText = (await page.locator('body').innerText()).trim();
      addStep('打开首页', !!response && response.status() < 500 && bodyText.length > 0, { url: page.url(), status: response && response.status(), title: await page.title(), bodyChars: bodyText.length });
      const screenshot = path.join(screenshotDir, 'homepage.png');
      await page.screenshot({ path: screenshot, fullPage: true });
      addStep('保存首页截图', fs.existsSync(screenshot), { path: path.relative(dir, screenshot) });
      const fatalConsole = consoleEntries.filter((entry) => entry.level === 'error');
      const fatalNetwork = networkEntries.filter((entry) => entry.status >= 500);
      addStep('浏览器错误检查', fatalConsole.length === 0 && fatalNetwork.length === 0, { consoleErrors: fatalConsole.length, serverErrors: fatalNetwork.length });
    } finally {
      await browser.close();
      browser = null;
      unregisterBrowser();
    }
    const issues = steps.filter((step) => !step.ok).map((step) => step.name);
    const summary = { runId: id, ok: issues.length === 0, baseUrl, headless: context.headless !== false, startedAt: steps[0] && steps[0].at, finishedAt: new Date().toISOString(), steps, issues, artifacts: { root: relativeRoot, screenshot: path.join(relativeRoot, 'screenshots', 'homepage.png') } };
    atomicJson(path.join(runRoot, 'summary.json'), summary);
    atomicJson(path.join(runRoot, 'console.json'), consoleEntries);
    atomicJson(path.join(runRoot, 'network.json'), networkEntries);
    fs.writeFileSync(path.join(runRoot, 'server.log'), serverLogs);
    emit({ type: 'browser_run_complete', ...summary });
    return summary;
  } catch (error) {
    addStep('浏览器运行', false, { error: error.message });
    const summary = { runId: id, ok: false, baseUrl, headless: context.headless !== false, finishedAt: new Date().toISOString(), steps, issues: [error.message], artifacts: { root: relativeRoot } };
    atomicJson(path.join(runRoot, 'summary.json'), summary);
    atomicJson(path.join(runRoot, 'console.json'), consoleEntries);
    atomicJson(path.join(runRoot, 'network.json'), networkEntries);
    fs.writeFileSync(path.join(runRoot, 'server.log'), serverLogs);
    emit({ type: 'browser_run_complete', ...summary });
    return summary;
  } finally {
    if (browser) await browser.close().catch(() => {});
    terminate(proc);
    unregisterServer();
    fs.rmSync(temporaryData, { recursive: true, force: true });
  }
}

module.exports = { runBrowserSmoke, freePort, waitForHttp };
