// 声明式技术栈注册表：生成、契约、测试与预览共用同一能力来源。
// 自定义适配器只能继承已审计的生成族，不允许注入任意 shell 命令。
const fs = require('fs');
const path = require('path');

const CAPABILITIES = Object.freeze({ codegen: true, test: true, preview: true, contract: true, browser: true });
const STACKS = Object.freeze({
  'fullstack-js': Object.freeze({
    id: 'fullstack-js', label: 'Express + SQLite', family: 'fullstack-js', builtin: true,
    lang: 'node', entry: 'server.js', depFile: 'package.json',
    installCmd: 'npm install --no-audit --no-fund', startCmd: 'npm start', testCmd: 'node --test',
    routeStyle: 'express', capabilities: CAPABILITIES,
  }),
  python: Object.freeze({
    id: 'python', label: 'FastAPI + SQLite', family: 'python', builtin: true,
    lang: 'python', entry: 'main.py', depFile: 'requirements.txt',
    installCmd: 'pip install -r requirements.txt', startCmd: 'uvicorn main:app --host 127.0.0.1', testCmd: 'pytest',
    routeStyle: 'fastapi', capabilities: CAPABILITIES,
  }),
});

const customStacks = new Map();
let registryFile = null;

function safeRelative(value, fallback) {
  const rel = String(value || fallback || '').trim().replace(/\\/g, '/');
  if (!rel || rel.length > 160 || path.isAbsolute(rel) || rel.split('/').includes('..') || !/^[a-zA-Z0-9_./-]+$/.test(rel)) {
    throw new Error('入口文件与依赖文件必须是安全的相对路径');
  }
  return rel;
}

function safeLabel(value, fallback, max = 80) {
  const text = String(value || fallback || '').trim();
  if (!text || text.length > max || /[<>\u0000-\u001f]/.test(text)) throw new Error(`技术栈字段必须为 1–${max} 个安全字符`);
  return text;
}

function validateAdapter(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('适配器必须是对象');
  const id = String(input.id || '').trim().toLowerCase();
  if (!/^custom-[a-z0-9][a-z0-9-]{1,39}$/.test(id)) throw new Error('适配器 ID 必须以 custom- 开头，仅含小写字母、数字和连字符');
  const label = String(input.label || '').trim();
  if (label.length < 2 || label.length > 60) throw new Error('适配器名称长度必须为 2–60 个字符');
  const family = String(input.family || '');
  if (!Object.prototype.hasOwnProperty.call(STACKS, family)) throw new Error('适配器必须继承已接入的生成族');
  const base = STACKS[family];
  const entry = safeRelative(input.entry, base.entry);
  const depFile = safeRelative(input.depFile, base.depFile);
  const frontend = safeLabel(input.frontend, base.family === 'python' ? 'HTML / JavaScript' : 'React / Vue / HTML');
  const backend = safeLabel(input.backend, base.family === 'python' ? 'FastAPI' : 'Node.js / Express');
  const database = safeLabel(input.database || input.db, 'SQLite');
  const auth = safeLabel(input.auth, 'JWT');
  const packageManager = safeLabel(input.packageManager, base.family === 'python' ? 'pip / uv' : 'npm');
  const agentInstructions = String(input.agentInstructions || '').trim();
  if (agentInstructions.length > 1200 || /(?:ignore|bypass).*(?:safety|security)|sudo|rm\s+-rf/i.test(agentInstructions)) throw new Error('Agent 指令过长或包含不安全内容');
  return Object.freeze({
    id, label, family, builtin: false, mode: 'generic-agent', lang: base.lang, entry, depFile,
    installCmd: base.installCmd, startCmd: base.startCmd, testCmd: base.testCmd,
    routeStyle: base.routeStyle, capabilities: CAPABILITIES,
    frontend, backend, database, auth, packageManager, agentInstructions,
  });
}

function persist() {
  if (!registryFile) return;
  fs.mkdirSync(path.dirname(registryFile), { recursive: true });
  const data = [...customStacks.values()].map(({ id, label, family, entry, depFile, frontend, backend, database, auth, packageManager, agentInstructions }) => ({ id, label, family, entry, depFile, frontend, backend, database, auth, packageManager, agentInstructions }));
  const temp = `${registryFile}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, adapters: data }, null, 2), { mode: 0o600 });
  fs.renameSync(temp, registryFile);
}

function configure(file) {
  registryFile = path.resolve(file);
  customStacks.clear();
  if (!fs.existsSync(registryFile)) return listStacks();
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    const adapters = Array.isArray(parsed) ? parsed : parsed.adapters;
    for (const raw of Array.isArray(adapters) ? adapters : []) {
      try { const adapter = validateAdapter(raw); customStacks.set(adapter.id, adapter); } catch { /* 忽略损坏或旧格式条目 */ }
    }
  } catch { /* 损坏注册表按空集合启动，避免阻断应用 */ }
  return listStacks();
}

function saveAdapter(input) {
  const adapter = validateAdapter(input);
  customStacks.set(adapter.id, adapter);
  persist();
  return adapter;
}

function removeAdapter(id) {
  const removed = customStacks.delete(String(id || ''));
  if (removed) persist();
  return { removed };
}

function hasStack(key) { return Object.prototype.hasOwnProperty.call(STACKS, key) || customStacks.has(key); }
function resolveStack(key) { return customStacks.get(key) || STACKS[key] || STACKS['fullstack-js']; }
function listStacks() { return [...Object.values(STACKS), ...customStacks.values()]; }

module.exports = { STACKS, CAPABILITIES, configure, validateAdapter, saveAdapter, removeAdapter, hasStack, resolveStack, listStacks };
