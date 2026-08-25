const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { runCommand, terminate, isolatedEnv } = require('../../infrastructure/runner');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

function nodeManifestCheck(dir) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); }
  catch (error) { return { ok: false, issues: [`package.json 無法解析: ${error.message}`], manifest: null }; }
  const issues = [];
  if (!manifest.scripts || typeof manifest.scripts.start !== 'string') issues.push('package.json 缺少 scripts.start');
  if (!manifest.dependencies || typeof manifest.dependencies !== 'object') issues.push('package.json 缺少 dependencies');
  return { ok: issues.length === 0, issues, manifest };
}

async function waitForHttp(url, proc, timeoutMs) {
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

function selectCoreEndpoints(spec, limit = 3) {
  const endpoints = Array.isArray(spec && spec.apiContracts) ? spec.apiContracts : [];
  return endpoints
    .filter((endpoint) => endpoint && endpoint.path && endpoint.method)
    .sort((a, b) => {
      const score = (endpoint) => (String(endpoint.path).includes(':') ? 4 : 0) + (/^(GET|POST)$/i.test(endpoint.method) ? 0 : 2);
      return score(a) - score(b);
    })
    .slice(0, limit);
}

async function probeCoreApis(baseUrl, spec) {
  const endpoints = selectCoreEndpoints(spec);
  const results = [];
  for (const endpoint of endpoints) {
    const method = String(endpoint.method).toUpperCase();
    const pathname = String(endpoint.path).replace(/:[^/]+/g, '1');
    const init = { method, headers: { accept: 'application/json' } };
    if (!['GET', 'HEAD'].includes(method)) {
      init.headers['content-type'] = 'application/json';
      init.body = '{}';
    }
    try {
      const response = await fetch(baseUrl + pathname, { ...init, signal: AbortSignal.timeout(2500) });
      results.push({ method, path: pathname, status: response.status, ok: response.status < 500 && response.status !== 404, error: null });
    } catch (error) {
      results.push({ method, path: pathname, status: null, ok: false, error: error.message });
    }
  }
  return { ok: results.every((result) => result.ok), skipped: results.length === 0, results };
}

async function runtimeGate(dir, stack, context = {}) {
  const steps = [];
  const issues = [];
  const emit = context.onProgress || (() => {});
  const emitEvent = context.onEvent || (() => {});
  const addStep = (step) => {
    steps.push(step);
    emitEvent({ type: 'quality_gate_step', ...step });
    return step;
  };
  const run = context.runCommand || runCommand;
  const isPython = stack && stack.lang === 'python';
  let manifest = null;

  if (!isPython) {
    const checked = nodeManifestCheck(dir);
    manifest = checked.manifest;
    addStep({ name: '依賴清單', ok: checked.ok, output: checked.issues.join('\n') });
    issues.push(...checked.issues);
  } else {
    const requirements = path.join(dir, 'requirements.txt');
    const ok = fs.existsSync(requirements) && fs.readFileSync(requirements, 'utf8').trim().length > 0;
    addStep({ name: '依賴清單', ok, output: ok ? '' : 'requirements.txt 為空或不存在' });
    if (!ok) issues.push('requirements.txt 為空或不存在');
  }
  if (issues.length) return { ok: false, steps, issues, logs: '' };

  const dependenciesReady = isPython
    ? false
    : fs.existsSync(path.join(dir, 'node_modules'));
  if (!dependenciesReady) {
    emit(`安裝生成專案依賴（${isPython ? 'pip' : 'npm'}）`);
    const install = isPython
      ? await run({ cmd: process.platform === 'win32' ? 'python' : 'python3', args: ['-m', 'pip', 'install', '-r', 'requirements.txt'], cwd: dir, timeoutMs: 180000, signal: context.signal, registerCleanup: context.registerCleanup })
      : await run({ cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['install', '--no-audit', '--no-fund'], cwd: dir, timeoutMs: 180000, signal: context.signal, registerCleanup: context.registerCleanup });
    const ok = install.code === 0;
    addStep({ name: '依賴安裝', ok, output: String(install.output || '').slice(-2000) });
    if (!ok) return { ok: false, steps, issues: ['依賴安裝失敗'], logs: String(install.output || '').slice(-4000) };
  } else {
    addStep({ name: '依賴安裝', ok: true, output: '沿用現有 node_modules' });
  }

  if (!isPython && manifest.scripts && manifest.scripts.build) {
    emit('執行生成專案 build');
    const build = await run({ cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'build'], cwd: dir, timeoutMs: 120000, signal: context.signal, registerCleanup: context.registerCleanup });
    const ok = build.code === 0;
    addStep({ name: '建置', ok, output: String(build.output || '').slice(-2000) });
    if (!ok) return { ok: false, steps, issues: ['專案建置失敗'], logs: String(build.output || '').slice(-4000) };
  } else {
    addStep({ name: '建置', ok: true, output: '此技術棧無獨立 build 步驟' });
  }

  emit('啟動生成專案並探測 HTTP');
  const port = await freePort();
  const command = isPython
    ? { cmd: process.platform === 'win32' ? 'python' : 'python3', args: ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(port)] }
    : { cmd: process.execPath, args: [path.join(dir, 'server.js')] };
  // Electron 的 process.execPath 是 Electron 本身，生成的 Node 專案需使用 PATH 中的 node。
  if (!isPython && /Electron(?:\.app)?/.test(command.cmd)) command.cmd = process.platform === 'win32' ? 'node.exe' : 'node';
  const proc = spawn(command.cmd, command.args, { cwd: dir, env: isolatedEnv({ PORT: String(port), NODE_ENV: 'test' }), stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  let spawnError = null;
  const collect = (chunk) => { logs = (logs + String(chunk)).slice(-8000); };
  proc.stdout.on('data', collect);
  proc.stderr.on('data', collect);
  proc.on('error', (error) => { spawnError = error; collect(error.message); });
  const unregister = context.registerCleanup ? context.registerCleanup(() => terminate(proc)) : () => {};
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const ok = await waitForHttp(`${baseUrl}/`, proc, 12000);
    addStep({ name: '啟動探測', ok, output: logs.slice(-2000) });
    if (!ok) issues.push(spawnError ? `服務無法啟動: ${spawnError.message}` : (proc.exitCode === null ? '服務啟動逾時' : `服務提前退出(code ${proc.exitCode})`));
    if (ok) {
      const api = await probeCoreApis(baseUrl, context.spec);
      const output = api.skipped
        ? '規格沒有可探測 API'
        : api.results.map((result) => `${result.ok ? 'PASS' : 'FAIL'} ${result.method} ${result.path} → ${result.status ?? result.error}`).join('\n');
      addStep({ name: '核心 API', ok: api.ok, output });
      if (!api.ok) issues.push('核心 API 冒煙失敗');
    }
  } finally {
    terminate(proc);
    unregister();
  }
  return { ok: issues.length === 0, steps, issues, logs };
}

module.exports = { runtimeGate, nodeManifestCheck, waitForHttp, selectCoreEndpoints, probeCoreApis };
