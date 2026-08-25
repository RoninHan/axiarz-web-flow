const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { terminate, isolatedEnv } = require('../../infrastructure/runner');
const { containerCommand } = require('../../infrastructure/sandbox');
const { startCommand } = require('./test-adapter');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

function statusCodes(response) {
  const codes = Object.keys(response && typeof response === 'object' ? response : {})
    .map(Number).filter((code) => Number.isInteger(code) && code >= 100 && code <= 599);
  return codes.length ? codes : [200, 201, 204];
}

function sampleValue(schema, key = '') {
  if (schema == null) return undefined;
  if (Array.isArray(schema)) return schema.length ? [sampleValue(schema[0], key)] : [];
  if (typeof schema === 'object') {
    if (schema.example !== undefined) return schema.example;
    if (schema.type && Object.keys(schema).every((k) => ['type', 'required', 'description', 'example'].includes(k))) return sampleValue(schema.type, key);
    const out = {};
    for (const [name, value] of Object.entries(schema.properties || schema)) out[name] = sampleValue(value, name);
    return out;
  }
  const type = String(schema).toLowerCase();
  if (type.includes('bool')) return true;
  if (type.includes('int') || type.includes('number') || type.includes('float')) return 1;
  if (type.includes('email') || key.toLowerCase().includes('email')) return 'test@example.com';
  if (key.toLowerCase().includes('password')) return 'Test1234!';
  return `test-${key || 'value'}`;
}

function requestBody(contract) {
  const request = contract && contract.request;
  if (!request || typeof request !== 'object') return undefined;
  const schema = request.body || request.json || request;
  const body = sampleValue(schema);
  return body && typeof body === 'object' && Object.keys(body).length ? body : undefined;
}

function validateShape(value, schema, prefix = 'response') {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return [];
  const expected = schema.properties || schema;
  if (!value || typeof value !== 'object') return [`${prefix} 應為 JSON object`];
  return Object.keys(expected)
    .filter((key) => !['description', 'type', 'example'].includes(key) && !(key in value))
    .map((key) => `${prefix} 缺少欄位 ${key}`);
}

function isProtected(contract) {
  const auth = String(contract && contract.auth || 'none').toLowerCase();
  return !['', 'none', 'public', 'optional', '—', '-'].includes(auth);
}

function authKind(contract) {
  const value = `${contract.method || ''} ${contract.path || ''}`.toLowerCase();
  if (/register|sign[-_]?up|signup/.test(value)) return 'register';
  if (/login|sign[-_]?in|signin|token/.test(value)) return 'login';
  return null;
}

function orderedContracts(contracts) {
  const rank = (contract) => {
    const kind = authKind(contract);
    if (kind === 'register') return 0;
    if (kind === 'login') return 1;
    if (String(contract.method).toUpperCase() === 'POST') return 2;
    return 3;
  };
  return (contracts || []).map((contract, index) => ({ contract, index }))
    .sort((a, b) => rank(a.contract) - rank(b.contract) || a.index - b.index)
    .map((item) => item.contract);
}

function findToken(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 3) return null;
  for (const [key, item] of Object.entries(value)) {
    if (/^(access_?token|token|jwt|id_?token)$/i.test(key) && typeof item === 'string') return item;
  }
  for (const item of Object.values(value)) {
    const token = findToken(item, depth + 1);
    if (token) return token;
  }
  return null;
}

function applyCredentials(value, credentials) {
  if (!value || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) {
    if (/email|username|account/i.test(key)) value[key] = /email/i.test(key) ? credentials.email : credentials.username;
    else if (/password|passwd/i.test(key)) value[key] = credentials.password;
    else if (/^(role|userRole)$/i.test(key) && credentials.role) value[key] = credentials.role;
    else if (tenantValue(credentials, key)) value[key] = tenantValue(credentials, key);
    else if (/^(name|title|slug)$/i.test(key) && credentials.marker) value[key] = credentials.marker;
    else if (value[key] && typeof value[key] === 'object') applyCredentials(value[key], credentials);
  }
  return value;
}

const ROLE_RANK = { guest: 0, user: 1, member: 1, owner: 2, manager: 2, admin: 3 };

function requiredRole(contract) {
  const auth = String(contract && contract.auth || '').toLowerCase();
  for (const role of ['admin', 'manager', 'owner', 'member', 'user']) if (auth.includes(role)) return role;
  return isProtected(contract) ? 'member' : 'guest';
}

function buildActors(spec, options, suffix) {
  const configured = options.actors || (spec.testData && spec.testData.auth && spec.testData.auth.actors);
  if (Array.isArray(configured) && configured.length) {
    return configured.map((actor, index) => ({
      role: actor.role || 'member',
      email: actor.email || `taskflow-${actor.role || index}-${suffix}@example.com`,
      username: actor.username || `taskflow-${actor.role || index}-${suffix}`,
      password: actor.password || 'TaskFlow1234!',
      tenantId: actor.tenantId || actor.organizationId || actor.workspaceId || null,
      register: actor.register !== false,
      token: actor.token || null,
      resources: {},
      marker: actor.marker || `taskflow-${actor.tenantId || actor.role || index}-${suffix}`,
    }));
  }
  const contracts = spec.apiContracts || [];
  const hasRegistration = contracts.some((contract) => authKind(contract) === 'register');
  const hasLogin = contracts.some((contract) => authKind(contract) === 'login');
  // 没有注册接口时，随机账号必然不存在。此时应要求项目提供测试账号，
  // 而不是把认证前置条件缺失误报成所有受保护 API 都返回 401。
  if (hasLogin && !hasRegistration) return [];
  const roles = new Set();
  for (const contract of contracts) {
    const role = requiredRole(contract);
    if (role !== 'guest') roles.add(role);
  }
  if (!roles.size) roles.add('member');
  const actors = [...roles].map((role) => ({
    role,
    email: `taskflow-${role}-${suffix}@example.com`,
    username: `taskflow-${role}-${suffix}`,
    password: 'TaskFlow1234!',
    register: true,
    token: null,
    tenantId: null,
    resources: {},
    marker: `taskflow-${role}-${suffix}`,
  }));
  if (isMultiTenantSpec(spec)) {
    const primary = actors.find((actor) => actor.role === 'member') || actors[0];
    primary.tenantId = 'tenant-a';
    actors.push({ ...primary, email: `taskflow-member-b-${suffix}@example.com`, username: `taskflow-member-b-${suffix}`, tenantId: 'tenant-b', marker: `taskflow-tenant-b-${suffix}`, token: null, resources: {} });
  }
  return actors;
}

function projectActors(dir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const configured = pkg.taskflow && (pkg.taskflow.testActors || (pkg.taskflow.auth && pkg.taskflow.auth.actors));
    return Array.isArray(configured) && configured.length ? configured : null;
  } catch {
    return null;
  }
}

function isMultiTenantSpec(spec) {
  const text = JSON.stringify({ features: spec.features, dataModels: spec.dataModels, apiContracts: spec.apiContracts }).toLowerCase();
  return /tenant|multi[- ]?tenant|租户|租戶|organizationid|workspaceid/.test(text);
}

function tenantValue(credentials, key) {
  if (!credentials || !credentials.tenantId) return null;
  if (/tenant/i.test(key)) return credentials.tenantId;
  if (/organization/i.test(key)) return credentials.organizationId || credentials.tenantId;
  if (/workspace/i.test(key)) return credentials.workspaceId || credentials.tenantId;
  return null;
}

function captureResources(contract, payload, resources) {
  if (!payload || typeof payload !== 'object') return;
  const value = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  for (const [key, item] of Object.entries(value)) {
    if ((key === 'id' || /Id$/.test(key)) && ['string', 'number'].includes(typeof item)) resources[key] = String(item);
  }
  if (value.id != null) {
    const parts = String(contract.path || '').split('/').filter(Boolean).filter((part) => !part.startsWith(':'));
    const resource = singularResource(parts[parts.length - 1] || 'resource');
    resources[`${resource}Id`] = String(value.id);
  }
}

function singularResource(value) {
  const resource = String(value || 'resource');
  if (/^(news|status)$/i.test(resource)) return resource;
  if (/ies$/i.test(resource)) return `${resource.slice(0, -3)}y`;
  if (/sses$/i.test(resource)) return resource.slice(0, -2);
  return resource.replace(/s$/i, '');
}

function resourceParamKey(contract, name) {
  if (!/^id$/i.test(String(name))) return name;
  const parts = String(contract && contract.path || '').split('/').filter(Boolean);
  const parameterIndex = parts.findIndex((part) => part === `:${name}`);
  const collection = parameterIndex > 0 ? parts[parameterIndex - 1] : '';
  if (!collection) return name;
  return `${singularResource(collection)}Id`;
}

function resolveEndpoint(contract, resources) {
  return String(contract.path || '/').replace(/:([^/]+)/g, (_match, name) => resources[resourceParamKey(contract, name)] || resources[name] || 'test-id');
}

function expectedFor(contract, scenario) {
  const all = statusCodes(contract.response);
  if (scenario === 'unauthorized') return all.includes(401) ? [401] : all.filter((code) => code === 403);
  if (scenario === 'forbidden') return all.filter((code) => code === 403);
  if (scenario.startsWith('cross_tenant_') && !scenario.startsWith('cross_tenant_list') && scenario !== 'cross_tenant_aggregate') return all.filter((code) => code === 403 || code === 404);
  const success = all.filter((code) => code < 400);
  return success.length ? success : all;
}

function queryDeclaration(contract) {
  const request = contract && contract.request;
  if (typeof request === 'string') return request.toLowerCase();
  return JSON.stringify(request && (request.query || request.params || request) || {}).toLowerCase();
}

function paginationQueries(contract, pages = 3) {
  const declaration = queryDeclaration(contract);
  if (!/page|limit|offset|cursor/.test(declaration)) return [''];
  if (/cursor/.test(declaration)) return [];
  if (/offset/.test(declaration) && !/page/.test(declaration)) return Array.from({ length: pages }, (_, index) => `?offset=${index * 50}&limit=50`);
  return Array.from({ length: pages }, (_, index) => `?page=${index + 1}&limit=50`);
}

function nextCursor(payload) {
  if (!payload || typeof payload !== 'object') return null;
  for (const [key, value] of Object.entries(payload)) {
    if (/^(next_?cursor|next_?token)$/i.test(key) && ['string', 'number'].includes(typeof value) && String(value)) return String(value);
  }
  for (const value of Object.values(payload)) {
    const found = nextCursor(value);
    if (found) return found;
  }
  return null;
}

function aggregateKind(contract) {
  const path = String(contract && contract.path || '').toLowerCase();
  return /search|stats|statistics|summary|dashboard|report|export|analytics|count/.test(path);
}

function positiveNumber(value) {
  if (typeof value === 'number') return value > 0;
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => /count|total|sum|amount/i.test(key) && typeof item === 'number' && item > 0) || Object.values(value).some(positiveNumber);
}

async function probeContracts(baseUrl, spec, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const results = [];
  const credentialSuffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const state = {
    resources: {},
    actors: [],
  };
  state.actors = options.credentials
    ? [{ ...options.credentials, role: options.credentials.role || 'member', register: true, token: null, resources: {}, marker: options.credentials.marker || `taskflow-member-${credentialSuffix}` }]
    : buildActors(spec, options, credentialSuffix);

  async function execute(contract, scenario = 'default', actor = null, resourceOwner = actor, query = '') {
    if (options.signal && options.signal.aborted) throw options.signal.reason || new Error('工作已取消');
    const method = String(contract.method || 'GET').toUpperCase();
    const endpoint = resolveEndpoint(contract, { ...state.resources, ...((resourceOwner && resourceOwner.resources) || {}) }) + query;
    const allowsBody = !['GET', 'HEAD'].includes(method);
    const body = allowsBody ? applyCredentials(requestBody(contract), actor || state.actors[0]) : undefined;
    const headers = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (!['unauthorized', 'default', 'register', 'login'].includes(scenario) && actor && actor.token) headers.authorization = `Bearer ${actor.token}`;
    const started = Date.now();
    try {
      const response = await fetchImpl(baseUrl + endpoint, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: options.signal });
      const expected = expectedFor(contract, scenario);
      const contentType = response.headers.get('content-type') || '';
      let payload = null;
      if (contentType.includes('json')) { try { payload = await response.json(); } catch {} }
      else if (response.status !== 204) { try { payload = await response.text(); } catch {} }
      const issues = [];
      if (!expected.includes(response.status)) issues.push(`狀態碼 ${response.status}，預期 ${expected.join('/')}`);
      const schema = contract.response && contract.response[String(response.status)];
      if (payload !== null) issues.push(...validateShape(payload, schema));
      if ((scenario.startsWith('cross_tenant_list') || scenario === 'cross_tenant_aggregate') && payload !== null && resourceOwner) {
        const serialized = JSON.stringify(payload);
        const foreignValues = [resourceOwner.marker, ...Object.values(resourceOwner.resources || {})].filter(Boolean);
        const leaked = foreignValues.find((value) => serialized.includes(String(value)));
        if (leaked) issues.push(`列表洩漏其他租戶資源 ${leaked}`);
        if (scenario === 'cross_tenant_aggregate' && positiveNumber(payload)) issues.push('聚合結果疑似包含其他租戶數據');
      }
      if (scenario !== 'unauthorized' && response.status < 400) {
        const token = findToken(payload);
        if (token && actor) actor.token = token;
        if (!authKind(contract)) {
          captureResources(contract, payload, state.resources);
          if (actor) captureResources(contract, payload, actor.resources);
        }
      }
      const result = { scenario, actor: actor && actor.role, tenantId: actor && actor.tenantId || null, method, path: contract.path, endpoint, status: response.status, expected, durationMs: Date.now() - started, ok: issues.length === 0, issues };
      results.push(result);
      return { result, payload };
    } catch (error) {
      if (options.signal && options.signal.aborted) throw error;
      const result = { scenario, actor: actor && actor.role, tenantId: actor && actor.tenantId || null, method, path: contract.path, endpoint, status: null, expected: expectedFor(contract, scenario), durationMs: Date.now() - started, ok: false, issues: [error.message] };
      results.push(result);
      return { result, payload: null };
    }
  }

  const contracts = orderedContracts(spec.apiContracts);
  const register = contracts.find((contract) => authKind(contract) === 'register');
  const login = contracts.find((contract) => authKind(contract) === 'login');
  if (login) {
    if (!register && state.actors.length === 0) {
      results.push({
        scenario: 'auth_configuration', actor: null, tenantId: null,
        method: String(login.method || 'POST').toUpperCase(), path: login.path,
        endpoint: login.path, status: null, expected: expectedFor(login, 'login'), durationMs: 0, ok: false,
        issues: ['项目没有注册接口，且未配置可用测试账号；请在 package.json 的 taskflow.testActors 中声明账号'],
      });
    }
    for (const actor of state.actors) {
      if (register && actor.register && !actor.token) await execute(register, 'register', actor);
      if (!actor.token) await execute(login, 'login', actor);
    }
  }

  for (const contract of contracts.filter((item) => !authKind(item))) {
    if (!isProtected(contract)) { await execute(contract, 'default'); continue; }
    const targetRole = requiredRole(contract);
    const targetRank = ROLE_RANK[targetRole] || 1;
    const actor = state.actors.find((item) => item.role === targetRole && item.token)
      || state.actors.filter((item) => item.token && (ROLE_RANK[item.role] || 1) >= targetRank).sort((a, b) => (ROLE_RANK[a.role] || 1) - (ROLE_RANK[b.role] || 1))[0]
      || state.actors.find((item) => item.token);
    if (actor) await execute(contract, 'authorized', actor);
    else results.push({
      scenario: 'authorized_blocked', actor: null, tenantId: null,
      method: String(contract.method || 'GET').toUpperCase(), path: contract.path,
      endpoint: resolveEndpoint(contract, state.resources), status: null,
      expected: expectedFor(contract, 'authorized'), durationMs: 0, ok: false,
      issues: [`认证前置失败：没有可用于 ${targetRole} 权限的登录会话`],
    });
    const codes = statusCodes(contract.response);
    if (codes.includes(401)) await execute(contract, 'unauthorized');
    if (codes.includes(403)) {
      const lower = state.actors.filter((item) => item.token && (ROLE_RANK[item.role] || 1) < targetRank).sort((a, b) => (ROLE_RANK[b.role] || 1) - (ROLE_RANK[a.role] || 1))[0];
      if (lower) await execute(contract, 'forbidden', lower);
    }
    const pathHasResource = /:[^/]+/.test(String(contract.path || ''));
    const tenantActors = state.actors.filter((item) => item.token && item.tenantId);
    if (pathHasResource && tenantActors.length > 1 && codes.some((code) => code === 403 || code === 404)) {
      const owner = tenantActors.find((item) => Object.keys(item.resources || {}).length) || actor;
      const outsider = tenantActors.find((item) => item !== owner && item.tenantId !== owner?.tenantId);
      if (owner && outsider) {
        const kind = ['PUT', 'PATCH', 'DELETE'].includes(String(contract.method).toUpperCase()) ? 'write' : 'read';
        await execute(contract, `cross_tenant_${kind}`, outsider, owner);
      }
    }
    const isCollectionList = String(contract.method).toUpperCase() === 'GET' && !pathHasResource;
    if (isCollectionList && tenantActors.length > 1) {
      const owner = tenantActors.find((item) => Object.keys(item.resources || {}).length);
      const outsider = owner && tenantActors.find((item) => item !== owner && item.tenantId !== owner.tenantId);
      if (owner && outsider) {
        if (aggregateKind(contract)) {
          const query = /search/.test(String(contract.path).toLowerCase()) ? `?q=${encodeURIComponent(owner.marker)}` : '';
          await execute(contract, 'cross_tenant_aggregate', outsider, owner, query);
        } else {
          const maxPages = options.paginationPages || 3;
          if (/cursor/.test(queryDeclaration(contract))) {
            let cursor = null;
            for (let index = 0; index < maxPages; index++) {
              const query = cursor ? `?cursor=${encodeURIComponent(cursor)}&limit=50` : '?limit=50';
              const outcome = await execute(contract, `cross_tenant_list_cursor_${index + 1}`, outsider, owner, query);
              cursor = nextCursor(outcome.payload);
              if (!cursor) break;
            }
          } else {
            const queries = paginationQueries(contract, maxPages);
            for (let index = 0; index < queries.length; index++) await execute(contract, `cross_tenant_list_page_${index + 1}`, outsider, owner, queries[index]);
          }
        }
      }
    }
  }
  return {
    pass: results.filter((r) => r.ok).length,
    fail: results.filter((r) => !r.ok).length,
    results,
    auth: { tokenCaptured: state.actors.some((actor) => !!actor.token), actors: state.actors.map((actor) => ({ role: actor.role, tenantId: actor.tenantId || null, authenticated: !!actor.token })) },
    resources: state.resources,
  };
}

async function waitForServer(baseUrl, proc, signal, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal && signal.aborted) throw signal.reason || new Error('工作已取消');
    if (proc.exitCode !== null) throw new Error(`應用啟動失敗 code=${proc.exitCode}`);
    try { await fetch(baseUrl, { signal }); return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('應用啟動逾時(20s)');
}

async function runHttpContract(dir, spec, stack, context = {}) {
  const port = await freePort();
  const isPython = stack && stack.lang === 'python';
  // Electron 主进程的 process.execPath 指向 Electron.app，不能用于启动生成的 Node 项目。
  // 否则 better-sqlite3 等原生模块会按 Electron ABI 加载并弹出主进程异常窗口。
  const dynamic = context.runtimeAdapter ? startCommand(context.runtimeAdapter, port, context.sandbox ? '0.0.0.0' : '127.0.0.1') : null;
  const cmd = dynamic ? dynamic.cmd : isPython ? 'uvicorn' : (process.platform === 'win32' ? 'node.exe' : 'node');
  let args = dynamic ? dynamic.args : isPython ? ['main:app', '--host', context.sandbox ? '0.0.0.0' : '127.0.0.1', '--port', String(port)] : ['server.js'];
  const containerName = `taskflow-contract-${process.pid}-${port}`;
  const entry = context.runtimeAdapter && context.runtimeAdapter.entry || (isPython ? 'main.py' : 'server.js');
  if (!fs.existsSync(path.join(dir, entry))) throw new Error(`缺少應用入口文件：${entry}`);
  const command = context.sandbox
    ? containerCommand(cmd, args, dir, { image: context.runtimeAdapter && context.runtimeAdapter.sandboxImage || (isPython ? 'python:3.12-alpine' : 'node:22-alpine'), ...context.sandbox, network: 'bridge', publish: [`127.0.0.1:${port}:${port}`], env: { PORT: String(port) }, name: containerName })
    : { cmd, args, cwd: dir, sandboxed: false };
  const proc = spawn(command.cmd, command.args, {
    cwd: dir,
    env: isolatedEnv({ PORT: String(port) }),
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = command.warning ? `[sandbox] ${command.warning}\n` : '';
  const collect = (chunk) => { logs = (logs + String(chunk)).slice(-4000); };
  proc.stdout.on('data', collect);
  proc.stderr.on('data', collect);
  const stop = () => terminate(proc);
  const unregister = context.registerCleanup ? context.registerCleanup(stop) : () => {};
  if (context.signal) context.signal.addEventListener('abort', stop, { once: true });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForServer(baseUrl, proc, context.signal);
    const report = await probeContracts(baseUrl, spec, { signal: context.signal, actors: context.actors || projectActors(dir) });
    return { ...report, baseUrl, logs, sandbox: { enabled: command.sandboxed, runtime: command.runtime || null, image: command.image || null, warning: command.warning || null } };
  } finally {
    unregister();
    if (context.signal) context.signal.removeEventListener('abort', stop);
    stop();
    if (command.sandboxed) {
      try {
        const cleanup = spawn(command.runtime, ['rm', '-f', containerName], { stdio: 'ignore' });
        cleanup.unref();
      } catch {}
    }
  }
}

module.exports = { runHttpContract, probeContracts, statusCodes, requestBody, validateShape, authKind, orderedContracts, findToken, resolveEndpoint, requiredRole, buildActors, projectActors, isMultiTenantSpec, paginationQueries, nextCursor, aggregateKind, positiveNumber };
