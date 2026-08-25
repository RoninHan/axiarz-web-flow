const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const { freePort, waitForHttp } = require('./browser-runner');
const { terminate, isolatedEnv } = require('../../infrastructure/runner');
const { startCommand } = require('./test-adapter');

function allowedUrl(baseUrl, target) {
  const base = new URL(baseUrl);
  const resolved = new URL(String(target || '/'), base);
  if (!['http:', 'https:'].includes(resolved.protocol) || resolved.origin !== base.origin) {
    const error = new Error(`浏览器 Agent 禁止访问项目外地址：${resolved.href}`);
    error.code = 'BROWSER_ORIGIN_DENIED';
    throw error;
  }
  return resolved.href;
}

function safeArtifactName(value) {
  return String(value || 'screenshot').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'screenshot';
}

function redactArgs(name, args = {}) {
  const sensitiveSelector = /password|token|secret|api[-_]?key/i.test(String(args.selector || ''));
  const redact = (value, key = '') => {
    if (/password|token|secret|api[-_]?key/i.test(key)) return '[REDACTED]';
    if (Array.isArray(value)) return value.map((item) => redact(item));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, redact(child, childKey)]));
    return value;
  };
  const safe = redact(args);
  if (name === 'fill' && sensitiveSelector && Object.prototype.hasOwnProperty.call(safe, 'value')) safe.value = '[REDACTED]';
  return safe;
}

function assertLoopbackUrl(value, label) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) throw new Error(`${label} 仅允许本机地址`);
  return url;
}

function isHighRiskAction(selector, label = '') {
  return /删除|刪除|付款|支付|购买|購買|提交订单|提交訂單|確認訂單|确认订单|注销|登出|退出登录|退出登入/i.test(`${selector || ''} ${label || ''}`);
}

class BrowserAgentManager {
  constructor(options = {}) {
    this.sessions = new Map();
    this.chromium = options.chromium || chromium;
  }

  async start(dir, stack, context = {}) {
    const sessionId = crypto.randomUUID();
    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const temporaryData = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-browser-agent-'));
    const runRoot = path.join(dir, '.taskflow', 'test-runs', sessionId);
    fs.mkdirSync(path.join(runRoot, 'screenshots'), { recursive: true });
    const isPython = stack && stack.lang === 'python';
    const command = context.runtimeAdapter ? startCommand(context.runtimeAdapter, port)
      : isPython
      ? { cmd: process.platform === 'win32' ? 'python' : 'python3', args: ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(port)] }
      : { cmd: process.platform === 'win32' ? 'node.exe' : 'node', args: ['server.js'] };
    const proc = spawn(command.cmd, command.args, { cwd: dir, env: isolatedEnv({ PORT: String(port), NODE_ENV: 'test', DATABASE_PATH: path.join(temporaryData, 'agent.db') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = '';
    const collect = (chunk) => { logs = (logs + String(chunk)).slice(-12000); };
    proc.stdout.on('data', collect);
    proc.stderr.on('data', collect);
    const ready = await waitForHttp(baseUrl, proc, 15000);
    if (!ready) {
      terminate(proc);
      fs.rmSync(temporaryData, { recursive: true, force: true });
      throw new Error(proc.exitCode === null ? '浏览器 Agent 等待项目启动超时' : `项目提前退出(code ${proc.exitCode})：${logs.slice(-500)}`);
    }
    let browser;
    try {
      browser = await this.chromium.launch({ headless: context.headless !== false });
      const browserContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await browserContext.tracing.start({ screenshots: true, snapshots: true, sources: true });
      await browserContext.route('**/*', async (route) => {
        const url = route.request().url();
        if (/^(?:data|blob|about):/.test(url)) return route.continue();
        try { allowedUrl(baseUrl, url); return route.continue(); }
        catch { return route.abort('blockedbyclient'); }
      });
      const page = await browserContext.newPage();
      const session = { sessionId, dir, baseUrl, proc, browser, browserContext, page, temporaryData, runRoot, logs: () => logs, console: [], network: [], steps: [], context, paused: false, traceStopped: false };
      page.on('console', (message) => session.console.push({ at: new Date().toISOString(), level: message.type(), text: message.text() }));
      page.on('response', (response) => session.network.push({ at: new Date().toISOString(), method: response.request().method(), url: response.url(), status: response.status() }));
      this.sessions.set(sessionId, session);
      if (context.registerCleanup) session.unregister = context.registerCleanup(() => this.stop(sessionId));
      this.emit(session, { type: 'browser_agent_started', baseUrl, headless: context.headless !== false });
      return { sessionId, baseUrl, headless: context.headless !== false, artifactRoot: path.relative(dir, runRoot) };
    } catch (error) {
      if (browser) await browser.close().catch(() => {});
      terminate(proc);
      fs.rmSync(temporaryData, { recursive: true, force: true });
      throw error;
    }
  }

  async connectChrome(dir, endpoint, baseUrl, context = {}) {
    assertLoopbackUrl(endpoint, 'Chrome 调试端点');
    assertLoopbackUrl(baseUrl, '项目地址');
    const sessionId = crypto.randomUUID();
    const runRoot = path.join(dir, '.taskflow', 'test-runs', sessionId);
    fs.mkdirSync(path.join(runRoot, 'screenshots'), { recursive: true });
    const browser = await this.chromium.connectOverCDP(endpoint);
    const browserContext = browser.contexts()[0];
    if (!browserContext) throw new Error('Chrome 没有可连接的浏览器上下文');
    let page = browserContext.pages().find((candidate) => {
      try { return new URL(candidate.url()).origin === new URL(baseUrl).origin; } catch { return false; }
    });
    const createdPage = !page;
    if (!page) page = await browserContext.newPage();
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (/^(?:data|blob|about):/.test(url)) return route.continue();
      try { allowedUrl(baseUrl, url); return route.continue(); } catch { return route.abort('blockedbyclient'); }
    });
    const session = { sessionId, dir, baseUrl: new URL(baseUrl).origin, browser, browserContext, page, runRoot, logs: () => '', console: [], network: [], steps: [], context, paused: true, traceStopped: true, externalChrome: true, createdPage };
    page.on('console', (message) => session.console.push({ at: new Date().toISOString(), level: message.type(), text: message.text() }));
    page.on('response', (response) => session.network.push({ at: new Date().toISOString(), method: response.request().method(), url: response.url(), status: response.status() }));
    this.sessions.set(sessionId, session);
    this.emit(session, { type: 'browser_agent_started', baseUrl: session.baseUrl, headless: false, externalChrome: true, paused: true });
    return { sessionId, baseUrl: session.baseUrl, headless: false, externalChrome: true, paused: true, artifactRoot: path.relative(dir, runRoot) };
  }

  get(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`浏览器会话不存在或已结束：${sessionId}`);
    return session;
  }

  emit(session, event) {
    if (session.context.onEvent) session.context.onEvent({ sessionId: session.sessionId, ...event });
  }

  async tool(sessionId, name, args = {}) {
    const session = this.get(sessionId);
    if (session.paused && !['screenshot', 'console', 'network'].includes(name)) throw new Error('浏览器 Agent 已暂停，请先继续执行');
    const { page } = session;
    const started = Date.now();
    let result;
    const recordedArgs = redactArgs(name, args);
    this.emit(session, { type: 'browser_tool_start', tool: name, args: recordedArgs });
    try {
      if (name === 'open') {
        const url = allowedUrl(session.baseUrl, args.url || '/');
        const response = await page.goto(url, { waitUntil: args.waitUntil || 'networkidle', timeout: args.timeoutMs || 20000 });
        result = { url: page.url(), status: response && response.status(), title: await page.title() };
      } else if (name === 'click') {
        if (session.externalChrome && args.confirmed !== true) {
          const label = await page.locator(args.selector).first().innerText().catch(() => '');
          if (isHighRiskAction(args.selector, label)) {
            const error = new Error(`用户 Chrome 中的高风险操作需要明确确认：${label || args.selector}`);
            error.code = 'BROWSER_CONFIRM_REQUIRED';
            throw error;
          }
        }
        await page.locator(args.selector).click({ timeout: args.timeoutMs || 10000 });
        allowedUrl(session.baseUrl, page.url());
        result = { url: page.url(), selector: args.selector };
      } else if (name === 'fill') {
        await page.locator(args.selector).fill(String(args.value ?? ''), { timeout: args.timeoutMs || 10000 });
        result = { selector: args.selector, valueLength: String(args.value ?? '').length };
      } else if (name === 'select') {
        const selected = await page.locator(args.selector).selectOption(args.value);
        result = { selector: args.selector, selected };
      } else if (name === 'press') {
        await page.locator(args.selector || 'body').press(args.key, { timeout: args.timeoutMs || 10000 });
        result = { selector: args.selector || 'body', key: args.key };
      } else if (name === 'wait') {
        if (args.selector) await page.locator(args.selector).waitFor({ state: args.state || 'visible', timeout: args.timeoutMs || 10000 });
        else await page.waitForTimeout(Math.min(10000, Math.max(0, Number(args.ms) || 500)));
        result = { selector: args.selector || null, state: args.state || null };
      } else if (name === 'assert') {
        result = await this.assert(page, session.baseUrl, args);
      } else if (name === 'screenshot') {
        const file = path.join(session.runRoot, 'screenshots', `${safeArtifactName(args.name)}.png`);
        await page.screenshot({ path: file, fullPage: args.fullPage !== false });
        result = { path: path.relative(session.dir, file), bytes: fs.statSync(file).size };
      } else if (name === 'console') {
        result = { entries: session.console.slice(-(Number(args.limit) || 100)) };
      } else if (name === 'network') {
        result = { entries: session.network.slice(-(Number(args.limit) || 100)) };
      } else {
        throw new Error(`未知浏览器工具：${name}`);
      }
      const step = { at: new Date().toISOString(), tool: name, ok: true, durationMs: Date.now() - started, args: recordedArgs, result };
      session.steps.push(step);
      this.emit(session, { type: 'browser_tool_complete', ...step });
      if (session.singleStep) { session.singleStep = false; session.paused = true; this.emit(session, { type: 'browser_agent_control', action: 'step-complete', paused: true }); }
      return result;
    } catch (error) {
      const step = { at: new Date().toISOString(), tool: name, ok: false, durationMs: Date.now() - started, args: recordedArgs, error: error.message };
      session.steps.push(step);
      this.emit(session, { type: 'browser_tool_complete', ...step });
      if (session.singleStep) { session.singleStep = false; session.paused = true; }
      throw error;
    }
  }

  async assert(page, baseUrl, args) {
    const kind = args.kind || 'visible';
    if (kind === 'url') {
      const expected = allowedUrl(baseUrl, args.value || '/');
      if (page.url() !== expected) throw new Error(`URL 断言失败：实际 ${page.url()}，预期 ${expected}`);
      return { kind, actual: page.url(), expected };
    }
    const locator = page.locator(args.selector);
    if (kind === 'visible') {
      if (!(await locator.isVisible())) throw new Error(`元素不可见：${args.selector}`);
      return { kind, selector: args.selector };
    }
    if (kind === 'text') {
      const actual = (await locator.innerText()).trim();
      if (!actual.includes(String(args.value))) throw new Error(`文本断言失败：${actual}`);
      return { kind, selector: args.selector, actual, expected: String(args.value) };
    }
    if (kind === 'value') {
      const actual = await locator.inputValue();
      if (actual !== String(args.value)) throw new Error(`值断言失败：实际 ${actual}`);
      return { kind, selector: args.selector, actual, expected: String(args.value) };
    }
    if (kind === 'count') {
      const actual = await locator.count();
      if (actual !== Number(args.value)) throw new Error(`数量断言失败：实际 ${actual}`);
      return { kind, selector: args.selector, actual, expected: Number(args.value) };
    }
    throw new Error(`未知断言类型：${kind}`);
  }

  async stop(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return { stopped: false };
    this.sessions.delete(sessionId);
    fs.writeFileSync(path.join(session.runRoot, 'steps.jsonl'), session.steps.map((step) => JSON.stringify(step)).join('\n') + (session.steps.length ? '\n' : ''));
    fs.writeFileSync(path.join(session.runRoot, 'console.json'), JSON.stringify(session.console, null, 2));
    fs.writeFileSync(path.join(session.runRoot, 'network.json'), JSON.stringify(session.network, null, 2));
    fs.writeFileSync(path.join(session.runRoot, 'server.log'), session.logs());
    if (!session.traceStopped) {
      await session.browserContext.tracing.stop({ path: path.join(session.runRoot, 'trace.zip') }).catch(() => {});
      session.traceStopped = true;
    }
    if (session.externalChrome && session.createdPage) await session.page.close().catch(() => {});
    await session.browser.close().catch(() => {});
    if (session.proc) terminate(session.proc);
    if (session.temporaryData) fs.rmSync(session.temporaryData, { recursive: true, force: true });
    if (session.unregister) session.unregister();
    this.emit(session, { type: 'browser_agent_stopped', artifactRoot: path.relative(session.dir, session.runRoot) });
    return { stopped: true, artifactRoot: path.relative(session.dir, session.runRoot) };
  }

  async stopAll() {
    await Promise.all([...this.sessions.keys()].map((id) => this.stop(id)));
  }

  control(sessionId, action) {
    const session = this.get(sessionId);
    if (action === 'pause' || action === 'takeover') session.paused = true;
    else if (action === 'resume') { session.paused = false; session.singleStep = false; }
    else if (action === 'step') { session.paused = false; session.singleStep = true; }
    else throw new Error(`未知浏览器控制：${action}`);
    this.emit(session, { type: 'browser_agent_control', action, paused: session.paused });
    return { sessionId, paused: session.paused };
  }
}

module.exports = { BrowserAgentManager, allowedUrl, safeArtifactName, redactArgs, assertLoopbackUrl, isHighRiskAction };
